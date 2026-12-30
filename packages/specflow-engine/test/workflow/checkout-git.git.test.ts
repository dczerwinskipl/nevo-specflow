// Integration (real project, real Git): the owner's Git state of a Specification checkout and the
// owner's commit of chosen files (ADR 0029): each kind of file, the waits they imply, a commit of
// SpecFlow's saves and outside files, a failed attempt's work (a partial commit keeps Confirm
// waiting, the rest releases it), an open and a taken-over attempt's work, and the refusals (split
// group, stale state, a save still waiting in the queue whatever the file's kind). Each case runs on
// a copy of one template (`../support/agent-attempt-project.ts`). An entry that forgot older operations
// keeps the state readable and makes every saved file one group (#259).
import { createHash, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { expect, it } from 'vitest';

import {
  applyDocumentChange,
  commitCheckoutFiles,
  confirmAgentResult,
  flushDocumentCommits,
  inspectActions,
  openAgentAttempts,
  openWorkflow,
  readCheckoutGitState,
  takeOverAgentAttempt,
  type CheckoutGitState,
} from '../../src/testing';
import { sha256Hex } from '../../src/hash';
import { BRANCH_UPDATE_RELATIVE_DIR } from '../../src/specs/branch-update/model';
import {
  applyLedgerUpsert,
  readLedgerRecord,
  withLedgerLock,
  writeLedgerRecord,
} from '../../src/specs/durable';
import { unfinishedGitOperationOf } from '../../src/specs/coordination/git-operation';
import { ManualCommitInterrupted } from '../../src/specs/manual-commit';
import {
  recordOwnerCommitIntent,
  recoverOwnerCommits,
} from '../../src/workflow/agent/owner/owner-commit';
import { serializeRunRecord } from '../../src/workflow/state/codec';
import { withLongHistory } from '../../src/workflow/state/long-history.test-support';
import {
  readSpecificationRun,
  stateTextOf,
  writeRunFiles,
} from '../../src/workflow/state/run-files.test-support';
import { runEntryFileName } from '../../src/workflow/state/run-history';
import {
  agentAttempt,
  autoCommitDocuments,
  cleanup,
  dirty,
  engine,
  filesOf,
  newSpecification,
  ONE_STEP,
  owner,
  ownerSave,
  ownerStep,
  put,
  root,
  saveDocument,
  toBreakdownReview,
  treeDocument,
  useAttemptProject,
  type Spec,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';
import { symlinksAvailable } from '../support/platform';

useAttemptProject('specflow-checkout-git-');

type On = Extract<CheckoutGitState, { git: 'on' }>;

async function stateOf(spec: Spec): Promise<On> {
  const state = await readCheckoutGitState(engine, await openAgentAttempts(engine), spec.specId);
  if (state.git !== 'on') {
    throw new Error('Git is off.');
  }

  return state;
}

async function commit(spec: Spec, paths: readonly string[], state?: On) {
  const current = state ?? (await stateOf(spec));

  return commitCheckoutFiles(engine, await openAgentAttempts(engine), {
    specId: spec.specId,
    operationId: randomUUID(),
    paths,
    revision: current.revision,
    message: 'Commit chosen files',
    principal: 'local:owner',
  });
}

const kinds = (state: On) => Object.fromEntries(state.files.map((file) => [file.path, file.kind]));

it('reads the Git state: clean, each kind of file with what waits, and off', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Git state');
  const clean = await stateOf(spec);
  expect(clean).toMatchObject({
    branch: 'feature/work',
    files: [],
    attempts: [],
  });
  expect(clean).not.toHaveProperty('incompleteCause');
  expect(clean.waits).toEqual({});

  // A SpecFlow save waits only for Close; Run with agent does not wait for it.
  const overview = `${spec.directory}/overview.md`;
  await ownerSave(spec, 'overview.md', '# Saved in SpecFlow\n');
  const saved = await stateOf(spec);
  expect(saved.files).toEqual([{ path: overview, status: 'M', kind: 'saved' }]);
  expect(saved.waits).toEqual({ close: 'uncommitted-files' });

  // A file changed outside SpecFlow makes Run with agent wait too; a new file is `A`.
  await put('src/app.ts', 'export const app = "edited";\n');
  await put('src/new.ts', 'export const added = true;\n');
  const outside = await stateOf(spec);
  expect(kinds(outside)).toEqual({
    [overview]: 'saved',
    'src/app.ts': 'outside',
    'src/new.ts': 'outside',
  });
  expect(outside.files.find((file) => file.path === 'src/new.ts')?.status).toBe('A');
  expect(outside.waits).toEqual({
    runWithAgent: 'uncommitted-files',
    close: 'uncommitted-files',
  });
  expect(outside.revision).not.toBe(saved.revision);
  // It is no plain hash of what everybody with the state sees and a guessed content.
  const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
  expect(saved.revision).not.toBe(
    sha256(
      JSON.stringify([
        saved.branch,
        saved.files.map((file) => [file.path, file.kind, file.group ?? null, null]),
        [[overview, sha256('# Saved in SpecFlow\n')]],
        [],
      ]),
    ),
  );
  expect(outside.operation).toBeUndefined();

  // An unfinished merge is named: it has its own way to finish, and nothing is committed meanwhile.
  // No branch update is open here, so SpecFlow did not start it.
  const mergeHead = join(root, '.git', 'MERGE_HEAD');
  await writeFile(mergeHead, `${git(root, 'rev-parse', 'HEAD')}\n`);
  const merging = await stateOf(spec);
  expect(merging).toMatchObject({
    operation: { kind: 'merge', startedBy: 'git' },
    files: outside.files,
  });
  // With automatic commits off Confirm saves: only its commit waits for the merge.
  const waits = {
    runWithAgent: 'git-operation-in-progress',
    commit: 'git-operation-in-progress',
    close: 'git-operation-in-progress',
  } as const;
  expect(merging.waits).toEqual(waits);
  const { boundary } = await openAgentAttempts(engine);
  expect(await boundary.unfinishedGitOperation(engine.workspace.workspaceId)).toEqual(
    merging.operation,
  );

  // The same with no changed file, and Confirm too once SpecFlow commits its saves itself. An
  // update journal that cannot be read leaves the merge SpecFlow's.
  await rm(mergeHead);
  git(root, 'add', '--all');
  commitStaged(root, 'by hand');
  await writeFile(mergeHead, `${git(root, 'rev-parse', 'HEAD')}\n`);
  await autoCommitDocuments(true);
  const updates = join(engine.context.project.stateRoot, BRANCH_UPDATE_RELATIVE_DIR);
  await mkdir(updates, { recursive: true });
  await writeFile(join(updates, `${randomUUID()}.json`), '{"version":1}');
  expect(await stateOf(spec)).toMatchObject({
    operation: { kind: 'merge', startedBy: 'specflow' },
    files: [],
    waits: { ...waits, confirm: 'git-operation-in-progress' },
  });

  // Git off: there is no Git state to show, and the merge still there blocks nothing.
  await writeFile(join(root, '.nevo', 'config.yaml'), 'runtime: {}\ngit:\n  enabled: false\n');
  expect(await readCheckoutGitState(engine, await openAgentAttempts(engine), spec.specId)).toEqual({
    git: 'off',
  });
  expect(await boundary.unfinishedGitOperation(engine.workspace.workspaceId)).toBeUndefined();
}, 600_000);

it('names the commit of HEAD and what holds the checkout, and neither makes a commit stale', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Moved');
  await put('src/app.ts', 'export const app = "edited";\n');
  const seen = await stateOf(spec);
  expect(seen.head).toBe(git(root, 'rev-parse', 'HEAD'));
  expect(seen).not.toHaveProperty('holder');

  await put('terminal.txt', 'from a terminal\n');
  git(root, 'add', 'terminal.txt');
  expect(commitStaged(root, 'from a terminal')).toBe(true);
  // An update whose journal cannot be read holds the checkout as well: nothing is admitted then.
  const updates = join(engine.context.project.stateRoot, BRANCH_UPDATE_RELATIVE_DIR);
  await mkdir(updates, { recursive: true });
  const journal = join(updates, `${randomUUID()}.json`);
  await writeFile(journal, '{"version":1}');
  const later = await stateOf(spec);
  expect(later).toEqual({ ...seen, head: git(root, 'rev-parse', 'HEAD'), holder: 'operation' });
  expect(later.head).not.toBe(seen.head);

  await rm(journal);
  await commit(spec, ['src/app.ts'], seen);
  expect(await stateOf(spec)).toMatchObject({ files: [], head: git(root, 'rev-parse', 'HEAD') });
}, 600_000);

it('tells the Git operations apart that a checkout and a linked worktree can be in the middle of', async () => {
  const spec = await newSpecification('Git operations');
  const worktree = `${root}-operations`;
  cleanup.push(worktree);
  const at = (cwd: string, ...args: string[]) => {
    try {
      git(cwd, '-c', 'user.name=Owner', '-c', 'user.email=owner@example.com', ...args);
    } catch {
      // It stopped on the conflict.
    }
  };

  const commitOf = (cwd: string, content: string) => {
    writeFileSync(join(cwd, 'src/app.ts'), content);
    at(cwd, 'commit', '--quiet', '--all', '-m', content);

    return git(cwd, 'rev-parse', 'HEAD');
  };

  git(root, 'worktree', 'add', '--quiet', '-b', 'feature/other', worktree);
  const theirs = [commitOf(worktree, 'theirs 1'), commitOf(worktree, 'theirs 2')] as const;
  commitOf(root, 'ours 1');
  const ours = [commitOf(root, 'ours 2'), commitOf(root, 'ours 3')] as const;
  const patch = `${root}-operations.patch`;
  cleanup.push(patch);

  for (const [cwd, branch, [first, second]] of [
    [root, 'feature/work', theirs],
    [worktree, 'feature/other', ours],
  ] as const) {
    const now = () => unfinishedGitOperationOf(engine.context, { workspaceId: 'any', root: cwd });
    at(cwd, 'merge', second);
    expect(await now()).toEqual({ kind: 'merge', startedBy: 'git' });
    // The operation can have left conflict markers in the configuration too.
    const config = resolve(root, '.nevo/config.yaml');
    const before = await readFile(config);
    await writeFile(config, '<<<<<<< HEAD\ngit:\n=======\n');
    expect(await now()).toEqual({ kind: 'merge', startedBy: 'git' });
    await writeFile(config, before);
    at(cwd, 'merge', '--abort');

    for (const backend of ['--merge', '--apply']) {
      at(cwd, 'rebase', backend, second);
      expect(await now()).toEqual({ kind: 'rebase', startedBy: 'git', branch });
      if (cwd === root) {
        // HEAD is detached: the Git state names the branch the rebase works on.
        expect(await stateOf(spec)).toMatchObject({
          branch,
          operation: { kind: 'rebase', startedBy: 'git' },
          waits: { runWithAgent: 'git-operation-in-progress' },
        });
      }

      at(cwd, 'rebase', '--abort');
    }

    // The conflict of the first of two is committed by hand: only the list of the rest is left.
    at(cwd, 'cherry-pick', first, second);
    expect(await now()).toEqual({ kind: 'cherry-pick', startedBy: 'git' });
    commitOf(cwd, 'resolved by hand');
    expect(await now()).toEqual({ kind: 'cherry-pick', startedBy: 'git' });
    at(cwd, 'cherry-pick', '--quit');

    at(cwd, 'revert', '--no-edit', 'HEAD~2', 'HEAD~1');
    expect(await now()).toEqual({ kind: 'revert', startedBy: 'git' });
    commitOf(cwd, 'reverted by hand');
    expect(await now()).toEqual({ kind: 'revert', startedBy: 'git' });
    at(cwd, 'revert', '--quit');

    git(cwd, 'format-patch', '-1', first, `--output=${patch}`);
    at(cwd, 'am', patch);
    expect(await now()).toEqual({ kind: 'other', startedBy: 'git' });
    at(cwd, 'am', '--abort');

    // Git leaves this behind a rebase that ended.
    await writeFile(resolve(cwd, git(cwd, 'rev-parse', '--git-path', 'REBASE_HEAD')), `${first}\n`);
    expect(await now()).toBeUndefined();
  }
}, 600_000);

it('commits SpecFlow saves and files changed outside SpecFlow as the owner, an edited save included', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Owner commit');
  const overview = `${spec.directory}/overview.md`;
  await ownerSave(spec, 'overview.md', '# Saved in SpecFlow\n');
  await put('src/app.ts', 'export const app = "outside";\n');

  const result = await commit(spec, [overview, 'src/app.ts']);
  expect(result.commit.state).toBe('committed');
  expect(filesOf('HEAD')).toEqual([overview, 'src/app.ts']);
  expect(git(root, 'log', '-1', '--format=%s')).toBe('Commit chosen files');
  expect(dirty()).toEqual([]);
  expect(
    (
      await readLedgerRecord(engine.context, engine.workspace.workspaceId, {
        kind: 'specification',
        id: spec.specId,
      })
    )?.entries ?? [],
  ).toEqual([]);

  // A SpecFlow save edited on disk afterwards is the owner's now: it is committed as it is.
  await ownerSave(spec, 'overview.md', '# Saved again\n');
  await put(overview, '# Edited by hand after the save\n');
  const edited = await stateOf(spec);
  expect(kinds(edited)).toEqual({ [overview]: 'outside' });
  await commit(spec, [overview], edited);
  expect(dirty()).toEqual([]);
  expect(git(root, 'show', `HEAD:${overview}`)).toBe('# Edited by hand after the save');
  expect(
    (
      await readLedgerRecord(engine.context, engine.workspace.workspaceId, {
        kind: 'specification',
        id: spec.specId,
      })
    )?.entries ?? [],
  ).toEqual([]);
}, 600_000);

it('refuses a split group, a stale state and a save still waiting in the queue; nothing is committed', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Refusals');
  // A rename saves the old and the new path together: one group, committed together.
  await applyDocumentChange(engine, spec.specId, randomUUID(), {
    action: 'create',
    documents: [{ path: 'notes.md', content: 'Notes.\n' }],
    folders: [],
  });
  await commit(spec, [`${spec.directory}/notes.md`]);
  const head = git(root, 'rev-parse', 'HEAD');
  const { document } = await treeDocument(spec, 'notes.md');
  await applyDocumentChange(engine, spec.specId, randomUUID(), {
    action: 'rename',
    target: { kind: 'document', documentId: document.id },
    name: 'renamed.md',
    expectedRevision: document.revision,
  });
  const notes = `${spec.directory}/renamed.md`;
  const state = await stateOf(spec);
  const group = state.files.find((file) => file.path === notes)?.group;
  expect(group).toBeDefined();
  expect(state.files.filter((file) => file.group === group).length).toBeGreaterThan(1);
  await expect(commit(spec, [notes], state)).rejects.toMatchObject({
    code: 'MANUAL_COMMIT_SUBSET_INVALID',
    details: { cause: 'closure-incomplete' },
  });

  // The files changed after the owner looked at them: stale.
  await put('src/app.ts', 'export const app = "later";\n');
  await expect(commit(spec, ['src/app.ts'], state)).rejects.toMatchObject({
    code: 'MANUAL_COMMIT_STALE',
  });
  // A path that is not uncommitted.
  await expect(commit(spec, ['src/missing.ts'])).rejects.toMatchObject({
    code: 'MANUAL_COMMIT_SUBSET_INVALID',
    details: { cause: 'path-not-uncommitted' },
  });

  // With automatic commits on, a save waits in the queue until it is committed: busy.
  await autoCommitDocuments(true);
  await ownerSave(spec, 'overview.md', '# Queued\n');
  const queued = await stateOf(spec);
  const overview = `${spec.directory}/overview.md`;
  if (queued.files.some((file) => file.path === overview)) {
    await expect(commit(spec, [overview], queued)).rejects.toMatchObject({
      code: 'MANUAL_COMMIT_UNAVAILABLE',
    });
  }

  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
}, 600_000);

it('asks for no commit of what the document queue takes, and names the one that failed', async () => {
  await autoCommitDocuments(true);
  const spec = await newSpecification('Queue');
  const overview = `${spec.directory}/overview.md`;
  await ownerSave(spec, 'overview.md', '# Queued\n');
  // Close commits the queue itself before it looks, so nothing waits for the owner.
  expect(await stateOf(spec)).toMatchObject({
    files: [{ path: overview, kind: 'saved', locked: 'document-save-pending' }],
    waits: { commit: 'document-save-pending' },
  });

  // Beside a file only the owner can commit, that one asks and the queued one stays locked.
  await put('src/app.ts', 'export const app = "edited";\n');
  const both = await stateOf(spec);
  expect(both.waits).toEqual({ runWithAgent: 'uncommitted-files', close: 'uncommitted-files' });
  expect(both.files.map((file) => file.locked)).toEqual(['document-save-pending', undefined]);

  // Its commit fails on a later edit: the owner retries it first, and is not asked for another.
  await put(overview, '# Edited outside meanwhile\n');
  await flushDocumentCommits(engine, { workspaceId: engine.workspace.workspaceId, root });
  const failed = await stateOf(spec);
  expect(failed.files.find((file) => file.path === overview)?.locked).toBe(
    'document-commit-failed',
  );
  expect(failed.waits).toEqual({
    runWithAgent: 'document-commit-failed',
    commit: 'document-commit-failed',
    close: 'document-commit-failed',
  });
}, 600_000);

it('reads the Git state and commits every saved file together once an entry forgot older operations (#259)', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Forgotten operations');
  await applyDocumentChange(engine, spec.specId, randomUUID(), {
    action: 'create',
    documents: [{ path: 'notes.md', content: 'Notes.\n' }],
    folders: [],
  });
  await ownerSave(spec, 'overview.md', '# Saved in SpecFlow\n');
  const notes = `${spec.directory}/notes.md`;
  const overview = `${spec.directory}/overview.md`;
  // The overview forgot its oldest operations (more than the ledger keeps per path).
  const owner = { kind: 'specification', id: spec.specId } as const;
  await withLedgerLock(engine.context, async () => {
    const record = await readLedgerRecord(engine.context, engine.workspace.workspaceId, owner);
    await writeLedgerRecord(engine.context, {
      ...record!,
      entries: record!.entries.map((entry) =>
        entry.path === overview ? { ...entry, operationCount: 60 } : entry,
      ),
    });
  });
  const head = git(root, 'rev-parse', 'HEAD');

  // The Git state stays readable: every saved file is one group, committed only together.
  const state = await stateOf(spec);
  const groups = new Set(
    state.files.filter((file) => file.kind === 'saved').map((file) => file.group),
  );
  expect(kinds(state)).toMatchObject({ [notes]: 'saved', [overview]: 'saved' });
  expect([...groups]).toHaveLength(1);
  expect([...groups][0]).toBeDefined();
  await expect(commit(spec, [notes], state)).rejects.toMatchObject({
    code: 'MANUAL_COMMIT_SUBSET_INVALID',
    message: expect.stringContaining('Repository → Commit → Select all') as string,
    details: { cause: 'closure-unprovable', paths: [overview] },
  });
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);

  // The owner's deliberate commit of all of them goes, every other safeguard intact.
  await commit(spec, [notes, overview], state);
  expect(filesOf('HEAD')).toEqual([notes, overview].sort());
  expect(dirty()).toEqual([]);
}, 600_000);

it('records hundreds of uncommitted history entries, runs the next steps and commits them together', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Long uncommitted history');
  await toBreakdownReview(spec);
  await ownerStep(spec, { result: 'fail', feedback: 'Once more.' });
  const directory = join(root, spec.directory);
  const run = await readSpecificationRun(directory);
  const lengthened = { ...run, run: withLongHistory(run.run, 700, 'Once more.') };
  await writeRunFiles(directory, lengthened);
  const uncommitted = () =>
    readLedgerRecord(engine.context, engine.workspace.workspaceId, {
      kind: 'specification',
      id: spec.specId,
    });
  // Each entry is one more operation on the state file, as the steps themselves record it.
  const state = `${spec.directory}/.execution/specification.yaml`;
  const stateSha256 = sha256Hex(stateTextOf(lengthened));
  await withLedgerLock(engine.context, async () => {
    const subject = {
      projectId: engine.context.project.projectId,
      workspaceId: engine.workspace.workspaceId,
      workspaceRoot: root,
      owner: { kind: 'specification', id: spec.specId },
    } as const;
    let record = await uncommitted();
    // The entries of the steps above are committed already.
    const committed = serializeRunRecord(run).entries.length;
    for (const { sequence, text } of serializeRunRecord(lengthened).entries.slice(committed)) {
      record = applyLedgerUpsert(record, subject, {
        operationId: randomUUID(),
        reason: 'auto-commit-off',
        recordedAt: '2026-12-23T10:00:00.000Z',
        branch: 'feature/work',
        head: null,
        paths: [
          { path: state, postSha256: stateSha256 },
          {
            path: `${spec.directory}/.execution/history/specification/${runEntryFileName(sequence)}`,
            postSha256: sha256Hex(text),
          },
        ],
      });
    }

    await writeLedgerRecord(engine.context, record!);
  });

  await ownerStep(spec, { tasks: [{ id: 'web', title: 'Web', type: 'implementation' }] });
  await ownerStep(spec, { result: 'pass' });
  const entries = (await uncommitted())!.entries.map((entry) => entry.path);
  expect(entries.length).toBeGreaterThan(600);

  // Nothing is cut: the agent's admission and the owner see every file, all of them SpecFlow's.
  const git = await stateOf(spec);
  expect(git).not.toHaveProperty('incompleteCause');
  expect(git.files.map((file) => file.path).sort()).toEqual(dirty());
  expect(new Set(git.files.map((file) => file.kind))).toEqual(new Set(['saved']));
  await commit(
    spec,
    git.files.map((file) => file.path),
    git,
  );
  expect(filesOf('HEAD')).toEqual([...entries].sort());
  expect(dirty()).toEqual([]);
  expect(await uncommitted()).toBeUndefined();
}, 600_000);

it('commits an open attempt’s settled work, and refuses an attempt file whose save still waits in the queue', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Open attempt');
  const overview = `${spec.directory}/overview.md`;
  const attempt = await agentAttempt(spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    propose: false,
    work: async (owned) => {
      await saveDocument(spec, 'overview', overview, '# Started by the agent\n', owned);
      await put('src/app.ts', 'export const app = "agent";\n');
    },
  });
  expect(await attempt.finalize(attempt.agent)).toEqual({ kind: 'turn-ended' });
  const open = await stateOf(spec);
  expect(kinds(open)).toMatchObject({ [overview]: 'attempt', 'src/app.ts': 'attempt' });
  // SpecFlow commits it when the step ends: it is in the way, and no commit is asked for.
  expect(open.waits).toEqual({ runWithAgent: 'attempt-open', close: 'attempt-open' });
  await put('src/new.ts', 'export const added = true;\n');
  expect((await stateOf(spec)).waits).toEqual({
    runWithAgent: 'uncommitted-files',
    close: 'uncommitted-files',
  });
  await rm(join(root, 'src/new.ts'));

  // Its saves settled: an open attempt blocks no deliberate commit of its work.
  await commit(spec, ['src/app.ts'], open);
  expect(filesOf('HEAD')).toEqual(['src/app.ts']);
  const head = git(root, 'rev-parse', 'HEAD');

  // A save of its document still waits in the queue: refused whatever the file's kind.
  await autoCommitDocuments(true);
  await ownerSave(spec, 'overview.md', '# Queued\n');
  const queued = await stateOf(spec);
  expect(kinds(queued)[overview]).toBe('attempt');
  await expect(commit(spec, [overview], queued)).rejects.toMatchObject({
    code: 'MANUAL_COMMIT_UNAVAILABLE',
    details: { cause: 'queue-not-empty', paths: [overview] },
  });
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
}, 600_000);

it('commits a failed attempt’s work: a partial commit keeps Confirm waiting, the rest releases it', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Failed attempt');
  await toBreakdownReview(spec);
  const overview = `${spec.directory}/overview.md`;
  const attempt = await agentAttempt(spec, {
    step: 'breakdown-review',
    archetype: 'reviewer',
    input: { result: 'pass', feedback: 'Ready.' },
    declared: ['src/app.ts'],
    work: async (owned) => {
      await saveDocument(spec, 'overview', overview, '# Reviewed by the agent\n', owned);
      await put('src/app.ts', 'export const app = 2;\n');
    },
    faults: async (boundary) => {
      if (boundary === 'post-actions-pending') {
        await put('src/app.ts', 'export const app = 3;\n');
      }
    },
  });
  expect(await attempt.finalize(attempt.faulty)).toMatchObject({
    kind: 'awaiting-confirmation',
    postActions: [{ action: 'attempt-commit', status: 'failed' }],
  });

  const state = await stateOf(spec);
  expect(state.attempts).toEqual([
    expect.objectContaining({ attemptId: attempt.attemptId, state: 'commit-failed' }),
  ]);
  expect(kinds(state)[overview]).toBe('attempt');
  expect(kinds(state)['src/app.ts']).toBe('attempt');
  // A failed commit asks the owner, who may commit the work in its place.
  expect(state.waits).toEqual({
    runWithAgent: 'attempt-commit-failed',
    confirm: 'attempt-commit-failed',
    close: 'attempt-commit-failed',
  });

  const workflow = await openWorkflow(engine);
  const confirmOf = async () => {
    const projection = await inspectActions(workflow, spec.subject);

    return projection.position.kind === 'awaiting-confirmation'
      ? { action: projection.actions.confirm, digest: projection.position.confirmsDigest }
      : undefined;
  };

  // Only the agent's code file: the attempt's documents stay uncommitted, so Confirm still waits.
  const partial = await commit(spec, ['src/app.ts'], state);
  expect(partial.released).toEqual([]);
  expect(filesOf('HEAD')).toEqual(['src/app.ts']);
  expect((await confirmOf())?.action?.unavailable?.reason).toBe('attempt-commit-failed');

  // The rest of its work: the hold is released, the attempt says the owner committed it.
  const rest = await stateOf(spec);
  const result = await commit(
    spec,
    rest.files.map((file) => file.path),
    rest,
  );

  expect(result.released).toEqual([attempt.attemptId]);
  const journal = await (await openAgentAttempts(engine)).journal.read(attempt.attemptId);
  expect(journal?.postActions?.[0]).toMatchObject({
    state: 'done',
    outcomes: [{ status: 'completed', by: 'owner' }],
  });
  const shown = await confirmOf();
  expect(shown?.action?.unavailable).toBeUndefined();
  await expect(
    confirmAgentResult(attempt.agent, {
      subject: spec.subject,
      step: 'breakdown-review',
      attempt: 1,
      actor: owner,
      requestId: randomUUID(),
      confirmsDigest: shown!.digest,
    }),
  ).resolves.toMatchObject({ transition: 'approved' });
}, 600_000);

it('commits a taken-over attempt’s work, grouped under that attempt', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Taken over');
  const overview = `${spec.directory}/overview.md`;
  const attempt = await agentAttempt(spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    propose: false,
    work: (owned) => saveDocument(spec, 'overview', overview, '# Started by the agent\n', owned),
  });
  expect(await attempt.finalize(attempt.agent)).toEqual({ kind: 'turn-ended' });
  // Its Turn ended with no result: its work is already the attempt's, holding nothing.
  const ended = await stateOf(spec);
  expect(ended.attempts).toEqual([
    expect.objectContaining({ attemptId: attempt.attemptId, state: 'open', paths: [overview] }),
  ]);
  expect(ended.waits.confirm).toBeUndefined();
  await takeOverAgentAttempt(attempt.agent, {
    subject: spec.subject,
    step: 'requirements',
    attempt: 1,
    actor: owner,
  });

  const state = await stateOf(spec);
  expect(state.attempts).toEqual([
    expect.objectContaining({
      attemptId: attempt.attemptId,
      state: 'taken-over',
      paths: [overview],
    }),
  ]);
  expect(state.files.find((file) => file.path === overview)).toMatchObject({
    kind: 'attempt',
    attemptId: attempt.attemptId,
  });
  // SpecFlow's own records (the execution state the take-over wrote) are never the agent's work.
  expect(
    state.files.filter(
      (file) => file.path.startsWith(`${spec.directory}/.execution/`) && file.kind === 'attempt',
    ),
  ).toEqual([]);
  // A taken-over attempt holds nothing. Its file holds what SpecFlow saved for the agent, so the
  // clean-baseline admission of Run with agent accepts it: only Close waits.
  expect(state.waits).toEqual({ close: 'uncommitted-files' });

  await commit(
    spec,
    state.files.map((file) => file.path),
    state,
  );
  expect(dirty()).toEqual([]);
  expect((await stateOf(spec)).attempts).toEqual([]);
}, 600_000);

/** The breakdown review whose attempt commit failed (an outside edit of its declared file). */
async function failedReview(spec: Spec) {
  await toBreakdownReview(spec);
  const overview = `${spec.directory}/overview.md`;
  const attempt = await agentAttempt(spec, {
    step: 'breakdown-review',
    archetype: 'reviewer',
    input: { result: 'pass', feedback: 'Ready.' },
    declared: ['src/app.ts'],
    work: async (owned) => {
      await saveDocument(spec, 'overview', overview, '# Reviewed by the agent\n', owned);
      await put('src/app.ts', 'export const app = 2;\n');
    },
    faults: async (boundary) => {
      if (boundary === 'post-actions-pending') {
        await put('src/app.ts', 'export const app = 3;\n');
      }
    },
  });
  await attempt.finalize(attempt.faulty);

  return attempt;
}

const attemptCommitOf = async (attemptId: string) =>
  (await (await openAgentAttempts(engine)).journal.read(attemptId))?.postActions?.[0];

it('survives a crash between the intent, the commit and its record: the replay releases the attempt', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Crash');
  const attempt = await failedReview(spec);
  const agent = await openAgentAttempts(engine);

  // An intent whose commit never reserved anything (a crash before it): recovery drops it.
  await recordOwnerCommitIntent(agent, attempt.attemptId, randomUUID(), ['src/app.ts']);
  expect(await recoverOwnerCommits(agent)).toEqual([]);
  expect(await attemptCommitOf(attempt.attemptId)).toMatchObject({ state: 'failed' });
  expect((await attemptCommitOf(attempt.attemptId))?.ownerCommits).toBeUndefined();

  // A crash after the commit exists, before anything recorded it: the attempt still waits.
  const state = await stateOf(spec);
  const paths = state.files.map((file) => file.path);
  const input = {
    specId: spec.specId,
    operationId: randomUUID(),
    paths,
    revision: state.revision,
    message: 'Commit the agent work',
    principal: 'local:owner',
  };
  const stop = () => Promise.reject(new ManualCommitInterrupted('afterCommit'));
  await expect(
    commitCheckoutFiles(engine, agent, input, { deps: { hooks: { afterCommit: stop } } }),
  ).rejects.toBeInstanceOf(ManualCommitInterrupted);
  expect(await attemptCommitOf(attempt.attemptId)).toMatchObject({
    state: 'failed',
    ownerCommits: [{ operationId: input.operationId, state: 'pending' }],
  });

  // Another request under the same id is refused; the same request completes and releases it.
  await expect(
    commitCheckoutFiles(engine, agent, { ...input, paths: ['src/app.ts'] }),
  ).rejects.toMatchObject({ code: 'DOCUMENT_OPERATION_CONFLICT' });
  await expect(
    commitCheckoutFiles(engine, agent, { ...input, principal: 'local:someone-else' }),
  ).rejects.toMatchObject({ code: 'DOCUMENT_OPERATION_CONFLICT' });

  const replayed = await commitCheckoutFiles(engine, agent, input);
  expect(replayed).toMatchObject({ replayed: true, released: [attempt.attemptId] });
  expect(await attemptCommitOf(attempt.attemptId)).toMatchObject({ state: 'done' });
  expect(dirty()).toEqual([]);
}, 600_000);

it('refuses while an agent Turn works in the same checkout, which all but the owner’s answers wait for', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Busy');
  // The Turn is admitted and dispatched and changes a file; it has not ended (no finalize).
  await agentAttempt(spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    propose: false,
    work: () => put('README.md', '# Edited\n'),
  });
  const head = git(root, 'rev-parse', 'HEAD');
  expect(await stateOf(spec)).toMatchObject({ head, holder: 'agent' });
  await expect(commit(spec, ['README.md'])).rejects.toMatchObject({ code: 'SPEC_BUSY' });
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  // Confirm and Reject do not wait: an answer is saved and applied after the Turn.
  const allButAnswersWait = (reason: string) => ({
    runWithAgent: reason,
    commit: reason,
    close: reason,
  });
  const working = await stateOf(spec);
  expect(kinds(working)['README.md']).toBe('outside');
  expect(working.waits).toEqual(allButAnswersWait('agent-working'));

  // Only the Session may know that its outcome is unknown: who reads the state says so.
  const { workflow, journal } = await openAgentAttempts(engine);
  const agent = () => Promise.resolve('agent-outcome-unknown' as const);
  expect(
    await readCheckoutGitState(engine, { workflow, journal, agent }, spec.specId),
  ).toMatchObject({ holder: 'agent', waits: allButAnswersWait('agent-outcome-unknown') });
}, 600_000);

it('never asks for the agent’s files between the end of its Turn and its commit', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Handover', ONE_STEP);
  const seen: On['waits'][] = [];
  const attempt = await agentAttempt(spec, {
    step: 'write',
    archetype: 'spec-writer',
    declared: ['src/app.ts'],
    work: () => put('src/app.ts', 'export const app = "agent";\n'),
    faults: async () => {
      seen.push((await stateOf(spec)).waits);
    },
  });

  // The Turn ends and its commit runs after the first read of one state and before the others.
  const { workflow, journal } = attempt.agent;
  const during = await readCheckoutGitState(
    engine,
    {
      workflow,
      journal,
      agent: async () => {
        await attempt.finalize(attempt.faulty);

        return 'agent-working';
      },
    },
    spec.specId,
  );
  // One read says who works, so the holder and the waits never disagree.
  expect(during).toMatchObject({
    holder: 'agent',
    files: [],
    waits: { commit: 'agent-working' },
  });

  // At every boundary of the finalize the agent holds the files, then its commit does.
  const reasons = seen.map(({ runWithAgent }) => runWithAgent);
  expect([...new Set(reasons)]).toEqual(['agent-working', 'attempt-commit-pending']);
  expect(seen.every((waits) => waits.commit === waits.runWithAgent)).toBe(true);
  expect((await stateOf(spec)).waits).toEqual({});
}, 600_000);

it('never asks for the files another Specification’s agent changed in the checkout', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Asks', ONE_STEP);
  const other = await newSpecification('Works', ONE_STEP);
  const seen: On['waits'][] = [];
  let pending: On | undefined;
  const look = async () => {
    const state = await stateOf(spec);
    seen.push(state.waits);
    if (state.waits.commit === 'attempt-commit-pending') {
      pending ??= state;
    }
  };

  const attempt = await agentAttempt(other, {
    step: 'write',
    archetype: 'spec-writer',
    declared: ['src/app.ts'],
    work: async () => {
      await put('src/app.ts', 'export const app = "agent";\n');
      await look();
    },
    faults: async (boundary) => {
      await look();
      if (boundary === 'post-actions-pending') {
        await put('src/app.ts', 'export const app = "outside";\n');
      }
    },
  });
  await attempt.finalize(attempt.faulty);

  // While it works everything waits for it, then its files wait for its own commit.
  expect([...new Set(seen.map(({ runWithAgent }) => runWithAgent))]).toEqual([
    'agent-working',
    'attempt-commit-pending',
  ]);
  expect(seen.every((waits) => waits.commit === waits.runWithAgent)).toBe(true);
  expect(seen.every((waits) => waits.close === waits.runWithAgent)).toBe(true);
  expect(pending?.waits.confirm).toBeUndefined();
  const locked = expect.objectContaining({
    path: 'src/app.ts',
    kind: 'attempt',
    locked: 'other-owner',
  }) as unknown;
  expect(pending?.files).toContainEqual(locked);

  // Its commit failed: the owner commits the work there, never from here.
  const elsewhere = 'other-specification';
  const failed = await stateOf(spec);
  expect(failed.waits).toEqual({
    runWithAgent: elsewhere,
    commit: elsewhere,
    close: elsewhere,
  });
  expect(failed.attempts).toEqual([]);
  expect(failed.files).toContainEqual(locked);
  await expect(commit(spec, ['src/app.ts'], failed)).rejects.toMatchObject({
    code: 'MANUAL_COMMIT_SUBSET_INVALID',
    details: { cause: 'locked-other-owner' },
  });
  expect((await stateOf(other)).waits.runWithAgent).toBe('attempt-commit-failed');

  // A file changed outside SpecFlow is asked for as ever, and committed without the agent's.
  await put('README.md', '# Edited\n');
  expect((await stateOf(spec)).waits).toEqual({
    runWithAgent: 'uncommitted-files',
    close: 'uncommitted-files',
  });
  await commit(spec, ['README.md']);
  expect(filesOf('HEAD')).toEqual(['README.md']);

  const rest = await stateOf(other);
  await commit(
    other,
    rest.files.map((file) => file.path),
    rest,
  );
  expect((await stateOf(spec)).waits).toEqual({});
}, 600_000);

it('lets nothing wait for the workflow state another Specification saved', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Reads', ONE_STEP);
  const other = await newSpecification('Asks something', ONE_STEP);
  // Its agent ends its Turn without a result and without changing a file.
  const attempt = await agentAttempt(other, {
    step: 'write',
    archetype: 'spec-writer',
    propose: false,
    work: () => Promise.resolve(),
  });
  expect(await attempt.finalize(attempt.agent)).toEqual({ kind: 'turn-ended' });

  const state = await stateOf(spec);
  expect(state.files.length).toBeGreaterThan(0);
  expect(state.files.every((file) => file.locked === 'other-owner')).toBe(true);
  // No file can be chosen here, but no start and no Close waits for them.
  expect(state.waits).toEqual({ commit: 'other-specification' });
  expect((await stateOf(other)).waits).toEqual({});
}, 600_000);

it.skipIf(!symlinksAvailable)(
  'does not commit a symbolic link: it is locked, and a request naming it is refused',
  async () => {
    await autoCommitDocuments(false);
    const spec = await newSpecification('Link');
    await symlink('app.ts', join(root, 'src', 'link.ts'));
    const state = await stateOf(spec);
    expect(state.files).toEqual([
      expect.objectContaining({ path: 'src/link.ts', kind: 'outside', locked: 'symlink' }),
    ]);
    await expect(commit(spec, ['src/link.ts'], state)).rejects.toMatchObject({
      code: 'MANUAL_COMMIT_SUBSET_INVALID',
      details: { cause: 'locked-symlink' },
    });
  },
  600_000,
);
