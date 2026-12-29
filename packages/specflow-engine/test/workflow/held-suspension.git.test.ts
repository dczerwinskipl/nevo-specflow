// Integration (real project, real Git, real agent attempts): an agent's suspension of a Task step
// with uncommitted work is held for the owner (#328 S3a, ADR 0035). The hold is read from the
// attempt journals through the Engine's own holds wiring, so it survives a restart: a start in the
// same checkout is refused, one in another checkout is not. Confirm commits exactly the attempt's
// work as work in progress, with its trailers, and leaves everything else uncommitted.
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

import {
  confirmAgentResult,
  createSpecificationForTesting,
  inspectActions,
  openAgentAttempts,
  openSpecFlowEngine,
  openWorkflow,
  readCheckoutGitState,
  startTaskExecution,
} from '../../src/testing';
import {
  agentAttempt,
  attemptCommits,
  autoCommitDocuments,
  cleanup,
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

useAttemptProject('specflow-held-suspension-');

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

/** A Specification in a new worktree of its own (another checkout), its source committed there. */
async function worktreeSpecification(title: string): Promise<Spec> {
  const created = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title,
    created: '2026-12-15',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  cleanup.push(dirname(created.workspaceRoot));
  git(created.workspaceRoot, 'add', '-A');
  commitStaged(created.workspaceRoot, 'Specification source');

  return {
    specId: created.specId,
    archetype: 'feature',
    directory: 'specs/active/' + created.slug,
    subject: { kind: 'specification', specId: created.specId },
  };
}

it('holds the suspension across a restart, per checkout, and Confirm commits only the attempt’s work with its trailers', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Held suspension');
  const subject = await approvedTasks(spec);
  const elsewhere = await worktreeSpecification('Another checkout');
  git(root, 'add', '-A');
  commitStaged(root, 'Specification and Tasks');
  const head = git(root, 'rev-parse', 'HEAD');

  const attempt = await agentAttempt(spec, {
    subject,
    step: 'implement',
    archetype: 'implementer',
    declared: ['src/app.ts'],
    input: { result: 'needs-spec-change', feedback: 'The API contract is undecided.' },
    work: () => writeFile(join(root, 'src', 'app.ts'), 'export const app = "half done";\n'),
  });
  await attempt.finalize(attempt.agent);
  // The Git state asks for no commit: the owner decides on the suspension, and Confirm commits it.
  const decision = 'held-suspension';
  expect(await readCheckoutGitState(engine, attempt.agent, spec.specId)).toMatchObject({
    waits: { runWithAgent: decision, commit: decision, close: decision },
    files: expect.arrayContaining([
      expect.objectContaining({ path: 'src/app.ts', locked: decision }),
    ]) as unknown[],
  });
  // Someone else's change in the same checkout, never part of the attempt's work.
  await writeFile(join(root, 'notes.txt'), 'the owner’s own notes\n');

  // A restart: nothing of the earlier process is kept; the hold is read from the journals.
  const restarted = await openSpecFlowEngine({ cwd: root });
  const workflow = await openWorkflow(restarted);
  const projection = await inspectActions(workflow, subject);
  expect(projection.heldSuspension).toMatchObject({
    attemptId: attempt.attemptId,
    step: 'implement',
  });
  // The attempt's work (its file and the Task's execution record), never the owner's own change.
  expect(projection.heldSuspension!.paths).toContain('src/app.ts');
  expect(projection.heldSuspension!.paths).not.toContain('notes.txt');
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);

  // A start in the same checkout (Task b) waits for the owner's decision; another checkout does not.
  await expect(
    startTaskExecution(workflow, { specId: spec.specId, taskId: 'b', actor: owner }),
  ).rejects.toMatchObject({ code: 'WORKFLOW_SUSPENSION_HELD' });
  await expect(ownerStep(elsewhere)).resolves.toMatchObject({ subject: elsewhere.subject });

  // Confirm what was shown: the work is committed once, as work in progress, and nothing else.
  const confirmed = await confirmAgentResult(await openAgentAttempts(restarted), {
    subject,
    step: 'implement',
    attempt: 1,
    actor: owner,
    requestId: randomUUID(),
    confirmsDigest: projection.heldSuspension!.confirmsDigest,
  });
  expect(confirmed).toMatchObject({ transition: 'blocked-by-specification' });
  const [commit, ...others] = attemptCommits(attempt.attemptId);
  expect(others).toEqual([]);
  const message = git(root, 'log', '-1', '--format=%B', commit!);
  expect(message).toContain('Nevo-Action: attempt-commit');
  expect(message).toContain('Nevo-Outcome: suspended');
  expect(message).toContain('Nevo-Work: commit');
  expect(filesOf(commit!)).toContain('src/app.ts');
  expect(filesOf(commit!)).not.toContain('notes.txt');
  expect(git(root, 'show', `${commit!}:src/app.ts`)).toBe('export const app = "half done";');
  expect(git(root, 'status', '--porcelain', '--', 'notes.txt')).toBe('?? notes.txt');
  expect(await readFile(join(root, 'notes.txt'), 'utf8')).toBe('the owner’s own notes\n');

  // The Task waits on hold for the Specification; the checkout is free for other starts again.
  await expect(
    startTaskExecution(workflow, { specId: spec.specId, taskId: 'b', actor: owner }),
  ).resolves.toMatchObject({ kind: 'started' });
});
