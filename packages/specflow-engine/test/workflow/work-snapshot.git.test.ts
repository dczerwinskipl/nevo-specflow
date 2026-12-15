// Integration (real project, real Git, real agent attempts): the owner discards an agent attempt's
// work (ADR 0037). Its files are secured on a private ref and cleaned from the checkout, then only
// SpecFlow's records are committed; nothing is lost. Restore brings the files back at the next start
// of the step (onto a HEAD that moved without touching them: the records commit always moves it),
// and refuses,
// keeping the work, when a file of it changed since. Drop deletes it. A snapshot that fails stops
// the records commit until a retry secures the work.
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import {
  checkAgentInterrupt,
  checkHeldSuspensionDiscard,
  confirmAgentResult,
  dropDiscardedWork,
  inspectActions,
  openWorkflow,
  interruptAgentAttempt,
  listDiscardedWork,
  openAgentAttempts,
  restoreDiscardedWork,
  retryAgentAttemptCommit,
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
  put,
  root,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';

useAttemptProject('specflow-work-snapshot-');

async function approvedTask(spec: Spec) {
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  await ownerStep(spec, { tasks: [{ id: 'a', title: 'A', type: 'implementation' }] });
  await ownerStep(spec, { result: 'pass', feedback: 'Ready.' });

  return { kind: 'task', specId: spec.specId, taskId: 'a' } as const;
}

const HALF = 'export const app = "half done";\r\nexport const crlf = true;\r\n';
const LIB = 'export const lib = 1;\n';

/** Task `a`'s stopped agent attempt: `src/app.ts` changed (CRLF bytes), `src/lib.ts` new. */
async function stoppedAttempt(title: string) {
  await autoCommitDocuments(false);
  const spec = await newSpecification(title);
  const subject = await approvedTask(spec);
  git(root, 'add', '-A');
  commitStaged(root, 'Specification and Tasks');
  const attempt = await agentAttempt(spec, {
    subject,
    step: 'implement',
    archetype: 'implementer',
    propose: false,
    work: async () => {
      await writeFile(join(root, 'src', 'app.ts'), HALF);
      await writeFile(join(root, 'src', 'lib.ts'), LIB);
    },
  });
  await attempt.finalize(attempt.agent);

  return { spec, subject, attempt, head: git(root, 'rev-parse', 'HEAD') };
}

async function discard(
  agent: AgentAttemptDependencies,
  subject: { kind: 'task'; specId: string; taskId: string },
  confirmDestructive = true,
) {
  const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 1 });
  const digest = check.interrupt.kind === 'available' ? check.interrupt.digest : '';

  return interruptAgentAttempt(agent, {
    subject,
    step: 'implement',
    attempt: 1,
    actor: owner,
    requestId: randomUUID(),
    work: 'discard',
    ...(confirmDestructive ? { confirmDestructive: true } : {}),
    interruptsDigest: digest,
  });
}

/** The next agent attempt of `implement`, which restores what the owner asked to restore. */
const nextAttempt = (spec: Spec, subject: { kind: 'task'; specId: string; taskId: string }) =>
  agentAttempt(spec, {
    subject,
    step: 'implement',
    archetype: 'implementer',
    attempt: 2,
    propose: false,
    work: () => Promise.resolve(),
  });

const refOf = (spec: Spec, attemptId: string, state = 'discarded') =>
  `refs/nevo/${state}/${spec.specId}/task/a/${attemptId}`;
const refExists = (ref: string) =>
  git(root, 'for-each-ref', '--format=%(objectname)', ref).trim() !== '';

it('secures and cleans the discarded files, commits only the records, and restores them at the next start', async () => {
  const { spec, subject, attempt, head } = await stoppedAttempt('Discard');
  const agent = await openAgentAttempts(engine);

  const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 1 });
  expect(check.interrupt).toMatchObject({
    kind: 'available',
    work: 'commit',
    discard: { kind: 'available', count: 2 },
  });
  await expect(discard(agent, subject, false)).rejects.toMatchObject({
    code: 'WORKFLOW_INPUT_INVALID',
  });

  const interrupted = await discard(agent, subject);
  expect(interrupted.postActions.map((post) => [post.action, post.status])).toEqual([
    ['work-snapshot', 'completed'],
    ['attempt-commit', 'completed'],
  ]);
  const ref = refOf(spec, attempt.attemptId);
  const sha = git(root, 'rev-parse', ref).trim();
  // The snapshot sits on the base with the index commit as its second parent; the files are clean.
  expect(git(root, 'rev-parse', `${sha}^1`).trim()).toBe(head.trim());
  expect(git(root, 'show', `${sha}:src/lib.ts`)).toBe(LIB.trim());
  expect(git(root, 'status', '--porcelain')).toBe('');
  expect(await readFile(join(root, 'src', 'app.ts'), 'utf8')).not.toBe(HALF);

  const [commit, ...others] = attemptCommits(attempt.attemptId);
  expect(others).toEqual([]);
  const message = git(root, 'log', '-1', '--format=%B', commit!);
  expect(message).toContain('interrupted, work discarded');
  expect(message).toContain('Nevo-Work: discard');
  expect(message).toContain(`Nevo-Snapshot: ${sha}`);
  expect(filesOf(commit!)).not.toContain('src/app.ts');

  const [listed] = await listDiscardedWork(agent, spec.specId);
  expect(listed).toMatchObject({
    attemptId: attempt.attemptId,
    step: 'implement',
    ended: 'interrupted',
    count: 2,
    paths: ['src/app.ts', 'src/lib.ts'],
    restore: { kind: 'available', tier: 'B' },
  });

  // Restore marks it; nothing in the checkout changes until the step starts again.
  const restored = await restoreDiscardedWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  expect(restored).toMatchObject({ step: 'implement', tier: 'B' });
  await expect(
    restoreDiscardedWork(agent, {
      specId: spec.specId,
      attemptId: attempt.attemptId,
      actor: owner,
    }),
  ).resolves.toMatchObject({ replayed: true });
  expect(git(root, 'status', '--porcelain')).toBe('');

  const next = await nextAttempt(spec, subject);
  expect(await readFile(join(root, 'src', 'app.ts'), 'utf8')).toBe(HALF);
  expect(await readFile(join(root, 'src', 'lib.ts'), 'utf8')).toBe(LIB);
  expect((await agent.journal.read(next.attemptId))?.inherited).toMatchObject({
    fromAttemptId: attempt.attemptId,
    snapshot: sha,
    tier: 'B',
  });
  expect(refExists(refOf(spec, attempt.attemptId, 'restore-requested'))).toBe(false);
  expect(await listDiscardedWork(agent, spec.specId)).toEqual([]);
});

it('refuses a restore onto a changed file and keeps the work, and drops it', async () => {
  const { spec, subject, attempt } = await stoppedAttempt('Discard tiers');
  const agent = await openAgentAttempts(engine);
  await discard(agent, subject);
  const ref = refOf(spec, attempt.attemptId);
  const sha = git(root, 'rev-parse', ref).trim();

  // HEAD moves without touching the files: tier B.
  await put('README.md', 'unrelated\n');
  git(root, 'add', 'README.md');
  commitStaged(root, 'Unrelated');
  expect((await listDiscardedWork(agent, spec.specId))[0]?.restore).toEqual({
    kind: 'available',
    tier: 'B',
  });

  // The owner commits a change of one of its files: Restore refuses, naming it; the work stays.
  await put('src/app.ts', 'export const app = "owner";\n');
  git(root, 'add', 'src/app.ts');
  commitStaged(root, 'Owner change');
  expect((await listDiscardedWork(agent, spec.specId))[0]?.restore).toMatchObject({
    kind: 'unavailable',
    code: 'WORKFLOW_WORK_RESTORE_REFUSED',
    paths: ['src/app.ts'],
  });
  await expect(
    restoreDiscardedWork(agent, {
      specId: spec.specId,
      attemptId: attempt.attemptId,
      actor: owner,
    }),
  ).rejects.toMatchObject({ code: 'WORKFLOW_WORK_RESTORE_REFUSED' });
  expect(git(root, 'rev-parse', ref).trim()).toBe(sha);
  expect(git(root, 'status', '--porcelain')).toBe('');

  // Drop: confirmed only; then it is gone.
  const input = { specId: spec.specId, attemptId: attempt.attemptId, actor: owner };
  await expect(dropDiscardedWork(agent, input)).rejects.toMatchObject({
    code: 'WORKFLOW_INPUT_INVALID',
  });
  await expect(dropDiscardedWork(agent, { ...input, confirmDestructive: true })).resolves.toEqual({
    attemptId: attempt.attemptId,
    sha,
  });
  expect(refExists(ref)).toBe(false);
  await expect(
    dropDiscardedWork(agent, { ...input, confirmDestructive: true }),
  ).rejects.toMatchObject({ code: 'WORKFLOW_WORK_NOT_FOUND' });
});

it('restores the files and their staged state after an unrelated commit', async () => {
  const { spec, subject, attempt } = await stoppedAttempt('Discard tier B');
  const agent = await openAgentAttempts(engine);
  await discard(agent, subject);
  await put('README.md', 'unrelated\n');
  git(root, 'add', 'README.md');
  commitStaged(root, 'Unrelated');

  await restoreDiscardedWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  const next = await nextAttempt(spec, subject);
  expect(await readFile(join(root, 'src', 'app.ts'), 'utf8')).toBe(HALF);
  expect(git(root, 'diff', '--cached', '--name-only')).toBe('');
  expect((await agent.journal.read(next.attemptId))?.inherited?.tier).toBe('B');
});

it('runs nothing after a snapshot that failed: the records commit waits, and a retry secures the work first', async () => {
  const { spec, subject, attempt, head } = await stoppedAttempt('Discard failed');
  const agent = await openAgentAttempts(engine);
  // An outside edit of the agent's file once the discard is recorded, before its snapshot runs.
  let edited = false;
  const editing: AgentAttemptDependencies = {
    ...agent,
    journal: {
      ...agent.journal,
      publish: async (record) => {
        await agent.journal.publish(record);
        if (record.interruption?.state === 'interrupted' && !edited) {
          edited = true;
          await put('src/app.ts', 'export const app = "outside";\n');
        }
      },
    },
  };
  const interrupted = await discard(editing, subject);
  expect(interrupted.postActions).toMatchObject([
    { action: 'work-snapshot', status: 'failed', code: 'WORKFLOW_WORK_UNSUPPORTED' },
  ]);
  const actions = (await agent.journal.read(attempt.attemptId))?.postActions;
  expect(actions?.map((action) => [action.kind, action.state])).toEqual([
    ['work-snapshot', 'failed'],
    ['attempt-commit', 'pending'],
  ]);
  expect(attemptCommits(attempt.attemptId)).toEqual([]);
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  expect(refExists(refOf(spec, attempt.attemptId))).toBe(false);

  // The owner undoes the edit; Retry secures the work, then commits the records.
  await writeFile(join(root, 'src', 'app.ts'), HALF);
  const retried = await retryAgentAttemptCommit(agent, {
    subject,
    step: 'implement',
    attempt: 1,
    actor: owner,
  });
  expect(retried.postActions.map((post) => [post.action, post.status])).toEqual([
    ['work-snapshot', 'completed'],
    ['attempt-commit', 'completed'],
  ]);
  expect(refExists(refOf(spec, attempt.attemptId))).toBe(true);
  expect(attemptCommits(attempt.attemptId)).toHaveLength(1);
  expect(git(root, 'status', '--porcelain')).toBe('');
});

it('discards the work of a held suspension on Confirm: secured, cleaned, the records committed', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Held discard');
  const subject = await approvedTask(spec);
  git(root, 'add', '-A');
  commitStaged(root, 'Specification and Tasks');
  const attempt = await agentAttempt(spec, {
    subject,
    step: 'implement',
    archetype: 'implementer',
    declared: ['src/app.ts'],
    input: { result: 'needs-spec-change', feedback: 'The API contract is undecided.' },
    work: () => writeFile(join(root, 'src', 'app.ts'), HALF),
  });
  await attempt.finalize(attempt.agent);
  const agent = await openAgentAttempts(engine);
  const held = (await inspectActions(await openWorkflow(engine), subject)).heldSuspension!;
  await expect(
    checkHeldSuspensionDiscard(agent, { subject, step: 'implement', attempt: 1 }),
  ).resolves.toEqual({ kind: 'available', count: 1 });

  const confirm = (confirmDestructive: boolean) =>
    confirmAgentResult(agent, {
      subject,
      step: 'implement',
      attempt: 1,
      actor: owner,
      requestId: randomUUID(),
      confirmsDigest: held.confirmsDigest,
      work: 'discard',
      ...(confirmDestructive ? { confirmDestructive: true } : {}),
    });
  await expect(confirm(false)).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
  const confirmed = await confirm(true);
  expect(confirmed.postActions.map((post) => [post.action, post.status])).toEqual([
    ['work-snapshot', 'completed'],
    ['attempt-commit', 'completed'],
  ]);
  const sha = git(root, 'rev-parse', refOf(spec, attempt.attemptId));
  expect(git(root, 'status', '--porcelain')).toBe('');
  const [commit] = attemptCommits(attempt.attemptId);
  const message = git(root, 'log', '-1', '--format=%B', commit!);
  expect(message).toContain('suspended, work discarded');
  expect(message).toContain(`Nevo-Snapshot: ${sha}`);
  expect((await listDiscardedWork(agent, spec.specId))[0]).toMatchObject({
    attemptId: attempt.attemptId,
    ended: 'suspended',
    paths: ['src/app.ts'],
  });
});
