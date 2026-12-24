// Integration (real project, real Git, real agent attempts): the owner's decision about a finding (ADR
// 0040) while an agent's attempt is open and no Turn runs. It is a record of the owner's own: their
// commit takes it at once, or the next one when Git refused it, the attempt's commit never does, and
// it never keeps an agent from starting on another Task.
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import {
  decideFinding,
  finishStep,
  openAgentAttempts,
  openWorkflow,
  startTaskExecution,
  takeOverAgentAttempt,
  type FinishStepInput,
  type WorkflowSubject,
} from '../../src/testing';
import { serializeFindingDecision } from '../../src/workflow/state/codec';
import { drainQueue } from '../../src/specs/documents/queue/worker';
import {
  agentAttempt,
  attemptCommits,
  autoCommitDocuments,
  commitsSince,
  dirty,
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
import { isolatedQueue } from '../support/document-queue';
import { git } from '../support/git-project';

useAttemptProject('specflow-finding-decision-');

const F1 = {
  result: 'fail',
  feedback: 'See the finding.',
  findings: [{ place: 'src/app.ts:1', severity: 'blocking', text: 'The check is gone.' }],
} satisfies FinishStepInput['input'];

const drain = () => drainQueue(engine, isolatedQueue(), undefined, { flush: true });
const branchLock = () => join(root, '.git/refs/heads/feature/work.lock');

const breakdown = {
  tasks: [
    { id: 'a', title: 'A', type: 'implementation' },
    { id: 'b', title: 'B', type: 'implementation' },
  ],
} satisfies FinishStepInput['input'];

/** The owner implements Task `a`. */
async function implementByOwner(spec: Spec) {
  const workflow = await openWorkflow(engine);
  const started = await startTaskExecution(workflow, {
    specId: spec.specId,
    taskId: 'a',
    actor: owner,
  });
  if (started.kind === 'terminal') {
    throw new Error('Nothing to start.');
  }

  await finishStep(workflow, {
    subject: { kind: 'task', specId: spec.specId, taskId: 'a' },
    step: 'implement',
    attempt: started.context.attempt,
    input: { result: 'done' },
    actor: owner,
  });
}

/** One Turn of a reviewer on review attempt 2 of Task `a` (a further one with `sessionId`). */
const reviewTurn = (
  spec: Spec,
  options: Partial<Parameters<typeof agentAttempt>[1]> & { readonly sessionId?: string } = {},
) => {
  const { sessionId, ...rest } = options;

  return agentAttempt(spec, {
    subject: { kind: 'task', specId: spec.specId, taskId: 'a' },
    step: 'review',
    archetype: 'reviewer',
    attempt: 2,
    work: () => Promise.resolve(),
    ...(sessionId !== undefined ? { continues: { sessionId } } : {}),
    ...rest,
  });
};

/**
 * Task `a` reviewed once (F1 is open) and implemented again; review attempt 2 is an agent's, whose
 * Turn ended without a result. Everything the ended attempts wrote is committed.
 */
async function openSecondReview(title: string, autoCommit: boolean) {
  await autoCommitDocuments(autoCommit);
  const settle = async () => {
    if (autoCommit) {
      await drain();
    }
  };

  const spec = await newSpecification(title);
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  await ownerStep(spec, breakdown);
  await ownerStep(spec, { result: 'pass', feedback: 'Ready.' });
  await implementByOwner(spec);
  await settle();
  const first = await reviewTurn(spec, { attempt: 1, input: F1 });
  expect(await first.finalize(first.agent)).toMatchObject({ kind: 'finished' });
  await settle();
  await implementByOwner(spec);
  await settle();
  expect(dirty()).toEqual([]);

  const open = await reviewTurn(spec, { propose: false });
  expect(await open.finalize(open.agent)).toEqual({ kind: 'turn-ended' });

  return {
    spec,
    subject: { kind: 'task', specId: spec.specId, taskId: 'a' } as const,
    sessionId: open.sessionId,
    attemptId: open.attemptId,
    decision: `${spec.directory}/.execution/history/tasks/a/F1.decision.yaml`,
  };
}

const acceptRisk = async (subject: WorkflowSubject) =>
  decideFinding(await openWorkflow(engine), {
    subject,
    finding: 'F1',
    state: 'risk-accepted',
    reason: 'Known, fixed in the next release.',
    actor: owner,
  });

/** An agent starts on Task `b`. */
const startOnB = (spec: Spec) =>
  agentAttempt(spec, {
    subject: { kind: 'task', specId: spec.specId, taskId: 'b' },
    step: 'implement',
    archetype: 'implementer',
    propose: false,
    work: () => Promise.resolve(),
  });

/** The one commit that holds `path`, by the owner: no agent attempt is named in it. */
function ownersCommitOf(path: string): string {
  const [sha, ...others] = git(root, 'log', '--format=%H', '--', path).split('\n').filter(Boolean);
  expect(others).toEqual([]);
  expect(sha).toBeDefined();
  expect(git(root, 'log', '-1', '--format=%B', sha!)).not.toContain('Nevo-Attempt');

  return sha!;
}

it.each([false, true])(
  'commits the decision by itself, and the attempt that ends later without it (automatic document commits: %s)',
  async (autoCommit) => {
    const review = await openSecondReview('Decision during a review', autoCommit);
    const { spec, decision } = review;
    const head = git(root, 'rev-parse', 'HEAD');

    const decided = await acceptRisk(review.subject);
    if (autoCommit) {
      expect(decided.postActions).toMatchObject([{ status: 'skipped', reason: 'auto-commit-on' }]);
      await drain();
    } else {
      expect(decided.postActions).toMatchObject([
        { action: 'commit-execution-state', status: 'completed', commit: { paths: [decision] } },
      ]);
    }

    expect(commitsSince(head)).toEqual([ownersCommitOf(decision)]);
    expect(filesOf(ownersCommitOf(decision))).toEqual([decision]);

    const second = await reviewTurn(spec, {
      sessionId: review.sessionId,
      input: { result: 'pass', feedback: 'Fine.' },
    });
    expect(await second.finalize(second.agent)).toMatchObject({ kind: 'finished' });
    if (autoCommit) {
      await drain();
    }

    const [sha] = attemptCommits(review.attemptId);
    expect(filesOf(sha!)).toEqual([
      `${spec.directory}/.execution/history/tasks/a/000004.yaml`,
      `${spec.directory}/.execution/tasks/a.yaml`,
    ]);
    expect(dirty()).toEqual([]);
    await startOnB(spec);
  },
  600_000,
);

/** The decision is recorded, but Git refuses its commit (the branch is locked). */
async function decideWithGitLocked(review: Awaited<ReturnType<typeof openSecondReview>>) {
  await writeFile(branchLock(), '');
  try {
    const decided = await acceptRisk(review.subject);
    expect(decided.postActions).toMatchObject([{ status: 'failed' }]);
    expect(decided.postActions![0]).not.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_COMMIT_REQUIRED',
    });
  } finally {
    await rm(branchLock());
  }

  expect(dirty()).toContain(review.decision);
}

it('takes a decision Git refused with the commit before an agent starts on another Task', async () => {
  const review = await openSecondReview('Refused commit', false);
  await decideWithGitLocked(review);
  const second = await reviewTurn(review.spec, {
    sessionId: review.sessionId,
    input: { result: 'pass', feedback: 'Fine.' },
  });
  expect(await second.finalize(second.agent)).toMatchObject({ kind: 'finished' });
  expect(filesOf(attemptCommits(review.attemptId)[0]!)).not.toContain(review.decision);
  expect(dirty()).toEqual([review.decision]);

  await startOnB(review.spec);
  expect(filesOf(ownersCommitOf(review.decision))).toEqual([review.decision]);
}, 600_000);

it('takes a decision Git refused with the owner’s next commit after they took the attempt over', async () => {
  const review = await openSecondReview('Taken over', false);
  await decideWithGitLocked(review);
  const { subject } = review;
  const taken = await takeOverAgentAttempt(await openAgentAttempts(engine), {
    subject,
    step: 'review',
    attempt: 2,
    actor: owner,
  });
  await finishStep(await openWorkflow(engine), {
    subject,
    step: 'review',
    attempt: taken.context.attempt,
    input: { result: 'pass', feedback: 'Fine.' },
    actor: owner,
  });

  ownersCommitOf(review.decision);
  expect(dirty()).toEqual([]);
}, 600_000);

it('refuses a decision file an agent wrote, and no commit takes it', async () => {
  const review = await openSecondReview('Forged decision', false);
  const head = git(root, 'rev-parse', 'HEAD');
  const forge = () =>
    put(
      review.decision,
      serializeFindingDecision(review.spec.specId, {
        taskId: 'a',
        finding: 'F1',
        state: 'risk-accepted',
        reason: 'Fine.',
        at: '2026-12-23T10:00:00.000Z',
        actor: owner,
        after: 3,
        during: true,
      }),
    );
  await expect(
    reviewTurn(review.spec, {
      sessionId: review.sessionId,
      input: { result: 'pass', feedback: 'Fine.' },
      work: forge,
    }),
  ).rejects.toMatchObject({
    code: 'WORKFLOW_ENGINE_FILE_EDITED',
    message: expect.stringContaining(review.decision) as string,
  });
  await expect(startOnB(review.spec)).rejects.toMatchObject({
    code: 'WORKFLOW_DIRTY_BASELINE',
    attribution: { paths: [review.decision] },
  });
  expect(commitsSince(head)).toEqual([]);
  expect(dirty()).toContain(review.decision);
}, 600_000);

it('commits a decision about a finding of the Specification run by itself', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Specification finding');
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  await ownerStep(spec, breakdown);
  await ownerStep(spec, F1);
  expect(dirty()).toEqual([]);

  const decided = await acceptRisk(spec.subject);
  const decision = `${spec.directory}/.execution/history/specification/F1.decision.yaml`;
  expect(decided.postActions).toMatchObject([
    { action: 'commit-execution-state', status: 'completed', commit: { paths: [decision] } },
  ]);
  expect(filesOf(ownersCommitOf(decision))).toEqual([decision]);
  expect(dirty()).toEqual([]);
}, 600_000);
