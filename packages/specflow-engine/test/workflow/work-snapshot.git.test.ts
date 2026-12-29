// Integration (real project, real Git, real agent attempts): the owner discards an agent attempt's
// work (ADR 0037). Its files are secured on a private ref and cleaned from the checkout, then only
// SpecFlow's records are committed; nothing is lost. Restore brings the files back at the next start
// of the step (onto a HEAD that moved without touching them: the records commit always moves it),
// and refuses,
// keeping the work, when a file of it changed since. Drop deletes it. A snapshot that fails stops
// the records commit until a retry secures the work.
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import {
  checkAgentInterrupt,
  checkHeldSuspensionSecure,
  closeSpecification,
  confirmAgentResult,
  reserveCloseOperation,
  abandonSpecification,
  dropSecuredWork,
  inspectActions,
  openWorkflow,
  interruptAgentAttempt,
  listSecuredWork,
  openAgentAttempts,
  restoreSecuredWork,
  retryAgentAttemptCommit,
  setTaskStatus,
  startAgentAttempt,
  type AgentAttemptDependencies,
  type FinalizeBoundary,
} from '../../src/testing';
import { resolveSpecificationForRead } from '../../src/specs/discovery';
import { closingWorkOf, deleteConfirmedWork } from '../../src/workflow/agent/work-snapshot/close';
import {
  applyRestore,
  buildWorkSnapshot,
  cleanWorkPaths,
  createRef,
  fileSha256,
  planRestore,
  preflightWorkSnapshot,
} from '../../src/workflow/agent/work-snapshot/git';
import { agentAttemptBindingOf } from '../../src/workflow/state/model';
import { readTaskRun } from '../../src/workflow/state/run-files.test-support';
import { runProfileOf } from '../../src/workflow/state/run-profile';
import { readOwnSnapshot, securedRefOf } from '../../src/workflow/agent/work-snapshot/runner';
import {
  agentAttempt,
  attemptCommits,
  autoCommitDocuments,
  engine,
  filesOf,
  newSpecification,
  owner,
  ownerStep,
  pinIntegrationTarget,
  put,
  root,
  saveDocument,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';
import { useSlowGitTestTimeouts } from '../support/platform';

useSlowGitTestTimeouts();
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

/**
 * Task `a`'s stopped agent attempt: `src/app.ts` changed (CRLF bytes), `src/lib.ts` new (`staged`:
 * the agent staged it); or `src/app.ts` `removed`.
 */
async function stoppedAttempt(title: string, { staged = false, removed = false } = {}) {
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
      if (removed) {
        await rm(join(root, 'src', 'app.ts'));

        return;
      }

      await writeFile(join(root, 'src', 'app.ts'), HALF);
      await writeFile(join(root, 'src', 'lib.ts'), LIB);
      if (staged) {
        git(root, 'add', 'src/lib.ts');
      }
    },
  });
  await attempt.finalize(attempt.agent);

  return { spec, subject, attempt, head: git(root, 'rev-parse', 'HEAD') };
}

async function discard(
  agent: AgentAttemptDependencies,
  subject: { kind: 'task'; specId: string; taskId: string },
  confirmDestructive = true,
  work: 'discard' | 'set-aside' = 'discard',
) {
  const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 1 });
  const digest = check.interrupt.kind === 'available' ? check.interrupt.digest : '';

  return interruptAgentAttempt(agent, {
    subject,
    step: 'implement',
    attempt: 1,
    actor: owner,
    requestId: randomUUID(),
    work,
    ...(confirmDestructive ? { confirmDestructive: true } : {}),
    interruptsDigest: digest,
  });
}

/** Interrupts attempt 1 and sets its work aside: no destructive confirmation, nothing is lost. */
const setAside = (
  agent: AgentAttemptDependencies,
  subject: { kind: 'task'; specId: string; taskId: string },
) => discard(agent, subject, false, 'set-aside');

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
    secure: { kind: 'available', count: 2 },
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

  const [listed] = (await listSecuredWork(agent, spec.specId)).items;
  expect(listed).toMatchObject({
    attemptId: attempt.attemptId,
    step: 'implement',
    ended: 'interrupted',
    count: 2,
    paths: ['src/app.ts', 'src/lib.ts'],
    restore: { kind: 'available', tier: 'B' },
  });

  // Restore marks it; nothing in the checkout changes until the step starts again.
  const restored = await restoreSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  expect(restored).toMatchObject({ step: 'implement', tier: 'B' });
  await expect(
    restoreSecuredWork(agent, {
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
  expect(await listSecuredWork(agent, spec.specId)).toEqual({ items: [] });
});

it.each([
  ['changed by the secured work', 'src/app.ts', HALF],
  ['only in the secured work', 'src/lib.ts', LIB],
])(
  'briefs with the restored agent profile %s and records its digest, at the first start',
  async (_case, profile, text) => {
    const { spec, subject, attempt } = await stoppedAttempt('Restored profile');
    const agent = await openAgentAttempts(engine);
    await setAside(agent, subject);
    await restoreSecuredWork(agent, {
      specId: spec.specId,
      attemptId: attempt.attemptId,
      actor: owner,
    });
    const archetype = '.nevo/definitions/agent-archetype/implementer.yaml';
    const definition = await readFile(join(root, archetype), 'utf8');
    await put(archetype, `${definition.replace(/^profile:.*\n/mu, '')}profile: ${profile}\n`);
    git(root, 'add', '-A');
    commitStaged(root, 'name the profile');

    const next = await nextAttempt(spec, subject);

    expect(await readFile(join(root, profile), 'utf8')).toBe(text);
    const run = (await readTaskRun(join(root, spec.directory), 'a')).run;
    const stored = runProfileOf(text);
    expect(agentAttemptBindingOf(run.attempts.at(-1))).toMatchObject({
      attemptId: next.attemptId,
      configuration: { profile: { path: profile, sha256: stored.sha256, textLeftOut: true } },
    });
    expect(
      await next.agent.workflow.store.readRunProfile(spec.specId, { taskId: 'a' }, stored.sha256),
    ).toBeUndefined();
  },
);

it('refuses a start before it restores work that removes the agent profile', async () => {
  const { spec, subject, attempt } = await stoppedAttempt('Removed profile', { removed: true });
  const agent = await openAgentAttempts(engine);
  await setAside(agent, subject);
  await restoreSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  const archetype = '.nevo/definitions/agent-archetype/implementer.yaml';
  const definition = await readFile(join(root, archetype), 'utf8');
  await put(archetype, `${definition.replace(/^profile:.*\n/mu, '')}profile: src/app.ts\n`);
  git(root, 'add', '-A');
  commitStaged(root, 'name the profile');

  await expect(nextAttempt(spec, subject)).rejects.toMatchObject({
    code: 'WORKFLOW_NOT_CONFIGURED',
  });

  expect(git(root, 'status', '--porcelain')).toBe('');
  expect(refExists(refOf(spec, attempt.attemptId, 'restore-requested'))).toBe(true);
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
  expect((await listSecuredWork(agent, spec.specId)).items[0]?.restore).toEqual({
    kind: 'available',
    tier: 'B',
  });

  // The owner commits a change of one of its files: Restore refuses, naming it; the work stays.
  await put('src/app.ts', 'export const app = "owner";\n');
  git(root, 'add', 'src/app.ts');
  commitStaged(root, 'Owner change');
  expect((await listSecuredWork(agent, spec.specId)).items[0]?.restore).toMatchObject({
    kind: 'unavailable',
    code: 'WORKFLOW_WORK_RESTORE_REFUSED',
    paths: ['src/app.ts'],
  });
  await expect(
    restoreSecuredWork(agent, {
      specId: spec.specId,
      attemptId: attempt.attemptId,
      actor: owner,
    }),
  ).rejects.toMatchObject({ code: 'WORKFLOW_WORK_RESTORE_REFUSED' });
  expect(git(root, 'rev-parse', ref).trim()).toBe(sha);
  expect(git(root, 'status', '--porcelain')).toBe('');

  // Drop: confirmed only; then it is gone.
  const input = { specId: spec.specId, attemptId: attempt.attemptId, actor: owner };
  await expect(dropSecuredWork(agent, input)).rejects.toMatchObject({
    code: 'WORKFLOW_INPUT_INVALID',
  });
  await expect(dropSecuredWork(agent, { ...input, confirmDestructive: true })).resolves.toEqual({
    attemptId: attempt.attemptId,
    sha,
  });
  expect(refExists(ref)).toBe(false);
  await expect(
    dropSecuredWork(agent, { ...input, confirmDestructive: true }),
  ).rejects.toMatchObject({ code: 'WORKFLOW_WORK_NOT_FOUND' });
});

it('restores the files and their staged state after an unrelated commit', async () => {
  const { spec, subject, attempt } = await stoppedAttempt('Discard tier B', { staged: true });
  const agent = await openAgentAttempts(engine);
  await discard(agent, subject);
  // Cleaned: neither the files nor their staged state is left.
  expect(git(root, 'diff', '--cached', '--name-only')).toBe('');
  await put('README.md', 'unrelated\n');
  git(root, 'add', 'README.md');
  commitStaged(root, 'Unrelated');

  await restoreSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  const next = await nextAttempt(spec, subject);
  expect(await readFile(join(root, 'src', 'app.ts'), 'utf8')).toBe(HALF);
  // The staged state comes back with the files: lib.ts staged, app.ts not.
  expect(git(root, 'diff', '--cached', '--name-only').trim()).toBe('src/lib.ts');
  const unstaged = git(root, 'diff', '--name-only').split('\n');
  expect(unstaged).toContain('src/app.ts');
  expect(unstaged).not.toContain('src/lib.ts');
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

  // The owner undoes the edit. A crash after the ref was published, before its clean: the ref
  // exists, the files are still dirty and the snapshot action is not done, so the work is not
  // discarded yet: not listed, not restored, not dropped.
  await writeFile(join(root, 'src', 'app.ts'), HALF);
  const journal = (await agent.journal.read(attempt.attemptId))!;
  const declared = journal.postActions!.find((action) => action.kind === 'work-snapshot')!;
  const built = await buildWorkSnapshot(
    root,
    {
      version: 1,
      disposition: 'discard',
      specId: spec.specId,
      subject: { kind: 'task', taskId: 'a' },
      step: 'implement',
      stepTitle: declared.stepTitle,
      attempt: 1,
      attemptId: attempt.attemptId,
      ended: 'interrupted',
      at: declared.snapshot!.at,
    },
    await preflightWorkSnapshot(root, declared.declared ?? []),
  );
  await createRef(
    root,
    securedRefOf(journal, 'discard'),
    built.sha,
    'test: published before the clean',
  );
  expect(git(root, 'status', '--porcelain')).not.toBe('');
  expect(await listSecuredWork(agent, spec.specId)).toEqual({ items: [] });
  const input = { specId: spec.specId, attemptId: attempt.attemptId, actor: owner };
  await expect(restoreSecuredWork(agent, input)).rejects.toMatchObject({
    code: 'WORKFLOW_WORK_NOT_FOUND',
  });
  await expect(
    dropSecuredWork(agent, { ...input, confirmDestructive: true }),
  ).rejects.toMatchObject({ code: 'WORKFLOW_WORK_NOT_FOUND' });

  // Retry finds the published ref, cleans the files, then commits the records.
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
  expect(git(root, 'rev-parse', refOf(spec, attempt.attemptId))).toBe(built.sha);
  expect(attemptCommits(attempt.attemptId)).toHaveLength(1);
  expect(git(root, 'status', '--porcelain')).toBe('');
  expect((await listSecuredWork(agent, spec.specId)).items).toHaveLength(1);

  // A Close's deletion step deletes the recorded discarded work; again (a replay after a crash
  // before `completed`), the ref already gone counts as deleted.
  const ref = refOf(spec, attempt.attemptId);
  const recorded = [{ ref, sha: built.sha.trim() }];
  await expect(deleteConfirmedWork(root, recorded)).resolves.toBe(1);
  expect(refExists(refOf(spec, attempt.attemptId))).toBe(false);
  expect(await listSecuredWork(agent, spec.specId)).toEqual({ items: [] });
  await expect(deleteConfirmedWork(root, recorded)).resolves.toBe(0);

  // A recorded ref at another sha fails the step loudly and is kept.
  git(root, 'update-ref', ref, 'HEAD');
  await expect(deleteConfirmedWork(root, recorded)).rejects.toMatchObject({
    code: 'CLOSE_SECURED_WORK_DELETION_FAILED',
  });
  expect(refExists(ref)).toBe(true);
  git(root, 'update-ref', '-d', ref);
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
    checkHeldSuspensionSecure(agent, { subject, step: 'implement', attempt: 1 }),
  ).resolves.toEqual({ kind: 'available', count: 1, paths: ['src/app.ts'] });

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
  expect(confirmed).toMatchObject({
    postActions: [
      { action: 'work-snapshot', status: 'completed' },
      { action: 'attempt-commit', status: 'completed' },
    ],
  });
  const sha = git(root, 'rev-parse', refOf(spec, attempt.attemptId));
  expect(git(root, 'status', '--porcelain')).toBe('');
  const [commit] = attemptCommits(attempt.attemptId);
  const message = git(root, 'log', '-1', '--format=%B', commit!);
  expect(message).toContain('suspended, work discarded');
  expect(message).toContain(`Nevo-Snapshot: ${sha}`);
  expect((await listSecuredWork(agent, spec.specId)).items[0]).toMatchObject({
    attemptId: attempt.attemptId,
    ended: 'suspended',
    paths: ['src/app.ts'],
  });
});

it('refuses a start whose restore would need a merge and keeps the work, then drops the requested restore', async () => {
  const { spec, subject, attempt } = await stoppedAttempt('Restore refused at start');
  const agent = await openAgentAttempts(engine);
  await discard(agent, subject);
  const sha = git(root, 'rev-parse', refOf(spec, attempt.attemptId));
  const input = { specId: spec.specId, attemptId: attempt.attemptId, actor: owner };
  await restoreSecuredWork(agent, input);
  const requested = refOf(spec, attempt.attemptId, 'restore-requested');

  // The owner changes one of its files before the step starts again: the start refuses, naming
  // it, before anything is written; the work stays requested and the file stays the owner's.
  await put('src/app.ts', 'export const app = "owner";\n');
  await expect(nextAttempt(spec, subject)).rejects.toMatchObject({
    code: 'WORKFLOW_WORK_RESTORE_REFUSED',
  });
  expect(git(root, 'rev-parse', requested)).toBe(sha);
  expect(await readFile(join(root, 'src', 'app.ts'), 'utf8')).toBe('export const app = "owner";\n');
  expect(
    await readFile(join(root, 'src', 'lib.ts'), 'utf8').catch(() => undefined),
  ).toBeUndefined();
  expect((await inspectActions(await openWorkflow(engine), subject)).position).toMatchObject({
    kind: 'ready',
  });

  // Asked on another Task's page, it is not that Task's work: not found there.
  git(root, 'checkout', '--', 'src/app.ts');
  await expect(
    dropSecuredWork(agent, {
      ...input,
      confirmDestructive: true,
      subject: { kind: 'task', specId: spec.specId, taskId: 'other' },
    }),
  ).rejects.toMatchObject({ code: 'WORKFLOW_WORK_NOT_FOUND' });

  // Drop of a requested restore: confirmed, it is gone.
  await expect(dropSecuredWork(agent, { ...input, confirmDestructive: true })).resolves.toEqual({
    attemptId: attempt.attemptId,
    sha,
  });
  expect(refExists(requested)).toBe(false);
  expect(await listSecuredWork(agent, spec.specId)).toEqual({ items: [] });
});

it('keeps a restore a crash cut short before its attempt was recorded, and only settles one recorded already', async () => {
  const { spec, subject, attempt } = await stoppedAttempt('Restore crash');
  const agent = await openAgentAttempts(engine);
  await discard(agent, subject);
  const sha = git(root, 'rev-parse', refOf(spec, attempt.attemptId));
  await restoreSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  const requested = refOf(spec, attempt.attemptId, 'restore-requested');

  // A crash after the files came back, before the new attempt's journal recorded them: the files
  // are restored and the work is still secured on its ref (ADR 0037's residual window).
  const crashing: AgentAttemptDependencies = {
    ...agent,
    journal: {
      ...agent.journal,
      publish: (record) =>
        record.inherited !== undefined
          ? Promise.reject(new Error('crash before the binding'))
          : agent.journal.publish(record),
    },
  };
  const invocationId = randomUUID();
  await expect(
    startAgentAttempt(crashing, {
      subject,
      archetype: spec.archetype,
      actor: {
        class: 'agent',
        details: { archetype: 'implementer', provider: 'claude', sessionId: `s-${invocationId}` },
      },
      expected: { step: 'implement' },
      workspaceId: engine.workspace.workspaceId,
      turn: { invocationId, turnId: 'turn-1' },
    }),
  ).rejects.toThrow('crash before the binding');
  expect(await readFile(join(root, 'src', 'app.ts'), 'utf8')).toBe(HALF);
  expect(git(root, 'rev-parse', requested)).toBe(sha);
});

it('settles a restore whose attempt recorded it already, without applying it again, and names it in that attempt commit', async () => {
  const { spec, subject, attempt } = await stoppedAttempt('Restore settled');
  const agent = await openAgentAttempts(engine);
  await discard(agent, subject);
  const sha = git(root, 'rev-parse', refOf(spec, attempt.attemptId));
  await restoreSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  const second = await nextAttempt(spec, subject);
  await second.finalize(second.agent);
  expect((await agent.journal.read(second.attemptId))?.inherited?.snapshot).toBe(sha);

  // Attempt 2 is interrupted with its work committed: the restored files are its work, and its
  // commit names the attempt it inherited them from.
  const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 2 });
  await interruptAgentAttempt(agent, {
    subject,
    step: 'implement',
    attempt: 2,
    actor: owner,
    requestId: randomUUID(),
    work: 'commit',
    interruptsDigest: check.interrupt.kind === 'available' ? check.interrupt.digest : '',
  });
  const [commit] = attemptCommits(second.attemptId);
  expect(git(root, 'log', '-1', '--format=%B', commit!)).toContain(
    `Nevo-Inherited: ${attempt.attemptId}`,
  );
  expect(filesOf(commit!)).toContain('src/lib.ts');

  // As if attempt 2's start crashed before deleting the ref: the next start finds the attempt
  // that inherited it and only deletes the ref; nothing is written into the checkout.
  const requested = refOf(spec, attempt.attemptId, 'restore-requested');
  git(root, 'update-ref', requested, sha);
  const third = await agentAttempt(spec, {
    subject,
    step: 'implement',
    archetype: 'implementer',
    attempt: 3,
    propose: false,
    work: () => Promise.resolve(),
  });
  expect(refExists(requested)).toBe(false);
  expect((await agent.journal.read(third.attemptId))?.inherited).toBeUndefined();
  expect(git(root, 'status', '--porcelain', '--', 'src')).toBe('');
});

it('works at the Git level: tier A with the staged state, a clean cut short, and the refusals', async () => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'nevo-work-git-')));
  try {
    git(repo, 'init', '-q');
    git(repo, 'config', '--local', 'core.autocrlf', 'false');
    git(repo, 'config', '--local', 'gc.auto', '0');
    for (const name of ['a.txt', 'b.txt', 'p.txt']) {
      await writeFile(join(repo, name), `${name} 0\n`);
    }

    git(repo, 'add', '-A');
    commitStaged(repo, 'Base');
    const base = git(repo, 'rev-parse', 'HEAD');
    const judged = async (paths: readonly string[]) =>
      Promise.all(
        paths.map(async (path) => ({ path, sha256: (await fileSha256(join(repo, path)))! })),
      );

    // Partially staged (staged content that is neither HEAD nor the file) and a symbolic link
    // refuse, naming each; nothing is written.
    await writeFile(join(repo, 'p.txt'), 'p staged\n');
    git(repo, 'add', 'p.txt');
    await writeFile(join(repo, 'p.txt'), 'p in the file\n');
    const linked = await symlink('a.txt', join(repo, 'link'))
      .then(() => true)
      .catch(() => false);
    const refusing = [
      ...(await judged(['p.txt'])),
      ...(linked ? [{ path: 'link', sha256: 'f'.repeat(64) }] : []),
    ];
    const refusal = await preflightWorkSnapshot(repo, refusing).catch((error: unknown) => error);
    expect(refusal).toMatchObject({ code: 'WORKFLOW_WORK_UNSUPPORTED' });
    expect((refusal as Error).message).toContain('p.txt (partially staged');
    if (linked) {
      expect((refusal as Error).message).toContain('link (a symbolic link)');
      await rm(join(repo, 'link'));
    }

    git(repo, 'reset', '-q', '--', 'p.txt');
    git(repo, 'checkout', '--', 'p.txt');

    // a.txt changed and staged, b.txt changed unstaged, c.txt new and staged.
    await writeFile(join(repo, 'a.txt'), 'a staged\n');
    git(repo, 'add', 'a.txt');
    await writeFile(join(repo, 'b.txt'), 'b unstaged\n');
    await writeFile(join(repo, 'c.txt'), 'c new\n');
    git(repo, 'add', 'c.txt');
    const kept = await preflightWorkSnapshot(repo, await judged(['a.txt', 'b.txt', 'c.txt']));
    const attemptId = randomUUID();
    const built = await buildWorkSnapshot(
      repo,
      {
        version: 1,
        disposition: 'discard',
        specId: 's',
        subject: { kind: 'task', taskId: 'a' },
        step: 'implement',
        stepTitle: 'Implementation',
        attempt: 1,
        attemptId,
        ended: 'suspended',
        at: '2026-12-15T10:00:00Z',
      },
      kept,
    );
    const ref = `refs/nevo/discarded/s/task/a/${attemptId}`;
    await createRef(repo, ref, built.sha, 'test');

    // A crash after the ref was published, before the clean: the clean runs again from the ref.
    const own = await readOwnSnapshot(repo, built.sha, attemptId);
    expect(own.base).toBe(base);
    await cleanWorkPaths(repo, own.base, own.manifest.paths);
    await cleanWorkPaths(repo, own.base, own.manifest.paths);
    expect(git(repo, 'status', '--porcelain')).toBe('');

    // Tier A (HEAD is still the base): the files and their staged state come back.
    await expect(planRestore(repo, own.base, own.manifest)).resolves.toMatchObject({ tier: 'A' });
    await applyRestore(repo, built.sha, own.index, own.manifest);
    expect(await readFile(join(repo, 'b.txt'), 'utf8')).toBe('b unstaged\n');
    expect(git(repo, 'diff', '--cached', '--name-only').split('\n').sort()).toEqual([
      'a.txt',
      'c.txt',
    ]);
    expect(git(repo, 'diff', '--name-only')).toBe('b.txt');

    // The base changed during the clean (a commit of one of its files): the clean refuses and
    // keeps the secured version.
    git(repo, 'add', 'a.txt');
    commitStaged(repo, 'The owner commits a.txt');
    const unclean = await cleanWorkPaths(repo, own.base, own.manifest.paths).catch(
      (error: unknown) => error as Error & { code?: string },
    );
    expect(unclean).toMatchObject({ code: 'WORKFLOW_WORK_UNSUPPORTED' });
    expect((unclean as Error).message).toContain(
      'a.txt (changed in the commits since the work was secured)',
    );
    expect(git(repo, 'rev-parse', ref)).toBe(built.sha);
  } finally {
    await rm(repo, { recursive: true, force: true }).catch(() => undefined);
  }
});

it('secures the executable bit the file has, and that of the index where Git does not read it', async () => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'nevo-work-mode-')));
  try {
    git(repo, 'init', '-q');
    git(repo, 'config', '--local', 'core.autocrlf', 'false');
    for (const name of ['added.sh', 'removed.sh']) {
      await writeFile(join(repo, name), 'echo 0\n');
    }

    git(repo, 'add', '-A');
    git(repo, 'update-index', '--chmod=+x', 'removed.sh');
    commitStaged(repo, 'Base');
    await writeFile(join(repo, 'added.sh'), 'echo 1\n');
    await writeFile(join(repo, 'removed.sh'), 'echo 1\n');
    await chmod(join(repo, 'added.sh'), 0o755);
    await chmod(join(repo, 'removed.sh'), 0o644);
    const modes = async () => {
      const paths = await preflightWorkSnapshot(
        repo,
        await Promise.all(
          ['added.sh', 'removed.sh'].map(async (path) => ({
            path,
            sha256: (await fileSha256(join(repo, path)))!,
          })),
        ),
      );
      const built = await buildWorkSnapshot(
        repo,
        {
          version: 1,
          disposition: 'discard',
          specId: 's',
          subject: { kind: 'task', taskId: 'a' },
          step: 'implement',
          stepTitle: 'Implementation',
          attempt: 1,
          attemptId: randomUUID(),
          ended: 'suspended',
          at: '2026-12-15T10:00:00Z',
        },
        paths,
      );
      const tree = git(repo, 'ls-tree', built.sha).split('\n');

      return {
        tree: tree.map((entry) => entry.slice(0, 6)),
        manifest: built.manifest.paths.map((entry) => ('mode' in entry ? entry.mode : undefined)),
      };
    };

    git(repo, 'config', '--local', 'core.filemode', 'false');
    const ofIndex = ['100644', '100755'];
    expect(await modes()).toEqual({ tree: ofIndex, manifest: ofIndex });

    git(repo, 'config', '--local', 'core.filemode', 'true');
    // A Windows file has no executable bit, so there the index decides whatever Git is told.
    const expected = process.platform === 'win32' ? ofIndex : ['100755', '100644'];
    expect(await modes()).toEqual({ tree: expected, manifest: expected });
  } finally {
    await rm(repo, { recursive: true, force: true }).catch(() => undefined);
  }
});

it('resumes a restore only where it left the file and the index, never over staged changes', async () => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'nevo-work-resume-')));
  try {
    git(repo, 'init', '-q');
    git(repo, 'config', '--local', 'core.autocrlf', 'false');
    git(repo, 'config', '--local', 'gc.auto', '0');
    for (const name of ['a.txt', 'b.txt']) {
      await writeFile(join(repo, name), `${name} 0\n`);
    }

    git(repo, 'add', '-A');
    commitStaged(repo, 'Base');
    const base = git(repo, 'rev-parse', 'HEAD').trim();

    // The secured work: a.txt changed and staged, b.txt changed unstaged.
    await writeFile(join(repo, 'a.txt'), 'a secured\n');
    git(repo, 'add', 'a.txt');
    await writeFile(join(repo, 'b.txt'), 'b secured\n');
    const judged = await Promise.all(
      ['a.txt', 'b.txt'].map(async (path) => ({
        path,
        sha256: (await fileSha256(join(repo, path)))!,
      })),
    );
    const attemptId = randomUUID();
    const built = await buildWorkSnapshot(
      repo,
      {
        version: 1,
        disposition: 'discard',
        specId: 's',
        subject: { kind: 'task', taskId: 'a' },
        step: 'implement',
        stepTitle: 'Implementation',
        attempt: 1,
        attemptId,
        ended: 'suspended',
        at: '2026-12-16T10:00:00Z',
      },
      await preflightWorkSnapshot(repo, judged),
    );
    const ref = `refs/nevo/restore-requested/s/task/a/${attemptId}`;
    await createRef(repo, ref, built.sha, 'test');
    const own = await readOwnSnapshot(repo, built.sha, attemptId);
    await cleanWorkPaths(repo, own.base, own.manifest.paths);
    expect(git(repo, 'status', '--porcelain').trim()).toBe('');
    const resumed = { index: own.index };

    // (a) The owner staged other content of a.txt, then put the secured bytes back in the file:
    // the file matches, the index does not. Refused, naming it; nothing changes and the ref stays.
    await writeFile(join(repo, 'a.txt'), 'a staged by the owner\n');
    git(repo, 'add', 'a.txt');
    await writeFile(join(repo, 'a.txt'), 'a secured\n');
    const refusal = await planRestore(repo, base, own.manifest, resumed).catch(
      (error: unknown) => error as Error,
    );
    expect(refusal).toMatchObject({ code: 'WORKFLOW_WORK_RESTORE_REFUSED' });
    expect((refusal as Error).message).toContain('a.txt (has uncommitted changes now)');
    expect(git(repo, 'show', ':a.txt')).toBe('a staged by the owner');
    expect(await readFile(join(repo, 'a.txt'), 'utf8')).toBe('a secured\n');
    expect(git(repo, 'rev-parse', ref).trim()).toBe(built.sha.trim());
    git(repo, 'reset', '-q', '--', 'a.txt');
    git(repo, 'checkout', '--', 'a.txt');

    // (b) A restore a crash cut short: the files written, the index not yet (HEAD's entries), and
    // then the index too (the snapshot's entries). Either way the resumed restore completes.
    await writeFile(join(repo, 'a.txt'), 'a secured\n');
    await writeFile(join(repo, 'b.txt'), 'b secured\n');
    await expect(planRestore(repo, base, own.manifest, resumed)).resolves.toMatchObject({
      tier: 'A',
    });
    await applyRestore(repo, built.sha, own.index, own.manifest);
    await expect(planRestore(repo, base, own.manifest, resumed)).resolves.toMatchObject({
      tier: 'A',
    });
    await applyRestore(repo, built.sha, own.index, own.manifest);
    expect(git(repo, 'diff', '--cached', '--name-only').trim()).toBe('a.txt');
    expect(git(repo, 'diff', '--name-only').trim()).toBe('b.txt');
    expect(await readFile(join(repo, 'b.txt'), 'utf8')).toBe('b secured\n');
  } finally {
    await rm(repo, { recursive: true, force: true }).catch(() => undefined);
  }
});

/** The engine with the Specification's exit gate open, so a Close reaches its admission. */
const closable = () =>
  ({ ...engine, specificationExit: () => Promise.resolve([]) }) as typeof engine;

async function closingWork(specId: string) {
  const found = await resolveSpecificationForRead(engine, specId);
  const workspaceId = found.status === 'available' ? found.workspaceId : '';

  return (await closingWorkOf(engine, workspaceId, specId)).deleted.map(({ ref, sha }) => ({
    ref,
    sha,
  }));
}

it('refuses a Close whose discarded work is not what was confirmed, and deletes nothing', async () => {
  await pinIntegrationTarget();
  const { spec, subject, attempt } = await stoppedAttempt('Discard closing changed');
  const agent = await openAgentAttempts(engine);
  const close = (securedWork?: readonly { ref: string; sha: string }[]) =>
    closeSpecification(closable(), {
      operationId: randomUUID(),
      specId: spec.specId,
      ...(securedWork ? { securedWork } : {}),
    });

  // Reviewed before a new discard: the Close refuses, naming it; the ref stays.
  const before = await closingWork(spec.specId);
  expect(before).toEqual([]);
  await discard(agent, subject);
  const ref = refOf(spec, attempt.attemptId);
  const sha = git(root, 'rev-parse', ref).trim();
  await expect(close(before)).rejects.toMatchObject({
    code: 'CLOSE_SECURED_WORK_CHANGED',
    message: expect.stringContaining('added discarded/') as string,
  });
  // Work present, nothing confirmed: refused.
  await expect(close()).rejects.toMatchObject({ code: 'CLOSE_SECURED_WORK_CHANGED' });
  expect(git(root, 'rev-parse', ref).trim()).toBe(sha);

  // Reviewed, then asked to be restored meanwhile: refused; the moved ref stays.
  const reviewed = await closingWork(spec.specId);
  expect(reviewed).toEqual([{ ref, sha }]);
  await restoreSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  await expect(close(reviewed)).rejects.toMatchObject({ code: 'CLOSE_SECURED_WORK_CHANGED' });
  expect(refExists(refOf(spec, attempt.attemptId, 'restore-requested'))).toBe(true);

  // Reviewed, then dropped meanwhile: refused.
  const requested = await closingWork(spec.specId);
  await dropSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
    confirmDestructive: true,
  });
  await expect(close(requested)).rejects.toMatchObject({
    code: 'CLOSE_SECURED_WORK_CHANGED',
    message: expect.stringContaining('gone restore-requested/') as string,
  });
});

it('deletes exactly the confirmed set a Close recorded, also when its replay completes it', async () => {
  await pinIntegrationTarget();
  const { spec, subject, attempt } = await stoppedAttempt('Discard closing confirmed');
  const agent = await openAgentAttempts(engine);
  await discard(agent, subject);
  const ref = refOf(spec, attempt.attemptId);
  const sha = git(root, 'rev-parse', ref).trim();
  const confirmed = await closingWork(spec.specId);
  expect(confirmed).toEqual([{ ref, sha }]);

  // The Close is admitted with the confirmed set and stops there (an interrupted Close).
  const operationId = randomUUID();
  const reserved = await reserveCloseOperation(closable(), {
    kind: 'specification-close',
    operationId,
    specId: spec.specId,
    securedWork: confirmed,
  });
  expect(reserved.journal.securedWork).toEqual(confirmed);
  // While the Close is in progress, Drop and Restore are refused: the recorded set cannot change.
  const work = { specId: spec.specId, attemptId: attempt.attemptId, actor: owner };
  const busy = { code: 'WORKFLOW_SPECIFICATION_BUSY', busy: { cause: 'close' } };
  await expect(dropSecuredWork(agent, { ...work, confirmDestructive: true })).rejects.toMatchObject(
    busy,
  );
  await expect(restoreSecuredWork(agent, work)).rejects.toMatchObject(busy);
  expect(git(root, 'rev-parse', ref).trim()).toBe(sha);

  // Work that appears after the admission (here a listed ref of the same attempt) is not deleted.
  const later = refOf(spec, attempt.attemptId, 'restore-requested');
  git(root, 'update-ref', later, sha);

  // The replay (the recovery of the interrupted Close) runs the deletion step before `completed`.
  const result = await closeSpecification(closable(), {
    operationId,
    specId: spec.specId,
    securedWork: confirmed,
  });
  expect(result.status).toBe('completed');
  expect(refExists(ref)).toBe(false);
  expect(refExists(later)).toBe(true);
});

it('sets work aside without a destructive confirmation and restores it at the next start, attributed to its attempt', async () => {
  const { spec, subject, attempt, head } = await stoppedAttempt('Set aside');
  const agent = await openAgentAttempts(engine);

  const interrupted = await setAside(agent, subject);
  expect(interrupted.postActions.map((post) => [post.action, post.status])).toEqual([
    ['work-snapshot', 'completed'],
    ['attempt-commit', 'completed'],
  ]);
  const ref = refOf(spec, attempt.attemptId, 'set-aside');
  const sha = git(root, 'rev-parse', ref).trim();
  expect(git(root, 'rev-parse', `${sha}^1`).trim()).toBe(head.trim());
  expect(git(root, 'log', '-1', '--format=%s', sha)).toContain('nevo: set aside work of');
  expect(refExists(refOf(spec, attempt.attemptId))).toBe(false);
  expect(git(root, 'status', '--porcelain')).toBe('');
  const [commit] = attemptCommits(attempt.attemptId);
  const message = git(root, 'log', '-1', '--format=%B', commit!);
  expect(message).toContain('interrupted, work set aside');
  expect(message).toContain('Nevo-Work: set-aside');
  expect(message).toContain(`Nevo-Snapshot: ${sha}`);
  expect((await listSecuredWork(agent, spec.specId)).items).toMatchObject([
    { attemptId: attempt.attemptId, disposition: 'set-aside', count: 2 },
  ]);

  await restoreSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  expect(refExists(refOf(spec, attempt.attemptId, 'restore-requested'))).toBe(true);
  const next = await nextAttempt(spec, subject);
  expect(await readFile(join(root, 'src', 'app.ts'), 'utf8')).toBe(HALF);
  expect(await readFile(join(root, 'src', 'lib.ts'), 'utf8')).toBe(LIB);
  expect((await agent.journal.read(next.attemptId))?.inherited).toMatchObject({
    fromAttemptId: attempt.attemptId,
    snapshot: sha,
    disposition: 'set-aside',
  });
  expect(await listSecuredWork(agent, spec.specId)).toEqual({ items: [] });

  // Attempt 2's commit of the restored files names the attempt it inherited them from.
  await next.finalize(next.agent);
  const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 2 });
  await interruptAgentAttempt(agent, {
    subject,
    step: 'implement',
    attempt: 2,
    actor: owner,
    requestId: randomUUID(),
    work: 'commit',
    interruptsDigest: check.interrupt.kind === 'available' ? check.interrupt.digest : '',
  });
  const [second] = attemptCommits(next.attemptId);
  expect(git(root, 'log', '-1', '--format=%B', second!)).toContain(
    `Nevo-Inherited: ${attempt.attemptId}`,
  );
});

it('keeps set-aside work when its Task is cancelled and the Specification abandoned; only Drop deletes it', async () => {
  const { spec, subject, attempt } = await stoppedAttempt('Set aside kept');
  const agent = await openAgentAttempts(engine);
  await setAside(agent, subject);
  const ref = refOf(spec, attempt.attemptId, 'set-aside');
  const sha = git(root, 'rev-parse', ref).trim();

  await setTaskStatus(await openWorkflow(engine), {
    specId: spec.specId,
    taskId: 'a',
    status: 'cancelled',
    reason: 'Not needed.',
    actor: owner,
  });
  await abandonSpecification(await openWorkflow(engine), {
    specId: spec.specId,
    reason: 'Not needed any more.',
    actor: owner,
  });
  expect(git(root, 'rev-parse', ref).trim()).toBe(sha);
  expect((await listSecuredWork(agent, spec.specId)).items).toMatchObject([
    { attemptId: attempt.attemptId, disposition: 'set-aside' },
  ]);

  const input = { specId: spec.specId, attemptId: attempt.attemptId, actor: owner };
  await expect(dropSecuredWork(agent, input)).rejects.toMatchObject({
    code: 'WORKFLOW_INPUT_INVALID',
  });
  await expect(dropSecuredWork(agent, { ...input, confirmDestructive: true })).resolves.toEqual({
    attemptId: attempt.attemptId,
    sha,
  });
  expect(refExists(ref)).toBe(false);
});

it('refuses a Close while set-aside work exists, deleting nothing, and closes once it is dropped', async () => {
  await pinIntegrationTarget();
  const { spec, subject, attempt } = await stoppedAttempt('Set aside blocks Close');
  const agent = await openAgentAttempts(engine);
  await setAside(agent, subject);
  const ref = refOf(spec, attempt.attemptId, 'set-aside');
  const sha = git(root, 'rev-parse', ref).trim();
  const found = await resolveSpecificationForRead(engine, spec.specId);
  const workspaceId = found.status === 'available' ? found.workspaceId : '';

  // The preview names it as a blocker, never in what the Close deletes.
  const closing = await closingWorkOf(engine, workspaceId, spec.specId);
  expect(closing.deleted).toEqual([]);
  expect(closing.setAside).toMatchObject([
    { kind: 'set-aside', work: { ref, sha, disposition: 'set-aside', count: 2 } },
  ]);

  // A set-aside ref that cannot be read (no journal) blocks too, named by its ref.
  const orphan = `refs/nevo/set-aside/${spec.specId}/task/a/${randomUUID()}`;
  git(root, 'update-ref', orphan, sha);
  expect((await closingWorkOf(engine, workspaceId, spec.specId)).setAside).toContainEqual({
    kind: 'unreadable',
    ref: orphan,
  });
  // The owner's list says so before the Close does, beside the work it can read.
  const listed = await listSecuredWork(agent, spec.specId, subject);
  expect(listed).toMatchObject({ items: [{ attemptId: attempt.attemptId }], unreadable: true });
  expect(
    await listSecuredWork(agent, spec.specId, { kind: 'specification', specId: spec.specId }),
  ).toEqual({ items: [] });
  const damaged = {
    ...agent,
    journal: { ...agent.journal, read: () => Promise.reject(new Error('damaged')) },
  };
  expect(await listSecuredWork(damaged, spec.specId)).toEqual({ items: [], unreadable: true });
  const close = () =>
    closeSpecification(closable(), { operationId: randomUUID(), specId: spec.specId });
  const refused = (await close().catch((error: unknown) => error)) as Error;
  expect(refused).toMatchObject({ code: 'CLOSE_SET_ASIDE_WORK' });
  expect(refused.message).toContain('Task a, step');
  expect(refused.message).toContain('must be restored or dropped first');
  expect(refused.message).toContain('git update-ref -d <ref>');
  git(root, 'update-ref', '-d', orphan);

  // A Close's deletion step never accepts set-aside work, even when a recorded set names it.
  await expect(deleteConfirmedWork(root, [{ ref, sha }])).rejects.toMatchObject({
    code: 'CLOSE_SECURED_WORK_DELETION_FAILED',
  });
  expect(git(root, 'rev-parse', ref).trim()).toBe(sha);

  // A requested restore is still set-aside work: Close keeps refusing until the restore applies.
  await restoreSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  const requested = refOf(spec, attempt.attemptId, 'restore-requested');
  await expect(close()).rejects.toMatchObject({ code: 'CLOSE_SET_ASIDE_WORK' });
  expect(git(root, 'rev-parse', requested).trim()).toBe(sha);

  // Dropped: the Close goes through.
  await dropSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
    confirmDestructive: true,
  });
  await expect(close()).resolves.toMatchObject({ status: 'completed' });
});

it('refuses a Close over a requested restore of set-aside work no attempt record names', async () => {
  await pinIntegrationTarget();
  const { spec, subject, attempt } = await stoppedAttempt('Restore requested, journal lost');
  const agent = await openAgentAttempts(engine);
  await setAside(agent, subject);
  await restoreSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  const requested = refOf(spec, attempt.attemptId, 'restore-requested');
  const sha = git(root, 'rev-parse', requested).trim();
  const found = await resolveSpecificationForRead(engine, spec.specId);
  const workspaceId = found.status === 'available' ? found.workspaceId : '';

  // The requested restore whose attempt record is lost: only its snapshot says it is set aside.
  const lost = `refs/nevo/restore-requested/${spec.specId}/task/a/${randomUUID()}`;
  git(root, 'update-ref', lost, sha);
  git(root, 'update-ref', '-d', requested);
  // A requested restore whose snapshot cannot be read blocks too: when in doubt, never pass it.
  const foreign = `refs/nevo/restore-requested/${spec.specId}/task/a/${randomUUID()}`;
  git(root, 'update-ref', foreign, 'HEAD');
  expect((await closingWorkOf(engine, workspaceId, spec.specId)).setAside).toEqual(
    [
      { kind: 'unreadable', ref: lost },
      { kind: 'unreadable', ref: foreign },
    ].sort((a, b) => (a.ref < b.ref ? -1 : 1)),
  );

  const close = () =>
    closeSpecification(closable(), { operationId: randomUUID(), specId: spec.specId });
  await expect(close()).rejects.toMatchObject({ code: 'CLOSE_SET_ASIDE_WORK' });
  expect(git(root, 'rev-parse', lost).trim()).toBe(sha);
  expect(refExists(foreign)).toBe(true);

  // Removed by hand, as the refusal says: the Close goes through.
  git(root, 'update-ref', '-d', lost);
  git(root, 'update-ref', '-d', foreign);
  await expect(close()).resolves.toMatchObject({ status: 'completed' });
});

it('closes once set-aside work was restored by the next attempt of its step', async () => {
  await pinIntegrationTarget();
  const { spec, subject, attempt } = await stoppedAttempt('Set aside restored then Close');
  const agent = await openAgentAttempts(engine);
  await setAside(agent, subject);
  await restoreSecuredWork(agent, {
    specId: spec.specId,
    attemptId: attempt.attemptId,
    actor: owner,
  });
  const next = await nextAttempt(spec, subject);
  await next.finalize(next.agent);
  const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: 2 });
  await interruptAgentAttempt(agent, {
    subject,
    step: 'implement',
    attempt: 2,
    actor: owner,
    requestId: randomUUID(),
    work: 'commit',
    interruptsDigest: check.interrupt.kind === 'available' ? check.interrupt.digest : '',
  });

  await expect(
    closeSpecification(closable(), { operationId: randomUUID(), specId: spec.specId }),
  ).resolves.toMatchObject({ status: 'completed' });
});

// --- The agent's proposal for its work at a suspension, and the definition's delegation (#328) ---

const SUSPEND = { result: 'needs-spec-change', feedback: 'The API contract is undecided.' };

/** The case's Task workflow delegates `work` on `implement`'s escalation (`work.delegated`). */
async function delegate(work: readonly string[]) {
  const file = join(root, '.nevo', 'definitions', 'workflow', 'task-standard.yaml');
  const text = (await readFile(file, 'utf8')).replace(/\r\n/gu, '\n');
  const escalation = '        feedback: required\n        escalate: true\n';
  expect(text).toContain(escalation);
  await writeFile(
    file,
    text.replace(escalation, `${escalation}        work: { delegated: [${work.join(', ')}] }\n`),
  );
}

/**
 * Task `a`'s agent attempt suspends `implement` with `src/app.ts` changed, proposing `disposition`
 * (`partial`: the file is partially staged, which Git cannot secure exactly; `documentsOnly`: the
 * agent changes no file, only the Specification's overview through SpecFlow). Returns the held
 * suspension, if the finalize held it, and the finalize's result.
 */
async function suspendingAttempt(
  title: string,
  options: {
    readonly delegated?: readonly string[];
    readonly disposition?: 'commit' | 'set-aside' | 'discard';
    readonly partial?: true;
    readonly documentsOnly?: true;
    readonly faults?: (boundary: FinalizeBoundary) => void | Promise<void>;
  } = {},
) {
  await autoCommitDocuments(false);
  if (options.delegated !== undefined) {
    await delegate(options.delegated);
  }

  const spec = await newSpecification(title);
  const subject = await approvedTask(spec);
  git(root, 'add', '-A');
  commitStaged(root, 'Specification and Tasks');
  const attempt = await agentAttempt(spec, {
    subject,
    step: 'implement',
    archetype: 'implementer',
    ...(options.documentsOnly ? {} : { declared: ['src/app.ts'] }),
    input: SUSPEND,
    ...(options.disposition !== undefined ? { disposition: options.disposition } : {}),
    ...(options.faults !== undefined ? { faults: options.faults } : {}),
    work: async (owned) => {
      if (options.documentsOnly) {
        const overview = `${spec.directory}/overview.md`;
        await saveDocument(spec, 'overview', overview, '# Overview by the agent\n', owned);

        return;
      }

      await writeFile(join(root, 'src', 'app.ts'), HALF);
      if (options.partial) {
        git(root, 'add', 'src/app.ts');
        await writeFile(join(root, 'src', 'app.ts'), `${HALF}export const more = 1;\r\n`);
      }
    },
  });
  const finalized =
    options.faults !== undefined
      ? await attempt.finalize(attempt.faulty).catch((error: unknown) => error)
      : await attempt.finalize(attempt.agent);
  const held = (await inspectActions(await openWorkflow(engine), subject)).heldSuspension;

  return { spec, subject, attempt, held, finalized, agent: await openAgentAttempts(engine) };
}

const confirmHeld = (
  agent: AgentAttemptDependencies,
  subject: { kind: 'task'; specId: string; taskId: string },
  digest: string,
  extra: { work?: 'commit' | 'set-aside' | 'discard'; confirmDestructive?: true } = {},
) =>
  confirmAgentResult(agent, {
    subject,
    step: 'implement',
    attempt: 1,
    actor: owner,
    requestId: randomUUID(),
    confirmsDigest: digest,
    ...extra,
  });

it('applies a delegated set-aside without the owner, labelled by the definition', async () => {
  const { spec, attempt, held } = await suspendingAttempt('Delegated set-aside', {
    delegated: ['set-aside', 'discard'],
  });
  // Without --work the set's only one of commit and set-aside applies; discard never does.
  expect(held).toBeUndefined();
  const ref = refOf(spec, attempt.attemptId, 'set-aside');
  expect(refExists(ref)).toBe(true);
  expect(git(root, 'status', '--porcelain', '--', 'src')).toBe('');
  const [commit] = attemptCommits(attempt.attemptId);
  const message = git(root, 'log', '-1', '--format=%B', commit!);
  expect(message).toContain('Nevo-Delegated: definition');
  expect(message).toContain(`Nevo-Snapshot: ${git(root, 'rev-parse', ref).trim()}`);
});

it('holds a delegated discard the agent did not name: discard is never implicit', async () => {
  const { spec, attempt, held } = await suspendingAttempt('Discard not named', {
    delegated: ['discard'],
  });
  expect(held).toMatchObject({ step: 'implement', attempt: 1 });
  expect(held!.paths).toContain('src/app.ts');
  expect(held!.proposedWork).toBeUndefined();
  expect(refExists(refOf(spec, attempt.attemptId))).toBe(false);
  expect(git(root, 'status', '--porcelain', '--', 'src')).not.toBe('');
});

it('applies a delegated discard the agent names explicitly', async () => {
  const { spec, attempt, held } = await suspendingAttempt('Discard named', {
    delegated: ['discard'],
    disposition: 'discard',
  });
  expect(held).toBeUndefined();
  expect(refExists(refOf(spec, attempt.attemptId))).toBe(true);
  expect(git(root, 'status', '--porcelain', '--', 'src')).toBe('');
  const [commit] = attemptCommits(attempt.attemptId);
  expect(git(root, 'log', '-1', '--format=%B', commit!)).toContain('Nevo-Delegated: definition');
});

it('holds an undelegated choice; the owner Confirm starts from the proposal', async () => {
  const { spec, subject, attempt, held, agent } = await suspendingAttempt('Not delegated', {
    delegated: ['commit'],
    disposition: 'set-aside',
  });
  expect(held).toMatchObject({ proposedWork: 'set-aside' });
  expect(attemptCommits(attempt.attemptId)).toEqual([]);
  // The owner names no --work: the agent's proposal is what Confirm does.
  const confirmed = await confirmHeld(agent, subject, held!.confirmsDigest);
  expect(confirmed).toMatchObject({
    postActions: [{ action: 'work-snapshot' }, { action: 'attempt-commit' }],
  });
  expect(refExists(refOf(spec, attempt.attemptId, 'set-aside'))).toBe(true);
  const [commit] = attemptCommits(attempt.attemptId);
  expect(git(root, 'log', '-1', '--format=%B', commit!)).not.toContain('Nevo-Delegated');
});

it('lets the owner override the proposal: a proposed discard is committed instead', async () => {
  const { spec, subject, attempt, held, agent } = await suspendingAttempt('Override', {
    disposition: 'discard',
  });
  expect(held).toMatchObject({ proposedWork: 'discard' });
  // Defaulting to the proposed discard still needs the owner's destructive confirmation.
  await expect(confirmHeld(agent, subject, held!.confirmsDigest)).rejects.toMatchObject({
    code: 'WORKFLOW_INPUT_INVALID',
  });
  await confirmHeld(agent, subject, held!.confirmsDigest, { work: 'commit' });
  expect(refExists(refOf(spec, attempt.attemptId))).toBe(false);
  const [commit] = attemptCommits(attempt.attemptId);
  expect(filesOf(commit!)).toContain('src/app.ts');
  expect(git(root, 'status', '--porcelain', '--', 'src')).toBe('');
});

it('holds a delegated set-aside whose check fails, with the reason the Confirm shows', async () => {
  const { spec, subject, attempt, held, agent } = await suspendingAttempt('Check fails', {
    delegated: ['set-aside'],
    partial: true,
  });
  expect(held).toBeDefined();
  expect(refExists(refOf(spec, attempt.attemptId, 'set-aside'))).toBe(false);
  await expect(
    checkHeldSuspensionSecure(agent, { subject, step: 'implement', attempt: 1 }),
  ).resolves.toMatchObject({ kind: 'unavailable', code: 'WORKFLOW_WORK_UNSUPPORTED' });
});

it('decides a delegated set-aside once: a finalize replayed after the checkout changed does the same', async () => {
  const { spec, attempt, held, finalized } = await suspendingAttempt('Replayed set-aside', {
    delegated: ['set-aside'],
    faults: (boundary) => {
      if (boundary === 'step-published') {
        throw new Error('Crash at step-published.');
      }
    },
  });
  expect((finalized as Error).message).toBe('Crash at step-published.');
  expect(held).toBeUndefined();

  // The file is now partially staged: judged again, the set-aside could not be secured (held).
  git(root, 'add', 'src/app.ts');
  await writeFile(join(root, 'src', 'app.ts'), `${HALF}export const more = 1;\r\n`);
  const replayed = await attempt.finalize(attempt.agent);
  // Published as decided, the work-snapshot post action runs on the checkout as it is now: Git
  // cannot secure the partially staged file exactly, so it fails for Retry, securing nothing.
  expect(replayed).toMatchObject({
    kind: 'finished',
    postActions: [{ action: 'work-snapshot', status: 'failed', code: 'WORKFLOW_WORK_UNSUPPORTED' }],
  });
  expect(refExists(refOf(spec, attempt.attemptId, 'set-aside'))).toBe(false);
});

it('sets nothing aside when the agent changed only SpecFlow documents: committed, nobody decides', async () => {
  const { attempt, held } = await suspendingAttempt('Only documents', {
    delegated: ['set-aside'],
    documentsOnly: true,
  });
  expect(held).toBeUndefined();
  const [commit] = attemptCommits(attempt.attemptId);
  const message = git(root, 'log', '-1', '--format=%B', commit!);
  expect(message).toContain('Nevo-Delegated: definition');
  expect(message).not.toContain('Nevo-Snapshot');
  expect(filesOf(commit!).some((path) => path.endsWith('overview.md'))).toBe(true);
});

it('refuses --work on a result that does not escalate', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Work on an ordinary result');
  const subject = await approvedTask(spec);
  await expect(
    agentAttempt(spec, {
      subject,
      step: 'implement',
      archetype: 'implementer',
      input: { result: 'done' },
      disposition: 'commit',
      work: () => writeFile(join(root, 'src', 'app.ts'), HALF),
    }),
  ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
});

it('keeps several set-aside attempts of one Task apart: each restores on its own, a conflict refuses and keeps it', async () => {
  await pinIntegrationTarget();
  const { spec, subject, attempt } = await stoppedAttempt('Two set-asides');
  const agent = await openAgentAttempts(engine);
  await setAside(agent, subject);
  const first = refOf(spec, attempt.attemptId, 'set-aside');
  // Attempt `n` writes `files`, stops, and the owner interrupts it with `work`.
  const stopped = async (
    n: number,
    files: Readonly<Record<string, string>>,
    work: 'commit' | 'set-aside',
  ) => {
    const run = await agentAttempt(spec, {
      subject,
      step: 'implement',
      archetype: 'implementer',
      attempt: n,
      propose: false,
      work: async () => {
        for (const [path, text] of Object.entries(files)) {
          await writeFile(join(root, 'src', path), text);
        }
      },
    });
    await run.finalize(run.agent);
    const check = await checkAgentInterrupt(agent, { subject, step: 'implement', attempt: n });
    await interruptAgentAttempt(agent, {
      subject,
      step: 'implement',
      attempt: n,
      actor: owner,
      requestId: randomUUID(),
      work,
      interruptsDigest: check.interrupt.kind === 'available' ? check.interrupt.digest : '',
    });

    return run;
  };

  // Attempt 2 changes the same file (and another), stops, and is set aside too.
  const second = await stopped(
    2,
    { 'app.ts': 'export const app = "second";\n', 'other.ts': 'export const other = 2;\n' },
    'set-aside',
  );
  const secondRef = refOf(spec, second.attemptId, 'set-aside');
  const secondSha = git(root, 'rev-parse', secondRef).trim();
  expect(git(root, 'rev-parse', first).trim()).not.toBe(secondSha);
  expect(
    (await listSecuredWork(agent, spec.specId)).items.map((item) => [
      item.attempt,
      item.disposition,
    ]),
  ).toEqual([
    [2, 'set-aside'],
    [1, 'set-aside'],
  ]);

  // One restore at a time: the first is requested, the second waits for it.
  await expect(
    restoreSecuredWork(agent, { specId: spec.specId, attemptId: attempt.attemptId, actor: owner }),
  ).resolves.toMatchObject({ tier: expect.stringMatching(/^[AB]$/u) as unknown });
  await expect(
    restoreSecuredWork(agent, { specId: spec.specId, attemptId: second.attemptId, actor: owner }),
  ).rejects.toMatchObject({
    code: 'WORKFLOW_WORK_RESTORE_REFUSED',
    message: expect.stringContaining('is restored at the next start already') as unknown,
  });

  // Attempt 3 brings the first back (before the agent runs) and its work is committed.
  const third = await stopped(3, {}, 'commit');
  expect(refExists(first)).toBe(false);
  expect(filesOf(attemptCommits(third.attemptId)[0]!)).toContain('src/app.ts');
  expect(await readFile(join(root, 'src', 'app.ts'), 'utf8')).toBe(HALF);

  // The second changed src/app.ts too, which the committed first changed since: refused, kept.
  await expect(
    restoreSecuredWork(agent, { specId: spec.specId, attemptId: second.attemptId, actor: owner }),
  ).rejects.toMatchObject({
    code: 'WORKFLOW_WORK_RESTORE_REFUSED',
    message: expect.stringContaining('SpecFlow cannot restore the work safely') as unknown,
  });
  expect(git(root, 'rev-parse', secondRef).trim()).toBe(secondSha);
  expect(await readFile(join(root, 'src', 'app.ts'), 'utf8')).toBe(HALF);

  // A further set-aside of other files restores on its own while the second stays kept.
  const fourth = await stopped(4, { 'fourth.ts': 'export const fourth = 4;\n' }, 'set-aside');
  await expect(
    restoreSecuredWork(agent, { specId: spec.specId, attemptId: fourth.attemptId, actor: owner }),
  ).resolves.toMatchObject({ tier: expect.stringMatching(/^[AB]$/u) as unknown });
  await stopped(5, {}, 'commit');
  expect(await readFile(join(root, 'src', 'fourth.ts'), 'utf8')).toBe('export const fourth = 4;\n');
  expect(refExists(refOf(spec, fourth.attemptId, 'set-aside'))).toBe(false);
  expect(git(root, 'rev-parse', secondRef).trim()).toBe(secondSha);
});
