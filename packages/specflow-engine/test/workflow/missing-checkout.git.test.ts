// Integration (real project, real Git, real agent attempts): an agent attempt of a Specification in
// its own worktree whose Turn ended without a result (#218), and whose checkout then goes missing
// (the linked worktree is moved away) or is substituted (another checkout's identity at the same
// path). The interrupt check, Continue, a new attempt, the interrupt and its recovery all refuse
// with an explicit code, and write, claim and commit nothing: the attempt's journal and its work
// stay as they were. Once the checkout is back, the same interrupt or its recovery completes.
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

import {
  checkAgentInterrupt,
  createSpecificationForTesting,
  interruptAgentAttempt,
  openAgentAttempts,
  recoverAgentAttempts,
  startAgentAttempt,
  type AgentAttemptDependencies,
} from '../../src/testing';
import {
  agentAttempt,
  autoCommitDocuments,
  cleanup,
  engine,
  owner,
  root,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';

useAttemptProject('specflow-missing-checkout-');

const IDENTITY = join('.nevo', 'local', 'state', 'workspace-identity.json');
const AGENT_CONTENT = 'export const app = "half done";\n';

/**
 * The requirements attempt of a Specification in a new worktree of its own: its Turn changed
 * `src/app.ts` there and ended without a result.
 */
async function stoppedAttemptInWorktree(title: string) {
  await autoCommitDocuments(false);
  const created = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title,
    created: '2026-12-16',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  // The moved-away checkout is a sibling of the worktree, removed with it.
  cleanup.push(dirname(created.workspaceRoot));
  const checkout = created.workspaceRoot;
  git(checkout, 'add', '-A');
  commitStaged(checkout, 'Specification source');
  const spec: Spec = {
    specId: created.specId,
    archetype: 'feature',
    directory: 'specs/active/' + created.slug,
    subject: { kind: 'specification', specId: created.specId },
  };
  const attempt = await agentAttempt(spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    propose: false,
    workspaceId: created.workspaceId,
    work: () => writeFile(join(checkout, 'src', 'app.ts'), AGENT_CONTENT),
  });
  await attempt.finalize(attempt.agent);
  const agent = await openAgentAttempts(engine);
  const check = await checkAgentInterrupt(agent, {
    subject: spec.subject,
    step: 'requirements',
    attempt: 1,
  });
  expect(check.interrupt).toMatchObject({ kind: 'available', work: 'commit' });
  const away = `${checkout}-away`;

  return {
    spec,
    agent,
    checkout,
    away,
    workspaceId: created.workspaceId,
    attemptId: attempt.attemptId,
    digest: check.interrupt.kind === 'available' ? check.interrupt.digest : '',
    /** The linked worktree moved away from its registered path (Git knows the move). */
    moveAway: () => git(root, 'worktree', 'move', checkout, away),
    moveBack: () => git(root, 'worktree', 'move', away, checkout),
    /** Another checkout's identity at the registered path, and the real one restored. */
    substitute: async () => {
      const saved = await readFile(join(checkout, IDENTITY), 'utf8');
      await writeFile(join(checkout, IDENTITY), '{}');

      return () => writeFile(join(checkout, IDENTITY), saved);
    },
  };
}

type Stopped = Awaited<ReturnType<typeof stoppedAttemptInWorktree>>;

const attemptCommitsIn = (at: string, attemptId: string) =>
  git(at, 'log', '--format=%H', `--grep=Nevo-Attempt: ${attemptId}`).split('\n').filter(Boolean);

/** What a refused operation must leave as it was: the journal, the branch and the checkout's work. */
async function evidence(stopped: Stopped, at: string) {
  return {
    journal: await stopped.agent.journal.read(stopped.attemptId),
    head: git(at, 'rev-parse', 'HEAD'),
    status: git(at, 'status', '--porcelain', '--untracked-files=all'),
    app: await readFile(join(at, 'src', 'app.ts'), 'utf8'),
    commits: attemptCommitsIn(at, stopped.attemptId),
  };
}

const interruptInput = (stopped: Stopped, requestId = randomUUID()) => ({
  subject: stopped.spec.subject,
  step: 'requirements',
  attempt: 1,
  actor: owner,
  requestId,
  work: 'commit' as const,
  interruptsDigest: stopped.digest,
});

/** A Turn of the attempt's own Session at `step#1` (Continue), or a new attempt in a new Session. */
async function startTurn(stopped: Stopped, kind: 'continue' | 'new') {
  const journal = await stopped.agent.journal.read(stopped.attemptId);
  const invocationId = randomUUID();

  return startAgentAttempt(stopped.agent, {
    subject: stopped.spec.subject,
    archetype: stopped.spec.archetype,
    actor:
      kind === 'continue'
        ? journal!.actor
        : {
            class: 'agent',
            details: {
              archetype: 'spec-writer',
              provider: 'claude',
              sessionId: `s-${invocationId}`,
            },
          },
    expected: kind === 'continue' ? { step: 'requirements', attempt: 1 } : { step: 'requirements' },
    workspaceId: stopped.workspaceId,
    turn: { invocationId, turnId: 'turn-2' },
  });
}

const missing = {
  code: 'WORKFLOW_SUBJECT_NOT_FOUND',
  message: expect.stringContaining('workspace_unavailable') as string,
};
const substituted = { code: 'REGISTRY_WORKSPACE_MISMATCH' };

it('refuses the interrupt check, Continue and the interrupt while the attempt’s worktree is moved away or substituted, writes nothing, and interrupts once it is back', async () => {
  const stopped = await stoppedAttemptInWorktree('Moved away');
  const { agent, spec, checkout, away } = stopped;
  const before = await evidence(stopped, checkout);
  const refusals = async (refused: object) => {
    await expect(
      checkAgentInterrupt(agent, { subject: spec.subject, step: 'requirements', attempt: 1 }),
    ).rejects.toMatchObject(refused);
    await expect(startTurn(stopped, 'continue')).rejects.toMatchObject(refused);
    await expect(interruptAgentAttempt(agent, interruptInput(stopped))).rejects.toMatchObject(
      refused,
    );
  };

  // Moved away: every operation on the attempt refuses; recovery has nothing to complete.
  stopped.moveAway();
  await refusals(missing);
  await expect(recoverAgentAttempts(agent)).resolves.toMatchObject({ recovered: [], failed: [] });
  expect(await evidence(stopped, away)).toEqual(before);

  // Back at its path, but substituted: refused as another checkout.
  stopped.moveBack();
  const restore = await stopped.substitute();
  await refusals(substituted);
  expect(await evidence(stopped, checkout)).toEqual(before);

  // The real checkout is back: the interrupt shown before commits the work once.
  await restore();
  await expect(interruptAgentAttempt(agent, interruptInput(stopped))).resolves.toMatchObject({
    position: { state: 'ready', step: 'requirements' },
    postActions: [{ action: 'attempt-commit', status: 'completed' }],
  });
  const [commit, ...others] = attemptCommitsIn(checkout, stopped.attemptId);
  expect(others).toEqual([]);
  expect(git(checkout, 'show', `${commit!}:src/app.ts`)).toBe(AGENT_CONTENT.trim());
  expect(git(checkout, 'log', '-1', '--format=%B', commit!)).toContain('Nevo-Outcome: interrupted');
  expect(git(checkout, 'status', '--porcelain')).toBe('');
});

it('holds an interrupt cut short while its worktree is missing or substituted: recovery fails it by name, nothing starts, and it completes once the checkout is back', async () => {
  const stopped = await stoppedAttemptInWorktree('Cut short, then moved away');
  const { agent, checkout, away } = stopped;
  // A crash after the decision was recorded, before the run change.
  const crashing: AgentAttemptDependencies = {
    ...agent,
    attributedStore: (executionId) => ({
      ...agent.attributedStore(executionId),
      apply: () => Promise.reject(new Error('Crash before the run change.')),
    }),
  };
  const requestId = randomUUID();
  await expect(interruptAgentAttempt(crashing, interruptInput(stopped, requestId))).rejects.toThrow(
    'Crash before the run change.',
  );
  const before = await evidence(stopped, checkout);
  expect(before.journal?.interruption?.state).toBe('interrupting');
  const refusals = async (refused: { code: string }) => {
    await expect(recoverAgentAttempts(agent)).resolves.toEqual({
      recovered: [],
      failed: [expect.objectContaining({ attemptId: stopped.attemptId, code: refused.code })],
      unreadable: [],
      truncated: false,
    });
    // Neither the same request again nor a new attempt of the step goes ahead.
    await expect(
      interruptAgentAttempt(agent, interruptInput(stopped, requestId)),
    ).rejects.toMatchObject(refused);
    await expect(startTurn(stopped, 'new')).rejects.toMatchObject(refused);
  };

  stopped.moveAway();
  await refusals(missing);
  expect(await evidence(stopped, away)).toEqual(before);

  stopped.moveBack();
  const restore = await stopped.substitute();
  await refusals(substituted);
  expect(await evidence(stopped, checkout)).toEqual(before);

  // The real checkout is back: recovery completes the recorded decision and commits the work once.
  await restore();
  await expect(recoverAgentAttempts(agent)).resolves.toMatchObject({
    recovered: [
      {
        attemptId: stopped.attemptId,
        postActions: [{ action: 'attempt-commit', status: 'completed' }],
      },
    ],
    failed: [],
  });
  const [commit, ...others] = attemptCommitsIn(checkout, stopped.attemptId);
  expect(others).toEqual([]);
  expect(git(checkout, 'show', `${commit!}:src/app.ts`)).toBe(AGENT_CONTENT.trim());
  expect((await agent.journal.read(stopped.attemptId))?.interruption?.state).toBe('interrupted');
  expect(git(checkout, 'status', '--porcelain')).toBe('');
});
