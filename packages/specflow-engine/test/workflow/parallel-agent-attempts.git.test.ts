// Integration (real project, real Git): agent attempts of different Specifications, each in its own
// worktree, run at once (ADR 0028). Each execution claims only its checkout: the other
// Specification's agent, an owner write elsewhere and the two attempt commits racing into one shared
// repository all proceed, the same checkout stays exclusive, and a crash of one attempt is recovered
// in its own scope while the other one is never held up. Creates go on beside the agents (the
// checkouts they hold are named as such before the owner acts), and a worktree Close waits out a
// `packed-refs` lock another Git process holds. Each case runs on a copy of one initialised template
// (`../support/agent-attempt-project.ts`).
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

import {
  admitWorkspaceExecution,
  closeWorktree,
  createSpecificationForTesting,
  inspectCreateOptions,
  openAgentAttempts,
  openSpecFlowEngine,
  recoverAgentAttempts,
  reserveCloseOperation,
} from '../../src/testing';
import {
  agentAttempt,
  COMMITTED_APP,
  autoCommitDocuments,
  cleanup,
  engine,
  newSpecification,
  ownerStep,
  pinIntegrationTarget,
  root,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';

useAttemptProject('specflow-parallel-attempts-');

/** A Specification in a new worktree of its own, its source committed there. */
async function worktreeSpecification(title: string) {
  const created = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title,
    created: '2026-11-30',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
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

  return {
    spec,
    checkout,
    workspaceId: created.workspaceId,
    branch: git(checkout, 'symbolic-ref', '--short', 'HEAD'),
  };
}

type Worktree = Awaited<ReturnType<typeof worktreeSpecification>>;

/** The agent's Turn of the requirements step in the worktree: it changes `src/app.ts` there. */
function attemptIn(worktree: Worktree, content: string, faults?: (boundary: string) => void) {
  return agentAttempt(worktree.spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    declared: ['src/app.ts'],
    workspaceId: worktree.workspaceId,
    work: () => writeFile(join(worktree.checkout, 'src', 'app.ts'), content),
    ...(faults ? { faults } : {}),
  });
}

const attemptCommitsIn = (worktree: Worktree, attemptId: string) =>
  git(worktree.checkout, 'log', '--format=%H', `--grep=Nevo-Attempt: ${attemptId}`)
    .split('\n')
    .filter(Boolean);

/** The worktree's branch holds exactly one commit of the attempt, with the agent's content. */
function committedOnItsBranch(worktree: Worktree, attemptId: string, content: string) {
  const [commit, ...others] = attemptCommitsIn(worktree, attemptId);
  expect(others).toEqual([]);
  git(worktree.checkout, 'merge-base', '--is-ancestor', commit!, worktree.branch);
  expect(git(worktree.checkout, 'show', `${worktree.branch}:src/app.ts`)).toBe(content.trim());
  expect(git(worktree.checkout, 'status', '--porcelain', '--', 'src')).toBe('');
}

/** Another execution claim of the checkout (a second agent there): `RESOURCE_CONFLICT`. */
const secondAgentIn = (worktree: Worktree) =>
  admitWorkspaceExecution(
    engine,
    { operationId: randomUUID(), ownerId: 'session-b', binding: 'b'.repeat(64) },
    { workspaceId: worktree.workspaceId, specId: worktree.spec.specId },
  );

it('runs agents of two Specifications in their own worktrees at once, keeps each checkout exclusive, and both commits land when they race', async () => {
  await autoCommitDocuments(false);
  await pinIntegrationTarget();
  const left = await worktreeSpecification('Left');
  const right = await worktreeSpecification('Right');
  const primary = await newSpecification('In the primary checkout');
  git(root, 'add', '-A');
  commitStaged(root, 'primary Specification');

  // The left agent is running (its claim dispatched); the right one starts and runs beside it.
  const leftAttempt = await attemptIn(left, 'export const app = "left";\n');
  const rightAttempt = await attemptIn(right, 'export const app = "right";\n');

  // The same checkout stays exclusive: a second agent and a Close of either worktree are refused
  // (the Close by the running attempt, before its claim is even asked).
  for (const worktree of [left, right]) {
    await expect(secondAgentIn(worktree)).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT' });
    await expect(
      reserveCloseOperation(engine, {
        kind: 'specification-close',
        specId: worktree.spec.specId,
        operationId: randomUUID(),
      }),
    ).rejects.toMatchObject({
      code: expect.stringMatching(/^CLOSE_(BLOCKED|CONFLICT)$/) as string,
    });
  }

  // The owner's work on a Specification in another checkout is never held up by either agent, and
  // Creates run beside them: one into the primary checkout and one of a new worktree, whose registry
  // change does not concern the running claims.
  await expect(ownerStep(primary)).resolves.toMatchObject({ subject: primary.subject });
  const beside = await newSpecification('Created in the primary checkout meanwhile');
  expect((await engine.readRegistry()).specBindings).toContainEqual(
    expect.objectContaining({ specId: beside.specId, workspaceId: engine.workspace.workspaceId }),
  );
  const meanwhile = await worktreeSpecification('Created in a new worktree meanwhile');
  expect((await engine.readRegistry()).specBindings).toContainEqual(
    expect.objectContaining({ specId: meanwhile.spec.specId, workspaceId: meanwhile.workspaceId }),
  );
  // Create's options say which checkouts an agent holds before the owner picks one.
  const options = await inspectCreateOptions(engine);
  for (const worktree of [left, right]) {
    expect(
      options.workspaces.find((item) => item.workspaceId === worktree.workspaceId),
    ).toMatchObject({ selectable: false, reason: 'agent-working', integrationSelectable: false });
  }

  expect(
    options.workspaces.find((item) => item.workspaceId === engine.workspace.workspaceId),
  ).not.toMatchObject({ reason: 'agent-working' });

  // Both finalizes at once: two Engine commits race into the one repository from two worktrees.
  const [leftDone, rightDone] = await Promise.all([
    leftAttempt.finalize(leftAttempt.agent),
    rightAttempt.finalize(rightAttempt.agent),
  ]);
  for (const done of [leftDone, rightDone]) {
    expect(done).toMatchObject({
      postActions: [{ action: 'attempt-commit', status: 'completed' }],
    });
  }

  committedOnItsBranch(left, leftAttempt.attemptId, 'export const app = "left";\n');
  committedOnItsBranch(right, rightAttempt.attemptId, 'export const app = "right";\n');
  // Neither commit landed on the other's branch, nor on the primary checkout's.
  expect(git(root, 'show', 'feature/work:src/app.ts')).toBe(COMMITTED_APP.trim());
  expect(git(root, 'fsck', '--no-progress', '--no-dangling')).toBe('');
  // Released: each checkout takes a new agent again.
  for (const worktree of [left, right]) {
    await expect(secondAgentIn(worktree)).resolves.toMatchObject({ phase: 'admitted' });
  }
}, 600_000);

it('recovers a crash of one agent in its own scope while the other Specification’s agent finishes and commits', async () => {
  await autoCommitDocuments(false);
  await pinIntegrationTarget();
  const crashed = await worktreeSpecification('Crashed');
  const pending = await worktreeSpecification('Pending');
  const running = await worktreeSpecification('Running');

  // Three agents at once. One crashes inside its finalize section (its claim still held), one after
  // it (its commit left pending), and the third one finishes normally meanwhile.
  const crashedAttempt = await attemptIn(crashed, 'export const app = "crashed";\n', (boundary) => {
    if (boundary === 'step-published') {
      throw new Error('Crash at step-published.');
    }
  });
  const pendingAttempt = await attemptIn(pending, 'export const app = "pending";\n', (boundary) => {
    if (boundary === 'post-actions-pending') {
      throw new Error('Crash at post-actions-pending.');
    }
  });
  const runningAttempt = await attemptIn(running, 'export const app = "running";\n');

  const outcomes = await Promise.allSettled([
    crashedAttempt.finalize(crashedAttempt.faulty),
    pendingAttempt.finalize(pendingAttempt.faulty),
    runningAttempt.finalize(runningAttempt.agent),
  ]);
  expect(outcomes.map((outcome) => outcome.status)).toEqual(['rejected', 'rejected', 'fulfilled']);
  committedOnItsBranch(running, runningAttempt.attemptId, 'export const app = "running";\n');

  // The crashed finalize left its claim held: that checkout alone stays exclusive. The pending one
  // settled its claim; its commit waits for the recovery.
  await expect(secondAgentIn(crashed)).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT' });
  expect(attemptCommitsIn(crashed, crashedAttempt.attemptId)).toEqual([]);
  expect(attemptCommitsIn(pending, pendingAttempt.attemptId)).toEqual([]);

  // A restart: the startup recovery resumes the pending commit in its own worktree and leaves the
  // crashed attempt to its owner (the Runtime finalizes it again with the native-stop receipt).
  const restarted = await openSpecFlowEngine({ cwd: root });
  const recovery = await recoverAgentAttempts(await openAgentAttempts(restarted));
  expect(recovery.failed).toEqual([]);
  committedOnItsBranch(pending, pendingAttempt.attemptId, 'export const app = "pending";\n');
  await expect(secondAgentIn(crashed)).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT' });

  const replayed = await crashedAttempt.finalize(await openAgentAttempts(restarted));
  expect(replayed).toMatchObject({
    postActions: [{ action: 'attempt-commit', status: 'completed' }],
  });
  committedOnItsBranch(crashed, crashedAttempt.attemptId, 'export const app = "crashed";\n');
  await expect(secondAgentIn(crashed)).resolves.toMatchObject({ phase: 'admitted' });
  expect(git(root, 'fsck', '--no-progress', '--no-dangling')).toBe('');
}, 600_000);

it('lets a worktree Close wait out a packed-refs lock another Git process holds, and be retried when it holds too long', async () => {
  await autoCommitDocuments(false);
  await pinIntegrationTarget();
  const closing = await worktreeSpecification('Closing');
  await writeFile(join(closing.checkout, 'src', 'app.ts'), 'export const app = "closing";\n');
  git(closing.checkout, 'add', '-A');
  commitStaged(closing.checkout, 'work to integrate');
  const packed = join(
    git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
    'packed-refs.lock',
  );

  // Held for the whole bounded wait: refused with the lock named, nothing published.
  await writeFile(packed, '');
  const operationId = randomUUID();
  await expect(
    closeWorktree(engine, { operationId, specId: closing.spec.specId }),
  ).rejects.toMatchObject({
    code: 'CLOSE_CONFLICT',
    message: expect.stringContaining('packed-refs.lock') as string,
  });
  expect(git(root, 'show', 'feature/work:src/app.ts')).toBe(COMMITTED_APP.trim());

  // Released a moment after the retry starts: the same Close waits it out and completes.
  const release = setTimeout(() => void rm(packed, { force: true }), 500);
  await expect(
    closeWorktree(engine, { operationId, specId: closing.spec.specId }),
  ).resolves.toMatchObject({
    status: 'completed',
  });
  clearTimeout(release);
  expect(git(root, 'show', 'feature/work:src/app.ts')).toBe('export const app = "closing";');
}, 600_000);
