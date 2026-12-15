// Integration (real project, real Git, real agent attempts): the owner interrupts an agent attempt
// whose Turn ended without a result (ADR 0036). Its work is committed once as work in progress
// under its own attribution, with SpecFlow's records of the interrupt; the run rests ready at the
// step. A file changed since the Turn ended refuses it, naming the path. An interrupt a crash cut
// short holds the attempt's paths and locks the attempt out until recovery completes it.
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import {
  checkAgentInterrupt,
  inspectActions,
  interruptAgentAttempt,
  openAgentAttempts,
  openSpecFlowEngine,
  openWorkflow,
  recoverAgentAttempts,
  startTaskExecution,
  takeOverAgentAttempt,
  type AgentAttemptDependencies,
} from '../../src/testing';
import {
  agentAttempt,
  attemptCommits,
  autoCommitDocuments,
  engine,
  filesOf,
  newSpecification,
  owner,
  ownerStep,
  root,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';

useAttemptProject('specflow-interrupt-');

/** The owner's steps up to approved Tasks `a` and `b` of the Specification. */
async function approvedTasks(spec: Spec) {
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  await ownerStep(spec, {
    tasks: [
      { id: 'a', title: 'A', type: 'implementation' },
      { id: 'b', title: 'B', type: 'implementation' },
    ],
  });
  await ownerStep(spec, { result: 'pass', feedback: 'Ready.' });

  return { kind: 'task', specId: spec.specId, taskId: 'a' } as const;
}

/**
 * Task `a`'s agent attempt at `implement`, whose Turn changed `src/app.ts` (and created `src/lib.ts`
 * with `lib`) and ended without a result.
 */
async function stoppedAttempt(title: string, options: { lib?: boolean } = {}) {
  await autoCommitDocuments(false);
  const spec = await newSpecification(title);
  const subject = await approvedTasks(spec);
  git(root, 'add', '-A');
  commitStaged(root, 'Specification and Tasks');
  const attempt = await agentAttempt(spec, {
    subject,
    step: 'implement',
    archetype: 'implementer',
    propose: false,
    work: async () => {
      await writeFile(join(root, 'src', 'app.ts'), 'export const app = "half done";\n');
      if (options.lib === true) {
        await writeFile(join(root, 'src', 'lib.ts'), 'export const lib = 1;\n');
      }
    },
  });
  await attempt.finalize(attempt.agent);

  return { spec, subject, attempt, head: git(root, 'rev-parse', 'HEAD') };
}

const interruptInput = (
  subject: { kind: 'task'; specId: string; taskId: string },
  digest: string,
  requestId = randomUUID(),
) => ({
  subject,
  step: 'implement',
  attempt: 1,
  actor: owner,
  requestId,
  work: 'commit' as const,
  interruptsDigest: digest,
});

it('commits the attempt’s work once as work in progress, refuses a file changed since, and rests ready', async () => {
  const { spec, subject, attempt, head } = await stoppedAttempt('Interrupt');
  const agent = await openAgentAttempts(engine);

  // The owner edits the agent's file after its Turn ended: refused, naming the path.
  await writeFile(join(root, 'src', 'app.ts'), 'export const app = "edited by hand";\n');
  const changed = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 1 });
  expect(changed.interrupt).toMatchObject({
    kind: 'unavailable',
    code: 'WORKFLOW_INTERRUPT_WORK_CHANGED',
    paths: ['src/app.ts'],
  });
  await writeFile(join(root, 'src', 'app.ts'), 'export const app = "half done";\n');

  const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 1 });
  expect(check.interrupt).toMatchObject({ kind: 'available', work: 'commit' });
  expect(check.interrupt.kind === 'available' && check.interrupt.paths).toContain('src/app.ts');
  expect(check.successor).toMatchObject({ step: 'implement' });
  const digest = check.interrupt.kind === 'available' ? check.interrupt.digest : '';
  await expect(
    interruptAgentAttempt(agent, interruptInput(subject, digest)),
  ).resolves.toMatchObject({ position: { state: 'ready', step: 'implement' } });

  const [commit, ...others] = attemptCommits(attempt.attemptId);
  expect(others).toEqual([]);
  expect(git(root, 'rev-list', '--count', `${head}..HEAD`)).toBe('1');
  const message = git(root, 'log', '-1', '--format=%B', commit!);
  expect(message).toContain('work in progress, interrupted');
  expect(message).toContain('Nevo-Outcome: interrupted');
  expect(message).toContain('Nevo-Work: commit');
  expect(filesOf(commit!)).toContain('src/app.ts');
  expect(git(root, 'status', '--porcelain')).toBe('');

  // The next attempt of the step starts from the clean checkout.
  const projection = await inspectActions(await openWorkflow(engine), subject);
  expect(projection.position).toMatchObject({ kind: 'ready', next: { step: { id: 'implement' } } });
  expect(spec.specId).toBe(subject.specId);
});

it('locks the attempt out and holds its paths while an interrupt cut short waits, and recovery completes it', async () => {
  const { subject, attempt, head } = await stoppedAttempt('Interrupt cut short');
  const agent = await openAgentAttempts(engine);
  const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 1 });
  const digest = check.interrupt.kind === 'available' ? check.interrupt.digest : '';
  // A crash after the decision was recorded, before the run change.
  const crashing: AgentAttemptDependencies = {
    ...agent,
    attributedStore: (executionId) => ({
      ...agent.attributedStore(executionId),
      apply: () => Promise.reject(new Error('Crash before the run change.')),
    }),
  };
  await expect(interruptAgentAttempt(crashing, interruptInput(subject, digest))).rejects.toThrow(
    'Crash before the run change.',
  );

  // Locked out, and the checkout is held: nothing else of the Specification's workflow starts.
  await expect(
    takeOverAgentAttempt(agent, { subject, step: 'implement', attempt: 1, actor: owner }),
  ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_INTERRUPTED' });
  const workflow = await openWorkflow(engine);
  await expect(
    startTaskExecution(workflow, { specId: subject.specId, taskId: 'b', actor: owner }),
  ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_COMMIT_REQUIRED' });
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);

  // A restart: recovery completes it from the recorded decision.
  const restarted = await openAgentAttempts(await openSpecFlowEngine({ cwd: root }));
  const recovery = await recoverAgentAttempts(restarted);
  expect(recovery.failed).toEqual([]);
  const [commit, ...others] = attemptCommits(attempt.attemptId);
  expect(others).toEqual([]);
  expect(git(root, 'log', '-1', '--format=%B', commit!)).toContain('Nevo-Outcome: interrupted');
  expect(git(root, 'status', '--porcelain')).toBe('');
  await expect(
    startTaskExecution(workflow, { specId: subject.specId, taskId: 'b', actor: owner }),
  ).resolves.toMatchObject({ kind: 'started' });
});

it('completes an interrupt whose run change was written before the crash, without writing it twice', async () => {
  const { subject, attempt } = await stoppedAttempt('Interrupt after the run change');
  const agent = await openAgentAttempts(engine);
  const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 1 });
  const digest = check.interrupt.kind === 'available' ? check.interrupt.digest : '';
  // A crash after the run change, before the `interrupted` record.
  const crashing: AgentAttemptDependencies = {
    ...agent,
    journal: {
      ...agent.journal,
      publish: (record) =>
        record.interruption?.state === 'interrupted'
          ? Promise.reject(new Error('Crash before the interrupted record.'))
          : agent.journal.publish(record),
    },
  };
  const requestId = randomUUID();
  await expect(
    interruptAgentAttempt(crashing, interruptInput(subject, digest, requestId)),
  ).rejects.toThrow('Crash before the interrupted record.');

  // The same request completes it from phase 4.
  await expect(
    interruptAgentAttempt(agent, interruptInput(subject, digest, requestId)),
  ).resolves.toMatchObject({ position: { state: 'ready', step: 'implement' } });
  expect(attemptCommits(attempt.attemptId)).toHaveLength(1);
  expect(git(root, 'status', '--porcelain')).toBe('');
});

it('refuses a partially staged file, or one Git lists twice, and leaves what the owner staged as it was', async () => {
  const { subject, attempt } = await stoppedAttempt('Interrupt staged', { lib: true });
  const agent = await openAgentAttempts(engine);
  const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 1 });
  const digest = check.interrupt.kind === 'available' ? check.interrupt.digest : '';
  const app = join(root, 'src', 'app.ts');

  // The owner stages the agent's new file as it is, and another content of `src/app.ts`: `MM`.
  git(root, 'add', 'src/lib.ts');
  await writeFile(app, 'export const app = "staged by hand";\n');
  git(root, 'add', 'src/app.ts');
  await writeFile(app, 'export const app = "half done";\n');
  expect(git(root, 'status', '--porcelain', '--', 'src/app.ts')).toBe('MM src/app.ts');
  await expect(interruptAgentAttempt(agent, interruptInput(subject, digest))).rejects.toMatchObject(
    {
      code: 'WORKFLOW_INTERRUPT_WORK_CHANGED',
      attribution: { paths: ['src/app.ts'] },
    },
  );
  expect(git(root, 'diff', '--cached', '--name-only').split('\n')).toEqual([
    'src/app.ts',
    'src/lib.ts',
  ]);
  expect(git(root, 'show', ':src/app.ts')).toContain('staged by hand');

  // Removed from the index and untracked at once (`D ` and `??`): refused as well.
  git(root, 'rm', '--cached', '--force', '--quiet', 'src/app.ts');
  await expect(interruptAgentAttempt(agent, interruptInput(subject, digest))).rejects.toMatchObject(
    {
      code: 'WORKFLOW_INTERRUPT_WORK_CHANGED',
      attribution: { paths: ['src/app.ts'] },
    },
  );

  // Staged as the agent left it: the work-in-progress commit takes both files.
  git(root, 'add', 'src/app.ts');
  await expect(
    interruptAgentAttempt(agent, interruptInput(subject, digest)),
  ).resolves.toMatchObject({ position: { state: 'ready', step: 'implement' } });
  const [commit] = attemptCommits(attempt.attemptId);
  expect(filesOf(commit!)).toEqual(expect.arrayContaining(['src/app.ts', 'src/lib.ts']));
  expect(git(root, 'status', '--porcelain')).toBe('');
});
