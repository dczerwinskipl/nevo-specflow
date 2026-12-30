import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { listDocumentChangeJournals } from '../../src/specs/documents/write/journal-store';
import { readJournalPlanPaths } from '../../src/specs/documents/reads/commit-reader';
import {
  abandonWorkspaceExecutionAdmission,
  admitWorkspaceExecution,
  type WorkspaceExecutionIntent,
} from '../../src/execution';

import {
  abortBranchUpdate,
  continueBranchUpdate,
  previewBranchUpdate,
  readBranchCommits,
  readBranchUpdateStatus,
  readContinueReadiness,
  recordBranchUpdateResolver,
  recordBranchUpdateResolverAgentInLock,
  recoverBranchUpdate,
  reviewedAsItIs,
  updateBranch,
  type BranchUpdateHooks,
  type ContinueReadiness,
} from '../../src/specs/branch-update';
import { readWorktreeChanges, readWorktreePatches } from '../../src/workflow/checkout-git';
import { workspaceRegistryPath } from '../../src/project/workspace/registry/registry';
import { createJournalPath, listCreateJournals } from '../../src/specs/create/journal';
import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  installDefinitionsForTesting,
  openAgentAttempts,
  readCheckoutGitState,
} from '../../src/testing';
import {
  clearCommitSeams,
  commitSeams,
  movesBranch,
  onceAt,
  stuckGit,
} from '../support/commit-seams';
import { commitStaged, createGitTestProject, git } from '../support/git-project';
import { awaitProcessMarker, reapVitestWorker, spawnVitestWorker } from '../support/process-worker';

vi.mock('../../src/version-control/commits/git-adapter', async (original) =>
  (await import('../support/commit-seams')).withCommitSeams(original),
);
// The document queue is read for real; one test names a queued document change of the checkout.
vi.mock('../../src/specs/documents/write/journal-store', async (original) => {
  const actual = await original<typeof import('../../src/specs/documents/write/journal-store')>();

  return { ...actual, listDocumentChangeJournals: vi.fn(actual.listDocumentChangeJournals) };
});
vi.mock('../../src/specs/documents/reads/commit-reader', async (original) => {
  const actual = await original<typeof import('../../src/specs/documents/reads/commit-reader')>();

  return { ...actual, readJournalPlanPaths: vi.fn(actual.readJournalPlanPaths) };
});

/**
 * #264 against real Git: merge, each conflict kind, Continue staging, Abort, crash cuts, the start
 * point of a partially squash-merged branch, a stale preview and the commit list. Small fixtures:
 * one Specification in a linked worktree, a few one-line files.
 */

const cleanup: string[] = [];
afterEach(async () => {
  clearCommitSeams();
  for (const root of cleanup.splice(0).reverse()) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
});

const crash = (): Promise<void> => Promise.reject(new Error('simulated crash'));

async function put(root: string, files: Record<string, string | Buffer | null>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      git(root, 'rm', '-q', '--', path);
      continue;
    }

    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
    // Out of the index first, so that Git always hashes the new content: after a clock step a rewrite
    // of the same size can look unchanged, and the commit below would be skipped.
    git(root, 'rm', '-q', '--cached', '--ignore-unmatch', '--', path);
    git(root, 'add', '--', path);
  }

  commitStaged(root, 'change ' + Object.keys(files).join(', '));
}

/**
 * Project Home on `main` with `base` committed; `prepare` may check out another branch for the
 * Specification's worktree to start from (Project Home goes back to `main` after Create).
 */
async function fixture(
  base: Record<string, string | Buffer>,
  prepare?: (root: string) => Promise<void>,
) {
  const root = await createGitTestProject('branch-update-', 'runtime: {}\n');
  cleanup.push(root);
  git(root, 'branch', '-M', 'main');
  git(root, 'config', '--local', 'user.name', 'Owner');
  git(root, 'config', '--local', 'user.email', 'owner@example.invalid');
  await writeFile(
    join(root, '.nevo/config.yaml'),
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  git(root, 'add', '.nevo/config.yaml');
  await put(root, base);
  const engine = await bootstrapProjectHome(root);
  // Installed (and committed) on main up front, as in a project that has used SpecFlow before.
  await installDefinitionsForTesting(engine);
  await prepare?.(root);

  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Branch update',
    created: '2026-12-16',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  cleanup.push(dirname(spec.workspaceRoot));
  if (prepare !== undefined) {
    git(root, 'checkout', '-q', 'main');
  }

  git(spec.workspaceRoot, 'add', '-A');
  commitStaged(spec.workspaceRoot, 'spec records');

  return { root, engine, spec, work: spec.workspaceRoot, specId: spec.specId };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function start(f: Fixture, hooks: BranchUpdateHooks = {}, operationId = randomUUID()) {
  const preview = await previewBranchUpdate(f.engine, f.specId);
  expect(preview.blockers).toEqual([]);
  const result = await updateBranch(
    f.engine,
    { specId: f.specId, operationId, base: 'git', previewFingerprint: preview.fingerprint },
    hooks,
  );

  return { operationId, preview, result };
}

/** The owner confirms what they were shown: every file as `readiness` names it. */
const confirm = (readiness: ContinueReadiness) => ({
  reviewFingerprint: readiness.reviewFingerprint,
  reviewed: reviewedAsItIs(readiness),
});

describe('branch update against real Git', () => {
  it('merges a clean update, refusing a stale preview first, and lists the commits', async () => {
    const f = await fixture({ 'shared.txt': 'base\n' });
    await put(f.work, { 'branch.txt': 'branch\n' });
    await put(f.root, { 'main.txt': 'main 1\n' });
    const head = git(f.work, 'rev-parse', 'HEAD');

    const preview = await previewBranchUpdate(f.engine, f.specId);
    expect(preview).toMatchObject({
      branch: git(f.work, 'branch', '--show-current'),
      integration: { branch: 'main', source: 'configured' },
      relation: { behind: 1, upToDate: false, bothSides: { count: 0 } },
      blockers: [],
    });
    expect((await readBranchCommits(f.engine, { specId: f.specId, range: 'incoming' })).total).toBe(
      1,
    );

    // A saved document change waiting for its commit is named, never committed by the read, and
    // any change of the queue makes the preview stale.
    const queued = { workspaceId: preview.workspaceId, operationId: randomUUID(), stage: 'queued' };
    vi.mocked(listDocumentChangeJournals).mockResolvedValueOnce([
      queued as unknown as Awaited<ReturnType<typeof listDocumentChangeJournals>>[number],
    ]);
    const pending = await previewBranchUpdate(f.engine, f.specId);
    expect(pending.consequences).toEqual([
      expect.objectContaining({ kind: 'documents-pending', count: 1 }),
    ]);
    expect(pending.fingerprint).not.toBe(preview.fingerprint);
    expect(git(f.work, 'rev-parse', 'HEAD')).toBe(head);

    // The queued change's own file is the queue's to commit; any other uncommitted file blocks.
    await writeFile(join(f.work, 'doc.md'), 'saved\n');
    vi.mocked(readJournalPlanPaths).mockResolvedValue(['doc.md']);
    vi.mocked(listDocumentChangeJournals).mockResolvedValueOnce([
      queued as unknown as Awaited<ReturnType<typeof listDocumentChangeJournals>>[number],
    ]);
    expect((await previewBranchUpdate(f.engine, f.specId)).blockers).toEqual([]);
    await writeFile(join(f.work, 'notes.txt'), 'mine\n');
    vi.mocked(listDocumentChangeJournals).mockResolvedValueOnce([
      queued as unknown as Awaited<ReturnType<typeof listDocumentChangeJournals>>[number],
    ]);
    expect((await previewBranchUpdate(f.engine, f.specId)).blockers).toEqual([
      expect.objectContaining({
        kind: 'uncommitted-changes',
        repository: expect.objectContaining({
          count: 1,
          paths: [expect.objectContaining({ path: 'notes.txt' })],
        }) as unknown,
      }),
    ]);
    // While an agent works here only it is waited for: nobody commits its files meanwhile.
    const agentTurn = { operationId: randomUUID(), ownerId: 'session-1', binding: 'c'.repeat(64) };
    const checkout = { specId: f.specId, workspaceId: preview.workspaceId };
    await admitWorkspaceExecution(f.engine, agentTurn, checkout);
    const { blockers } = await previewBranchUpdate(f.engine, f.specId);
    expect(blockers.map(({ kind }) => kind)).toEqual(['agent-turn']);
    await abandonWorkspaceExecutionAdmission(f.engine, agentTurn, checkout);
    vi.mocked(readJournalPlanPaths).mockReset();
    await rm(join(f.work, 'doc.md'));
    await rm(join(f.work, 'notes.txt'));

    await put(f.root, { 'main.txt': 'main 2\n' });
    await expect(
      updateBranch(f.engine, {
        specId: f.specId,
        operationId: randomUUID(),
        base: 'git',
        previewFingerprint: preview.fingerprint,
      }),
    ).rejects.toMatchObject({ code: 'BRANCH_UPDATE_STALE' });

    const { result } = await start(f);
    const tip = git(f.root, 'rev-parse', 'main');
    expect(result).toMatchObject({
      kind: 'operation',
      operation: { stage: 'completed', outcome: 'merged', conflicts: [] },
    });
    const sha = git(f.work, 'rev-parse', 'HEAD');
    expect(git(f.work, 'log', '-1', '--format=%P', sha)).toBe(head + ' ' + tip);
    expect(git(f.work, 'log', '-1', '--format=%an <%ae>|%ce', sha)).toBe(
      'Owner <owner@example.invalid>|engine@nevo.invalid',
    );
    expect(git(f.work, 'status', '--porcelain')).toBe('');

    const page = await readBranchCommits(f.engine, { specId: f.specId, range: 'branch', limit: 1 });
    expect(page.commits[0]).toMatchObject({
      sha,
      merge: true,
      author: { name: 'Owner' },
      specflow: {
        action: 'branch-update',
        integration: { branch: 'main', commit: tip },
        resolvers: [],
      },
    });
    expect(page.nextCursor).toBeDefined();
    const next = await readBranchCommits(f.engine, {
      specId: f.specId,
      range: 'branch',
      limit: 1,
      cursor: page.nextCursor!,
    });
    expect(next.commits[0]?.sha).not.toBe(sha);
    expect((await readBranchCommits(f.engine, { specId: f.specId, range: 'incoming' })).total).toBe(
      0,
    );
    expect((await previewBranchUpdate(f.engine, f.specId)).relation?.upToDate).toBe(true);
  }, 150000);

  it('pins each conflict kind and continues with exactly C and the included paths', async () => {
    const binary = (text: string) => Buffer.concat([Buffer.from(text), Buffer.from([0, 1, 2])]);
    const f = await fixture({
      'c.txt': 'line\n',
      'bin.dat': binary('base'),
      'dm.txt': 'keep\n',
      'r.txt': 'rename me\n',
    });
    await put(f.work, { 'c.txt': 'branch\n', 'bin.dat': binary('branch'), 'dm.txt': null });
    git(f.work, 'mv', 'r.txt', 'r-branch.txt');
    commitStaged(f.work, 'rename on branch');
    await put(f.root, { 'c.txt': 'main\n', 'bin.dat': binary('main'), 'dm.txt': 'changed\n' });
    git(f.root, 'mv', 'r.txt', 'r-main.txt');
    commitStaged(f.root, 'rename on main');

    const { operationId, preview, result } = await start(f);
    expect(result).toMatchObject({
      kind: 'operation',
      operation: {
        stage: 'conflicts',
        conflicts: [
          { path: 'bin.dat', kind: 'binary' },
          { path: 'c.txt', kind: 'content' },
          { path: 'dm.txt', kind: 'delete-modify' },
          // Each side's rename names its source; the original has none.
          { path: 'r-branch.txt', kind: 'rename', from: 'r.txt' },
          { path: 'r-main.txt', kind: 'rename', from: 'r.txt' },
          { path: 'r.txt', kind: 'rename' },
        ],
      },
    });
    const id = { specId: f.specId, operationId };

    // A Session id alone grants nothing; the resolver's agent is recorded at Turn time, by the
    // admission of a Turn bound to the update (as the Runtime's Session effects admit it).
    await recordBranchUpdateResolver(f.engine, { ...id, sessionId: 'session-1' });
    const target = { specId: f.specId, workspaceId: preview.workspaceId };
    const turn = (ownerId: string): WorkspaceExecutionIntent => ({
      operationId: randomUUID(),
      ownerId,
      binding: 'b'.repeat(64),
      branchUpdateOperationId: operationId,
    });
    const recordAgent = (sessionId: string) => () =>
      recordBranchUpdateResolverAgentInLock(f.engine, {
        operationId,
        sessionId,
        turnId: 'turn-' + sessionId,
        provider: 'claude-code',
        model: 'opus',
      });
    // Only the recorded resolver Session's Turn is admitted while the update is open.
    await expect(
      admitWorkspaceExecution(f.engine, turn('session-2'), target, {
        beforePublish: recordAgent('session-2'),
      }),
    ).rejects.toThrow();
    const { branchUpdateOperationId: _update, ...ordinaryTurn } = turn('session-1');
    await expect(admitWorkspaceExecution(f.engine, ordinaryTurn, target)).rejects.toMatchObject({
      code: 'EXECUTION_GIT_OPERATION_IN_PROGRESS',
      operation: { kind: 'merge', startedBy: 'specflow' },
    });
    const resolverTurn = turn('session-1');
    await admitWorkspaceExecution(f.engine, resolverTurn, target, {
      beforePublish: recordAgent('session-1'),
    });
    expect((await readContinueReadiness(f.engine, id)).turnRunning).toBe(true);
    // The admitted Turn is the resolver's latest: the UI reads why the agent stopped from it.
    const readMerged = vi.fn(() => Promise.resolve([]));
    expect(
      await readBranchUpdateStatus(f.engine, f.specId, 'integration', readMerged),
    ).toMatchObject({
      kind: 'operation',
      operation: { resolvers: [{ sessionId: 'session-1', turnId: 'turn-session-1' }] },
    });
    // An open update is already decided: nobody waits for the Git host.
    expect(readMerged).not.toHaveBeenCalled();
    await expect(
      recordBranchUpdateResolver(f.engine, { ...id, sessionId: 'session-3' }),
    ).rejects.toMatchObject({ code: 'BRANCH_UPDATE_BUSY', details: { reason: 'turn-running' } });
    await abandonWorkspaceExecutionAdmission(f.engine, resolverTurn, target);

    let readiness = await readContinueReadiness(f.engine, id);
    // No marker can show a binary, delete/modify or rename conflict resolved: each waits for a choice.
    expect(readiness).toMatchObject({
      ready: false,
      markersRemaining: ['c.txt'],
      choiceRequired: ['bin.dat', 'dm.txt', 'r-branch.txt', 'r-main.txt', 'r.txt'],
    });
    await expect(
      continueBranchUpdate(f.engine, { ...id, ...confirm(readiness) }),
    ).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_CONTINUE_BLOCKED',
      details: { reason: 'markers-remaining' },
    });

    await writeFile(join(f.work, 'c.txt'), 'resolved\n');
    // The renames resolved with Git itself: a staged resolution needs no acceptance.
    git(f.work, 'rm', '-q', '--', 'r-main.txt', 'r.txt');
    git(f.work, 'add', '--', 'r-branch.txt');
    await writeFile(join(f.work, 'extra.txt'), 'outside\n');
    readiness = await readContinueReadiness(f.engine, { ...id, include: ['extra.txt'] });
    expect(readiness).toMatchObject({ ready: false, choiceRequired: ['bin.dat', 'dm.txt'] });
    // Untouched binary and delete/modify conflicts: Continue never picks their side silently.
    await expect(
      continueBranchUpdate(f.engine, {
        ...id,
        include: ['extra.txt'],
        ...confirm(readiness),
      }),
    ).rejects.toMatchObject({
      details: { reason: 'choice-required', paths: ['bin.dat', 'dm.txt'] },
    });
    await expect(
      readContinueReadiness(f.engine, { ...id, acceptedAsIs: ['c.txt'] }),
    ).resolves.toMatchObject({ invalidAccept: ['c.txt'] });

    const choice = { include: ['extra.txt'], acceptedAsIs: ['bin.dat', 'dm.txt'] };
    readiness = await readContinueReadiness(f.engine, { ...id, include: ['extra.txt'] });
    expect(readiness.outsideChanges).toEqual([]);
    // The confirmation is of the reviewed state: accepting a conflict invalidates it.
    await expect(
      continueBranchUpdate(f.engine, {
        ...id,
        ...choice,
        ...confirm(readiness),
      }),
    ).rejects.toMatchObject({ details: { reason: 'review-stale' } });
    readiness = await readContinueReadiness(f.engine, { ...id, ...choice });
    expect(readiness).toMatchObject({ ready: true, acceptedAsIs: ['bin.dat', 'dm.txt'] });

    // An accepted file edited after the review: the acceptance was of other bytes.
    await writeFile(join(f.work, 'bin.dat'), Buffer.from([0, 9, 9, 9]));
    await expect(
      continueBranchUpdate(f.engine, {
        ...id,
        ...choice,
        ...confirm(readiness),
      }),
    ).rejects.toMatchObject({ details: { reason: 'review-stale' } });
    readiness = await readContinueReadiness(f.engine, { ...id, ...choice });

    // A Continue interrupted after staging: the staged acceptances are no longer unmerged, yet they
    // stay accepted (and recorded in the commit) while the files are the ones the owner accepted.
    await expect(
      continueBranchUpdate(
        f.engine,
        { ...id, ...choice, ...confirm(readiness) },
        { afterStaged: () => Promise.reject(new Error('simulated crash')) },
      ),
    ).rejects.toThrow('simulated crash');
    await recoverBranchUpdate(f.engine, id);
    readiness = await readContinueReadiness(f.engine, { ...id, include: ['extra.txt'] });
    expect(readiness).toMatchObject({ ready: true, acceptedAsIs: ['bin.dat', 'dm.txt'] });
    // A stale acceptance (a path no longer waiting for a choice) is never ready.
    await expect(
      readContinueReadiness(f.engine, { ...id, include: ['extra.txt'], acceptedAsIs: ['c.txt'] }),
    ).resolves.toMatchObject({ ready: false, invalidAccept: ['c.txt'] });

    const done = await continueBranchUpdate(f.engine, {
      ...id,
      include: ['extra.txt'],
      ...confirm(readiness),
    });
    expect(done).toMatchObject({ stage: 'completed', outcome: 'merged' });
    expect(git(f.work, 'status', '--porcelain')).toBe('');
    expect(git(f.work, 'ls-tree', '--name-only', 'HEAD').split('\n')).toEqual(
      expect.arrayContaining(['bin.dat', 'c.txt', 'dm.txt', 'extra.txt', 'r-branch.txt']),
    );
    expect(git(f.work, 'ls-tree', '--name-only', 'HEAD')).not.toMatch(/r-main\.txt|^r\.txt$/mu);
    const trailers = git(f.work, 'log', '-1', '--format=%(trailers:only,unfold)');
    expect(trailers).toContain('Nevo-Conflicts: 6');
    expect(trailers).toContain('Nevo-Included: 1');
    expect(trailers).toContain('Nevo-Accepted-As-Is: 2');
    expect(git(f.work, 'log', '-1', '--format=%b')).toContain(
      'Accepted by the owner as resolved: bin.dat (binary), dm.txt (delete-modify).',
    );

    const page = await readBranchCommits(f.engine, { specId: f.specId, range: 'branch', limit: 1 });
    expect(page.commits[0]?.specflow).toMatchObject({
      action: 'branch-update',
      conflicts: 6,
      resolvers: [{ sessionId: 'session-1', agents: [{ provider: 'claude-code', model: 'opus' }] }],
    });
  }, 150000);

  it('asks for a choice of a text file Git left without markers, until it is edited', async () => {
    const f = await fixture({ '.gitattributes': '*.lock -merge\n', 'deps.lock': 'base\n' });
    await put(f.work, { 'deps.lock': 'branch\n' });
    await put(f.root, { 'deps.lock': 'main\n' });
    const sub = join(f.work, 'sub');
    const quiet = join(f.work, 'quiet');
    for (const submodule of [sub, quiet]) {
      await mkdir(submodule);
      git(submodule, 'init', '-q');
      git(submodule, 'config', 'user.name', 'Owner');
      git(submodule, 'config', 'user.email', 'owner@example.invalid');
      await writeFile(join(submodule, 'file.txt'), 'file\n');
      git(submodule, 'add', '--', 'file.txt');
      git(submodule, 'commit', '-q', '-m', 'submodule');
    }

    await writeFile(
      join(f.work, '.gitmodules'),
      '[submodule "quiet"]\n\tpath = quiet\n\turl = ./quiet\n\tignore = dirty\n',
    );
    git(f.work, '-c', 'advice.addEmbeddedRepo=false', 'add', '--', '.gitmodules', 'sub', 'quiet');
    commitStaged(f.work, 'submodules');
    // Ignored by its own setting: the update starts with it, so nothing after it can count it.
    await writeFile(join(quiet, 'file.txt'), 'changed\n');
    const { operationId } = await start(f);
    const id = { specId: f.specId, operationId };

    // A file in a linked folder is not the checkout's: its content is not named.
    const outside = await mkdtemp(join(tmpdir(), 'branch-update-outside-'));
    cleanup.push(outside);
    await writeFile(join(outside, 'secret.txt'), 'outside\n');
    await symlink(outside, join(f.work, 'jun'), 'junction');
    await writeFile(join(sub, 'file.txt'), 'changed\n');
    const linked = await readContinueReadiness(f.engine, id);
    expect(linked.outsideChanges).toMatchObject([
      { change: 'untracked' },
      { path: 'sub', change: 'modified' },
    ]);
    expect(JSON.stringify(linked)).not.toContain(
      createHash('sha256').update('outside\n').digest('hex'),
    );
    await rm(join(f.work, 'jun'));
    await writeFile(join(sub, 'file.txt'), 'file\n');

    // A new file in a submodule is nothing the merge commit can have.
    await writeFile(join(sub, 'new.txt'), 'new\n');
    // Only its time differs from the index: no change, and the index is not written anew for it.
    await utimes(join(f.work, '.gitattributes'), new Date(0), new Date(0));
    const indexPath = join(git(f.work, 'rev-parse', '--absolute-git-dir'), 'index');
    const index = await readFile(indexPath);
    const untouched = await readContinueReadiness(f.engine, id);
    expect((await readFile(indexPath)).equals(index)).toBe(true);
    expect(untouched).toMatchObject({
      ready: false,
      outsideChanges: [],
      choiceRequired: ['deps.lock'],
      conflicts: [
        {
          path: 'deps.lock',
          kind: 'content',
          markers: false,
          edited: false,
          content: createHash('sha256').update('branch\n').digest('hex'),
        },
      ],
    });
    await expect(
      continueBranchUpdate(f.engine, { ...id, ...confirm(untouched) }),
    ).rejects.toMatchObject({ details: { reason: 'choice-required', paths: ['deps.lock'] } });

    // The owner's own setting for every submodule holds too, up to Continue.
    git(f.work, 'config', 'diff.ignoreSubmodules', 'dirty');
    await writeFile(join(sub, 'file.txt'), 'changed\n');
    await writeFile(join(f.work, 'deps.lock'), 'regenerated\n');
    expect(await readContinueReadiness(f.engine, id)).toMatchObject({
      ready: true,
      conflicts: [{ resolution: 'resolved', edited: true }],
    });

    await writeFile(join(f.work, 'deps.lock'), 'branch\n');
    const kept = await readContinueReadiness(f.engine, { ...id, acceptedAsIs: ['deps.lock'] });
    expect(kept).toMatchObject({ ready: true, acceptedAsIs: ['deps.lock'] });
    await continueBranchUpdate(f.engine, {
      ...id,
      acceptedAsIs: ['deps.lock'],
      ...confirm(kept),
    });
    expect(git(f.work, 'show', 'HEAD:deps.lock')).toBe('branch');
    expect(git(f.work, 'log', '-1', '--format=%b')).toContain('deps.lock (content)');
  }, 150000);

  it('keeps the pinned baseline and files across a recovery', async () => {
    const f = await fixture({ 'c.txt': 'line\n' });
    await put(f.work, { 'c.txt': 'branch\n' });
    await put(f.root, { 'c.txt': 'main\n' });
    const { operationId } = await start(f);
    const id = { specId: f.specId, operationId };

    // One hunk resolved, markers left: still an edit Abort would discard.
    const conflicted = await readFile(join(f.work, 'c.txt'), 'utf8');
    await writeFile(join(f.work, 'c.txt'), 'partly resolved\n' + conflicted);
    await expect(abortBranchUpdate(f.engine, id)).rejects.toMatchObject({
      details: { reason: 'confirmation-required', resolved: ['c.txt'] },
    });

    // An outside path staged, then a stop that needs a recovery: the baseline does not absorb it.
    await writeFile(join(f.work, 'extra.txt'), 'outside\n');
    git(f.work, 'add', '--', 'extra.txt');
    const marker = join(git(f.work, 'rev-parse', '--absolute-git-dir'), 'CHERRY_PICK_HEAD');
    await writeFile(marker, git(f.work, 'rev-parse', 'HEAD') + '\n');
    expect(await recoverBranchUpdate(f.engine, id)).toMatchObject({ stage: 'recovery-required' });
    await rm(marker);
    expect(await recoverBranchUpdate(f.engine, id)).toMatchObject({ stage: 'conflicts' });

    await writeFile(join(f.work, 'c.txt'), 'resolved\n');
    const readiness = await readContinueReadiness(f.engine, id);
    expect(readiness.outsideChanges).toEqual([
      {
        path: 'extra.txt',
        present: true,
        change: 'staged',
        content: createHash('sha256').update('outside\n').digest('hex'),
      },
    ]);
    await expect(
      continueBranchUpdate(f.engine, { ...id, ...confirm(readiness) }),
    ).rejects.toMatchObject({ details: { reason: 'index-changed', paths: ['extra.txt'] } });

    // A path staged in an IDE while Continue stages never rides along in the merge commit.
    git(f.work, 'rm', '-q', '-f', '--', 'extra.txt');
    const head = git(f.work, 'rev-parse', 'HEAD');
    const clean = await readContinueReadiness(f.engine, id);
    expect(clean).toMatchObject({ ready: true, outsideChanges: [] });
    await expect(
      continueBranchUpdate(
        f.engine,
        { ...id, ...confirm(clean) },
        {
          afterStaged: async () => {
            await writeFile(join(f.work, 'ide.txt'), 'staged elsewhere');
            git(f.work, 'add', '--', 'ide.txt');
          },
        },
      ),
    ).rejects.toMatchObject({ details: { reason: 'index-changed', paths: ['ide.txt'] } });
    expect(git(f.work, 'rev-parse', 'HEAD')).toBe(head);
    await expect(readContinueReadiness(f.engine, id)).resolves.toMatchObject({
      ready: false,
      outsideChanges: [{ path: 'ide.txt', change: 'staged' }],
    });
  }, 150000);

  it('aborts after confirmation and reports the untracked files it left', async () => {
    const f = await fixture({ 'c.txt': 'line\n' });
    await put(f.work, { 'c.txt': 'branch\n' });
    await put(f.root, { 'c.txt': 'main\n' });
    const head = git(f.work, 'rev-parse', 'HEAD');
    const { operationId } = await start(f);
    const id = { specId: f.specId, operationId };
    const mergeOf = async () => {
      const state = await readCheckoutGitState(
        f.engine,
        await openAgentAttempts(f.engine),
        f.specId,
      );

      return state.git === 'on' ? [state.operation, state.holder] : 'git off';
    };

    // The checkout's Git state names SpecFlow's own update, not a merge started in Git.
    expect(await mergeOf()).toEqual([{ kind: 'merge', startedBy: 'specflow' }, 'operation']);

    await writeFile(join(f.work, 'c.txt'), 'resolved\n');
    await writeFile(join(f.work, 'scratch.txt'), 'notes\n');
    // Only a review asks what Git makes of the file: a filter that hangs cannot stop Abort.
    const started = join(f.root, '.nevo/local/filter-started');
    git(f.work, 'config', 'core.attributesFile', join(f.root, '.nevo/local/attributes'));
    await writeFile(join(f.root, '.nevo/local/attributes'), 'c.txt filter=tells\n');
    git(f.work, 'config', 'filter.tells.clean', `touch '${started.replaceAll('\\', '/')}'; cat`);
    await readContinueReadiness(f.engine, id);
    await rm(started);
    await expect(abortBranchUpdate(f.engine, id)).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_ABORT_BLOCKED',
      details: { reason: 'confirmation-required' },
    });
    await expect(readFile(started)).rejects.toMatchObject({ code: 'ENOENT' });

    const report = await abortBranchUpdate(f.engine, { ...id, confirmDestructive: true });
    expect(report).toMatchObject({
      operation: { stage: 'aborted', outcome: 'aborted' },
      headRestored: true,
      mergeStateCleared: true,
      untrackedLeft: ['scratch.txt'],
      modifiedLeft: [],
    });
    expect(git(f.work, 'rev-parse', 'HEAD')).toBe(head);
    expect(await mergeOf()).toEqual([undefined, undefined]);
  }, 150000);

  it('recovers each crash cut from Git evidence', async () => {
    const f = await fixture({ 'c.txt': 'line\n', 'other.txt': 'x\n' });
    await put(f.work, { 'c.txt': 'branch\n' });
    await put(f.root, { 'c.txt': 'main\n' });
    const head = git(f.work, 'rev-parse', 'HEAD');
    const cut = async (hooks: BranchUpdateHooks) => {
      const operationId = randomUUID();
      await expect(start(f, hooks, operationId)).rejects.toThrow('simulated crash');

      return { specId: f.specId, operationId };
    };

    // Before `git merge` ran: nothing happened.
    let id = await cut({ afterMergeInitiated: crash });
    expect(await recoverBranchUpdate(f.engine, id)).toMatchObject({
      stage: 'aborted',
      outcome: 'not-started',
    });

    // rerere staged a recorded resolution and the crash came before the merge's result was
    // recorded: no unmerged entry, but the owner reviews the file like any other conflict.
    git(f.work, 'config', 'rerere.enabled', 'true');
    git(f.work, 'config', 'rerere.autoupdate', 'true');
    expect(() => git(f.work, 'merge', '-q', '--no-commit', 'main')).toThrow();
    await writeFile(join(f.work, 'c.txt'), 'recorded\n');
    git(f.work, 'rerere');
    git(f.work, 'merge', '--abort');
    id = await cut({ afterMerge: crash });
    expect(git(f.work, 'diff', '--name-only', '--diff-filter=U')).toBe('');
    expect(await recoverBranchUpdate(f.engine, id)).toMatchObject({
      stage: 'conflicts',
      conflicts: [{ path: 'c.txt', kind: 'content' }],
      reason: 'merge-unconfirmed',
    });
    const staged = await readContinueReadiness(f.engine, id);
    expect(staged).toMatchObject({
      ready: true,
      conflicts: [{ path: 'c.txt', resolution: 'resolved' }],
      outsideChanges: [],
    });
    await expect(
      continueBranchUpdate(f.engine, { ...id, ...confirm(staged), reviewed: [] }),
    ).rejects.toMatchObject({ details: { reason: 'review-stale', paths: ['c.txt'] } });
    expect(git(f.work, 'rev-parse', 'HEAD')).toBe(head);
    await abortBranchUpdate(f.engine, { ...id, confirmDestructive: true });
    git(f.work, 'config', 'rerere.enabled', 'false');

    // `git merge` stopped on conflicts, before the journal said so.
    id = await cut({ afterMerge: crash });
    expect(await recoverBranchUpdate(f.engine, id)).toMatchObject({
      stage: 'conflicts',
      conflicts: [{ path: 'c.txt', kind: 'content' }],
    });

    // Continue cut after it staged: back to the owner, who reviews again; the baseline still
    // leaves the conflict set out, and no Turn was admitted meanwhile.
    await writeFile(join(f.work, 'c.txt'), 'resolved\n');
    const reviewed = await readContinueReadiness(f.engine, id);
    await expect(
      continueBranchUpdate(f.engine, { ...id, ...confirm(reviewed) }, { afterStaged: crash }),
    ).rejects.toThrow('simulated crash');
    expect(await recoverBranchUpdate(f.engine, id)).toMatchObject({
      stage: 'conflicts',
      reason: 'staging-interrupted',
    });
    const again = await readContinueReadiness(f.engine, id);
    expect(again).toMatchObject({ ready: true, outsideChanges: [] });
    expect(again.reviewFingerprint).not.toBe(reviewed.reviewFingerprint);
    await expect(
      continueBranchUpdate(f.engine, { ...id, ...confirm(reviewed) }),
    ).rejects.toMatchObject({ details: { reason: 'review-stale' } });

    // Abort cut before `git merge --abort` ran: Recover aborts again.
    await expect(
      abortBranchUpdate(
        f.engine,
        { ...id, confirmDestructive: true },
        { afterAbortInitiated: crash },
      ),
    ).rejects.toThrow('simulated crash');
    expect(await recoverBranchUpdate(f.engine, id)).toMatchObject({
      stage: 'aborted',
      outcome: 'aborted',
    });
    expect(git(f.work, 'rev-parse', 'HEAD')).toBe(head);

    // A clean merge cut before its commit: Recover commits the pinned tree.
    await put(f.work, { 'c.txt': 'main\n' });
    await put(f.root, { 'other.txt': 'y\n' });
    id = await cut({ afterCommitInitiated: crash });
    expect(await recoverBranchUpdate(f.engine, id)).toMatchObject({
      stage: 'completed',
      outcome: 'merged',
    });
    expect(git(f.work, 'log', '-1', '--format=%P')).toBe(
      git(f.work, 'rev-parse', 'HEAD^1') + ' ' + git(f.root, 'rev-parse', 'main'),
    );
  }, 150000);

  it('commits the reviewed tree, whatever a person does with the merge meanwhile', async () => {
    const f = await fixture({ 'fix.txt': 'broken\n', 'main.txt': '0\n' });
    const incoming = async (content: string): Promise<string> => {
      await put(f.root, { 'main.txt': content });

      return git(f.root, 'rev-parse', 'main');
    };

    const mergeHead = join(git(f.work, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD');

    // The person commits the merge first, with a fix of their own: it is their commit that stays.
    await incoming('1\n');
    onceAt('afterRecheck', async () => {
      await writeFile(join(f.work, 'fix.txt'), 'fixed by a person\n');
      git(f.work, 'add', 'fix.txt');
      commitStaged(f.work, 'my merge');
    });
    expect((await start(f)).result).toMatchObject({
      operation: { stage: 'completed', outcome: 'concluded-outside' },
    });
    expect(git(f.work, 'log', '-1', '--format=%s')).toBe('my merge');
    expect(git(f.work, 'show', 'HEAD:fix.txt')).toBe('fixed by a person');
    expect(git(f.work, 'status', '--porcelain')).toBe('');

    // The person stages another change: it stays staged, outside the merge commit.
    let tip = await incoming('2\n');
    onceAt('afterRecheck', async () => {
      await writeFile(join(f.work, 'fix.txt'), 'staged by a person\n');
      git(f.work, 'add', 'fix.txt');
    });
    let head = git(f.work, 'rev-parse', 'HEAD');
    expect((await start(f)).result).toMatchObject({
      operation: { stage: 'completed', outcome: 'merged' },
    });
    expect(git(f.work, 'log', '-1', '--format=%P')).toBe(`${head} ${tip}`);
    expect(git(f.work, 'show', 'HEAD:fix.txt')).toBe('fixed by a person');
    expect(git(f.work, 'diff', '--cached', '--name-only')).toBe('fix.txt');
    await expect(readFile(mergeHead)).rejects.toMatchObject({ code: 'ENOENT' });
    git(f.work, 'reset', '-q', '--hard');

    // The Engine stops after the branch moved: Recover ends the merge and makes no second commit.
    tip = await incoming('3\n');
    head = git(f.work, 'rev-parse', 'HEAD');
    onceAt('afterMergeCommit', crash);
    const operationId = randomUUID();
    await expect(start(f, {}, operationId)).rejects.toThrow('simulated crash');
    const landed = git(f.work, 'rev-parse', 'HEAD');
    expect(git(f.work, 'log', '-1', '--format=%P')).toBe(`${head} ${tip}`);
    expect(await readFile(mergeHead, 'utf8')).toContain(tip);
    expect(await recoverBranchUpdate(f.engine, { specId: f.specId, operationId })).toMatchObject({
      stage: 'completed',
      outcome: 'merged',
      sha: landed,
    });
    expect(git(f.work, 'rev-parse', 'HEAD')).toBe(landed);
    await expect(readFile(mergeHead)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(git(f.work, 'status', '--porcelain')).toBe('');

    // Git does not end while it moves the branch, and moves it after the answer.
    await incoming('4\n');
    const stuck = stuckGit(movesBranch);
    commitSeams.mutate = stuck.mutate;
    const update = { specId: f.specId, operationId: randomUUID() };
    expect((await start(f, {}, update.operationId)).result).toMatchObject({
      operation: { stage: 'recovery-required', reason: 'commit-uncertain' },
    });
    await stuck.finish();
    clearCommitSeams();
    expect(await recoverBranchUpdate(f.engine, update)).toMatchObject({
      stage: 'completed',
      outcome: 'merged',
      sha: git(f.work, 'rev-parse', 'HEAD'),
    });
    expect(git(f.work, 'rev-list', '--count', `${landed}..HEAD`, '--merges')).toBe('1');
  }, 150000);

  it('updates a partially squash-merged branch from its start point', async () => {
    // The Specification started on top of feature/a, a parent Specification's branch (its Create
    // commit is on the history); main squash-merged only part of feature/a.
    const f = await fixture({ 'base.txt': 'base\n' }, async (root) => {
      git(root, 'checkout', '-q', '-b', 'feature/a');
      git(
        root,
        '-c',
        'user.name=Nevo SpecFlow Engine',
        '-c',
        'user.email=engine@nevo.invalid',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        `Create the parent Specification\n\nNevo-Kind: specification-create\nNevo-Spec: ${randomUUID()}`,
      );
      await put(root, { 'a.txt': 'a work\n', 'a2.txt': 'a extra\n' });
    });
    const startCommit = git(f.root, 'rev-parse', 'feature/a');
    await put(f.work, { 'b.txt': 'b work\n' });
    await put(f.root, { 'a.txt': 'a squashed\n' });
    const tip = git(f.root, 'rev-parse', 'main');

    // A worktree registered before `createdFor` was recorded: the Create journal is the evidence.
    const registryFile = workspaceRegistryPath(f.engine.context);
    const registry = JSON.parse(await readFile(registryFile, 'utf8')) as {
      workspaces: { createdFor?: string }[];
    };
    for (const workspace of registry.workspaces) {
      delete workspace.createdFor;
    }

    await writeFile(registryFile, JSON.stringify(registry));
    const [created] = await listCreateJournals(f.engine.context);
    const journals = dirname(createJournalPath(f.engine.context, created!.operationId));
    await rename(journals, journals + '.aside');
    expect((await previewBranchUpdate(f.engine, f.specId)).startPoint).toEqual({
      status: 'unavailable',
      reason: 'creation-not-recorded',
    });
    await rename(journals + '.aside', journals);

    const preview = await previewBranchUpdate(f.engine, f.specId);
    expect(preview.relation?.bothSides).toMatchObject({ count: 1, paths: ['a.txt'] });
    expect(preview.startPoint).toMatchObject({
      status: 'available',
      startCommit,
      skipped: [
        // main changed a.txt since the merge base; a2.txt it never had.
        { path: 'a.txt', change: 'M', alsoChangedOnBranch: false, integrationUnchanged: false },
        { path: 'a2.txt', change: 'D', alsoChangedOnBranch: false, integrationUnchanged: true },
      ],
      specRecordsChanged: [],
    });
    const request = {
      specId: f.specId,
      operationId: randomUUID(),
      base: 'start-point' as const,
      previewFingerprint: preview.fingerprint,
    };
    await expect(updateBranch(f.engine, request)).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_CONFIRMATION_REQUIRED',
    });
    // The update's write path records it before the journal expires.
    const backfilled = JSON.parse(await readFile(registryFile, 'utf8')) as typeof registry;
    expect(backfilled.workspaces.map((workspace) => workspace.createdFor)).toContain(f.specId);

    // The bridge is held by a private ref while the update is open, and released when it settles.
    const bridgeRef = 'refs/nevo/branch-update/' + request.operationId;
    let held = '';
    const result = await updateBranch(
      f.engine,
      { ...request, confirmStartPointIntegrated: startCommit },
      {
        afterReserved: () => {
          held = git(f.root, 'rev-parse', bridgeRef);

          return Promise.resolve();
        },
      },
    );
    expect(git(f.root, 'for-each-ref', 'refs/nevo/branch-update')).toBe('');
    expect(result).toMatchObject({
      kind: 'operation',
      operation: { stage: 'completed', outcome: 'merged', bridge: { startCommit } },
    });
    const bridge = git(f.work, 'rev-parse', 'HEAD^2');
    expect(held).toBe(bridge);
    expect(git(f.work, 'log', '-1', '--format=%P', bridge)).toBe(tip + ' ' + startCommit);
    expect(git(f.work, 'log', '-1', '--format=%(trailers:only,unfold)', bridge)).toContain(
      'Nevo-Assumes-Integrated: ' + startCommit,
    );
    expect(git(f.work, 'show', 'HEAD:a.txt')).toBe('a squashed');
    expect(git(f.work, 'show', 'HEAD:b.txt')).toBe('b work');
    expect(git(f.work, 'ls-tree', '--name-only', 'HEAD')).not.toContain('a2.txt');
  }, 150000);

  it('updates in one request a checkout whose Create the update records first', async () => {
    const f = await fixture({ 'shared.txt': 'base\n' });
    await put(f.work, { 'branch.txt': 'branch\n' });
    await put(f.root, { 'main.txt': 'main 1\n' });
    // A worktree registered before `createdFor` was recorded: the update's write path records it.
    const registryFile = workspaceRegistryPath(f.engine.context);
    const registry = JSON.parse(await readFile(registryFile, 'utf8')) as {
      workspaces: { createdFor?: string }[];
    };
    for (const workspace of registry.workspaces) {
      delete workspace.createdFor;
    }

    await writeFile(registryFile, JSON.stringify(registry));

    // An unchanged checkout reads the same preview, and the update's own registry write never
    // makes the preview the owner confirmed stale.
    const first = await previewBranchUpdate(f.engine, f.specId);
    expect((await previewBranchUpdate(f.engine, f.specId)).fingerprint).toBe(first.fingerprint);
    const { result } = await start(f);
    expect(result).toMatchObject({ kind: 'operation', operation: { stage: 'completed' } });
    const recorded = JSON.parse(await readFile(registryFile, 'utf8')) as typeof registry;
    expect(recorded.workspaces.map((workspace) => workspace.createdFor)).toContain(f.specId);
  }, 150000);
});

/**
 * The update across processes, on the same Project Home and state root: the Engine's own locks and
 * journal decide, not the in-process guard. Another process runs `fixtures/branch-update-race-worker`.
 */
describe('branch update against another process', () => {
  interface Other {
    readonly outcome: 'done' | 'refused';
    readonly stage?: string;
    readonly code?: string;
    readonly message?: string;
  }

  /** Starts the other process; it acts once `go` exists (at once without one). */
  async function other(
    f: Fixture,
    mode: 'admit' | 'abort',
    operationId: string,
    workspaceId: string,
    go?: string,
  ) {
    const dir = await mkdtemp(join(tmpdir(), 'branch-update-race-'));
    cleanup.push(dir);
    const marker = join(dir, 'outcome.json');
    const worker = spawnVitestWorker(
      'test/fixtures/branch-update-race-worker.test.ts',
      {
        NEVO_BRANCH_UPDATE_WORKER: '1',
        NEVO_BRANCH_UPDATE_ROOT: f.root,
        NEVO_BRANCH_UPDATE_MARKER: marker,
        NEVO_BRANCH_UPDATE_INPUT: JSON.stringify({
          mode,
          specId: f.specId,
          operationId,
          workspaceId,
          ...(go !== undefined ? { go } : {}),
        }),
      },
      120000,
    );
    const ready = () => awaitProcessMarker(marker + '.ready', worker);
    const outcome = async (): Promise<Other> => {
      try {
        await awaitProcessMarker(marker, worker);

        return JSON.parse(await readFile(marker, 'utf8')) as Other;
      } finally {
        await worker.done.catch(() => undefined);
        await reapVitestWorker(worker);
      }
    };

    return { ready, outcome };
  }

  async function conflicted() {
    const f = await fixture({ 'c.txt': 'line\n' });
    await put(f.work, { 'c.txt': 'branch\n' });
    await put(f.root, { 'c.txt': 'main\n' });
    const head = git(f.work, 'rev-parse', 'HEAD');
    const tip = git(f.root, 'rev-parse', 'main');
    const { operationId, preview } = await start(f);
    const id = { specId: f.specId, operationId };
    await writeFile(join(f.work, 'c.txt'), 'resolved\n');
    const readiness = await readContinueReadiness(f.engine, id);

    return { f, head, tip, id, workspaceId: preview.workspaceId, readiness };
  }

  it('commits only what was reviewed when a file changes while Continue runs', async () => {
    const { f, head, tip, id, readiness } = await conflicted();
    const write = (content: string) => () => writeFile(join(f.work, 'c.txt'), content);

    // Another Git holds the index just after the staging: back to the owner, not stuck in between.
    const lock = join(git(f.work, 'rev-parse', '--absolute-git-dir'), 'index.lock');
    await expect(
      continueBranchUpdate(
        f.engine,
        { ...id, ...confirm(readiness) },
        { afterStaged: () => writeFile(lock, '') },
      ),
    ).rejects.toMatchObject({ code: 'GIT_OPERATION_FAILED' });
    await rm(lock);
    const status = await readBranchUpdateStatus(f.engine, f.specId);
    expect(status).toMatchObject({ operation: { stage: 'conflicts', reason: 'staging-refused' } });

    // Before the last check: nothing is committed, and it is to be reviewed again.
    const unlocked = await readContinueReadiness(f.engine, id);
    await expect(
      continueBranchUpdate(
        f.engine,
        { ...id, ...confirm(unlocked) },
        { afterStaged: write('written while staged\n') },
      ),
    ).rejects.toMatchObject({ details: { reason: 'review-stale' } });
    expect(git(f.work, 'rev-parse', 'HEAD')).toBe(head);

    // After it: the merge commit has the content that was reviewed, the change stays uncommitted.
    const again = await readContinueReadiness(f.engine, id);
    const view = await continueBranchUpdate(
      f.engine,
      { ...id, ...confirm(again) },
      { afterCommitInitiated: write('written after the check\n') },
    );
    expect(view).toMatchObject({ stage: 'completed', outcome: 'merged' });
    expect(git(f.work, 'log', '-1', '--format=%P')).toBe(`${head} ${tip}`);
    expect(git(f.work, 'show', 'HEAD:c.txt')).toBe('written while staged');
    expect(await readFile(join(f.work, 'c.txt'), 'utf8')).toBe('written after the check\n');
    expect(git(f.work, 'diff', '--name-only')).toBe('c.txt');
    expect(git(f.work, 'diff', '--cached', '--name-only')).toBe('');
  }, 240000);

  it('commits only the content that was shown, whatever the fingerprint says', async () => {
    const f = await fixture({ 'c.txt': 'line\n', 'bin.dat': Buffer.from([0, 1]) });
    await put(f.work, { 'c.txt': 'branch\n', 'bin.dat': Buffer.from([0, 2]) });
    await put(f.root, { 'c.txt': 'main\n', 'bin.dat': Buffer.from([0, 3]) });
    const head = git(f.work, 'rev-parse', 'HEAD');
    const { operationId } = await start(f);
    const id = { specId: f.specId, operationId };
    const choice = { include: ['extra.txt'], acceptedAsIs: ['bin.dat'] };
    const write = (path: string, content: string) => writeFile(join(f.work, path), content);
    await write('c.txt', 'shown\n');
    await write('extra.txt', 'shown too\n');
    const shown = reviewedAsItIs(await readContinueReadiness(f.engine, { ...id, ...choice }));
    expect(shown.map(({ path }) => path)).toEqual(['bin.dat', 'c.txt', 'extra.txt']);
    /** The page sends the fingerprint of now with what it showed before. */
    const refusal = async (
      reviewed = shown,
      options: Partial<Parameters<typeof continueBranchUpdate>[1]> = choice,
    ) => {
      const now = await readContinueReadiness(f.engine, { ...id, ...options });
      expect(now.ready).toBe(true);
      const { reviewFingerprint } = now;
      const request = { ...id, ...options, reviewFingerprint, reviewed };
      const error: unknown = await continueBranchUpdate(f.engine, request).catch((e: unknown) => e);
      expect(error).toMatchObject({ details: { reason: 'review-stale' } });

      return (error as { details: { paths?: readonly string[] } }).details.paths;
    };

    await write('c.txt', 'never shown\n');
    expect(await refusal()).toEqual(['c.txt']);
    await rm(join(f.work, 'c.txt'));
    expect(await refusal()).toEqual(['c.txt']);
    await write('c.txt', 'shown\n');
    await write('extra.txt', 'never shown\n');
    expect(await refusal()).toEqual(['extra.txt']);
    await write('extra.txt', 'shown too\n');
    await writeFile(join(f.work, 'bin.dat'), Buffer.from([0, 4]));
    expect(await refusal()).toEqual(['bin.dat']);
    await writeFile(join(f.work, 'bin.dat'), Buffer.from([0, 2]));
    await write('late.txt', 'never shown\n');
    const withLate = { ...choice, include: ['extra.txt', 'late.txt'] };
    expect(await refusal(shown, withLate)).toEqual(['late.txt']);
    await rm(join(f.work, 'late.txt'));

    // Nothing is left out, named twice, or called not shown when it could have been.
    const [first, ...others] = shown;
    expect(await refusal(others)).toEqual([first!.path]);
    expect(await refusal([...shown, first!])).toEqual([first!.path]);
    expect(await refusal([...shown, { path: 'gone.txt', shown: 'absent' }])).toEqual(['gone.txt']);
    const unseen = [{ ...first!, shown: 'not-shown' }, ...others];
    expect(await refusal(unseen)).toEqual([first!.path]);
    // A content that the caller cannot be shown is never confirmed by its digest.
    const cannotShow = (path: string) => path === first!.path;
    expect(await refusal(shown, { ...choice, cannotShow })).toEqual([first!.path]);
    expect(git(f.work, 'rev-parse', 'HEAD')).toBe(head);

    const { reviewFingerprint } = await readContinueReadiness(f.engine, { ...id, ...choice });
    const done = await continueBranchUpdate(f.engine, {
      ...{ ...id, ...choice, reviewFingerprint, reviewed: unseen, cannotShow },
    });
    expect(done).toMatchObject({ stage: 'completed', outcome: 'merged' });
    const committed = shown.map(({ path }) =>
      execFileSync('git', ['show', `HEAD:${path}`], { cwd: f.work }),
    );
    expect(committed.map((bytes) => createHash('sha256').update(bytes).digest('hex'))).toEqual(
      shown.map((file) => file.shown),
    );
  }, 240000);

  it('takes a file as unchanged only while it is what the last commit has', async () => {
    const f = await fixture({ 'c.txt': 'line\n', 'd.txt': 'line\n' });
    await put(f.work, { 'c.txt': 'branch\n', 'd.txt': 'branch\n' });
    await put(f.root, { 'c.txt': 'main\n', 'd.txt': 'main\n' });
    const { operationId } = await start(f);
    const id = { specId: f.specId, operationId };
    git(f.work, 'checkout', '--ours', 'c.txt');
    await writeFile(join(f.work, 'd.txt'), 'both\n');
    git(f.work, 'add', 'c.txt', 'd.txt');
    // The list the owner sees has no c.txt: only the readiness names it.
    const listed = await readWorktreeChanges(f.engine, f.specId, () =>
      Promise.resolve(() => false),
    );
    expect(listed.files.map(({ path }) => path)).toEqual(['d.txt']);
    const conclude = async (shown: Readonly<Record<string, string>>) => {
      const { reviewFingerprint } = await readContinueReadiness(f.engine, id);
      const reviewed = Object.entries(shown).map(([path, value]) => ({ path, shown: value }));

      return continueBranchUpdate(f.engine, { ...id, reviewFingerprint, reviewed });
    };

    const both = listed.files[0]!.content!;
    const stale = (path: string) => ({ details: { reason: 'review-stale', paths: [path] } });

    await expect(conclude({ 'c.txt': 'unchanged', 'd.txt': 'unchanged' })).rejects.toMatchObject(
      stale('d.txt'),
    );
    await writeFile(join(f.work, 'c.txt'), 'edited after the list\n');
    await expect(conclude({ 'c.txt': 'unchanged', 'd.txt': both })).rejects.toMatchObject(
      stale('c.txt'),
    );
    git(f.work, 'checkout', 'HEAD', '--', 'c.txt');
    // Git takes a text of the same length and time for the one of the last commit, so no list names it.
    const longAgo = () => utimes(join(f.work, 'c.txt'), 1_700_000_000, 1_700_000_000);
    git(f.work, 'config', 'core.trustctime', 'false');
    await longAgo();
    git(f.work, 'update-index', '--refresh');
    await writeFile(join(f.work, 'c.txt'), 'BRANCH\n');
    await longAgo();
    await expect(conclude({ 'c.txt': 'unchanged', 'd.txt': both })).rejects.toMatchObject(
      stale('c.txt'),
    );
    await writeFile(join(f.work, 'c.txt'), 'branch\n');
    expect(await conclude({ 'c.txt': 'unchanged', 'd.txt': both })).toMatchObject({
      stage: 'completed',
      outcome: 'merged',
    });
    expect(git(f.work, 'show', 'HEAD:c.txt')).toBe('branch');
  }, 240000);

  /** What a change of the executable bit is: of the file, or of the index where files have none. */
  const setExecutable = async (work: string, path: string, on: boolean) => {
    if (process.platform === 'win32') {
      git(work, 'update-index', `--chmod=${on ? '+' : '-'}x`, path);
    } else {
      await chmod(join(work, path), on ? 0o755 : 0o644);
    }
  };

  const blocked = (paths?: readonly string[]) => ({
    details: { reason: 'review-stale', ...(paths ? { paths } : {}) },
  });

  it('commits only the mode and the submodule commit that were confirmed', async () => {
    const f = await fixture({ 'c.txt': 'line\n' }, async (root) => {
      await mkdir(join(root, 'sub'));
      git(root, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},sub`);
      commitStaged(root, 'a submodule');
    });
    const at = async (path: string, version: string) => {
      const folder = join(f.work, path);
      await writeFile(join(folder, 'file.txt'), version);
      git(folder, 'add', '--', 'file.txt');
      git(folder, 'commit', '-q', '-m', version);

      return git(folder, 'rev-parse', 'HEAD');
    };

    await mkdir(join(f.work, 'lib'));
    for (const path of ['sub', 'lib']) {
      git(join(f.work, path), 'init', '-q');
      git(join(f.work, path), 'config', 'user.name', 'Owner');
      git(join(f.work, path), 'config', 'user.email', 'owner@example.invalid');
      await at(path, 'one');
    }

    await writeFile(join(f.work, 'c.txt'), 'branch\n');
    git(f.work, '-c', 'advice.addEmbeddedRepo=false', 'add', '--', 'c.txt', 'sub', 'lib');
    commitStaged(f.work, 'the branch');
    git(f.root, 'update-index', '--cacheinfo', `160000,${'2'.repeat(40)},sub`);
    await put(f.root, { 'c.txt': 'main\n' });
    const { operationId } = await start(f);

    await writeFile(join(f.work, 'c.txt'), 'resolved\n');
    await writeFile(join(f.work, 'extra.txt'), 'extra\n');
    const sub = await at('sub', 'resolved');
    const lib = await at('lib', 'included');
    git(f.work, 'add', '--', 'sub', 'extra.txt');
    const id = { specId: f.specId, operationId, include: ['extra.txt', 'lib'] };
    const readiness = await readContinueReadiness(f.engine, id);
    expect(readiness).toMatchObject({
      ready: true,
      conflicts: [{ path: 'c.txt' }, { path: 'sub', present: true }],
    });
    const review = { ...id, ...confirm(readiness) };
    const head = git(f.work, 'rev-parse', 'HEAD');

    await setExecutable(f.work, 'extra.txt', true);
    await expect(continueBranchUpdate(f.engine, review)).rejects.toMatchObject(blocked());
    await setExecutable(f.work, 'extra.txt', false);
    for (const [path, reviewed] of [
      ['sub', sub],
      ['lib', lib],
    ] as const) {
      await at(path, 'moved after the review');
      await expect(continueBranchUpdate(f.engine, review)).rejects.toMatchObject(blocked());
      git(join(f.work, path), 'checkout', '-q', reviewed);
    }

    // Between the staging and the commit.
    const late = (afterStaged: () => Promise<void>, path: string) =>
      readContinueReadiness(f.engine, id).then((now) =>
        expect(
          continueBranchUpdate(f.engine, { ...id, ...confirm(now) }, { afterStaged }),
        ).rejects.toMatchObject(blocked([path])),
      );
    await late(async () => {
      git(f.work, 'update-index', '--chmod=+x', 'extra.txt');
      await Promise.resolve();
    }, 'extra.txt');
    git(f.work, 'update-index', '--chmod=-x', 'extra.txt');
    await late(async () => {
      await at('sub', 'moved while it was staged');
    }, 'sub');
    git(join(f.work, 'sub'), 'checkout', '-q', sub);
    expect(git(f.work, 'rev-parse', 'HEAD')).toBe(head);

    const last = await readContinueReadiness(f.engine, id);
    expect(await continueBranchUpdate(f.engine, { ...id, ...confirm(last) })).toMatchObject({
      stage: 'completed',
      outcome: 'merged',
    });
    expect(git(f.work, 'ls-tree', 'HEAD', 'sub', 'lib', 'extra.txt').split('\n')).toEqual([
      expect.stringMatching(/^100644 blob \w+\textra\.txt$/u),
      `160000 commit ${lib}\tlib`,
      `160000 commit ${sub}\tsub`,
    ]);
  }, 240000);

  it('commits what Git makes of the shown content, whatever the configuration makes of it', async () => {
    const crlf = ['crlf.txt', 'filtered.txt'];
    const names = [...crlf, 'flagged.txt', 'folder.txt', 'lf.txt', 'secret.txt', 'timed.txt'];
    const all = (text: string) =>
      Object.fromEntries(
        names.map((name) => [name, `${text}${crlf.includes(name) ? '\r' : ''}\n`]),
      );
    const f = await fixture({
      ...all('line'),
      '.gitattributes': 'filtered.txt filter=upper\nsecret.txt filter=strip\n',
    });
    await put(f.work, all('branch'));
    await put(f.root, all('main'));
    const { operationId } = await start(f);
    const id = { specId: f.specId, operationId, include: ['folder.txt/in.txt'] };
    git(f.work, 'config', 'core.autocrlf', 'true');
    git(f.work, 'config', 'filter.upper.clean', 'tr a-z A-Z');
    git(f.work, 'config', 'filter.strip.clean', 'sed s/SECRET=.*/SECRET=/');
    // Git keeps the line ends of the first two, whose committed text has them, and turns the last one's.
    for (const name of [...crlf, 'lf.txt']) {
      await writeFile(join(f.work, name), 'resolved\r\n');
    }

    await writeFile(join(f.work, 'flagged.txt'), 'staged\n');
    await writeFile(join(f.work, 'secret.txt'), 'SECRET=4711\n');
    // Long ago: Git looks at a file again that was written when it was staged.
    const longAgo = (path: string) => utimes(join(f.work, path), 1_700_000_000, 1_700_000_000);
    await longAgo('secret.txt');
    await writeFile(join(f.work, 'timed.txt'), 'EVIL\n');
    await longAgo('timed.txt');
    git(f.work, 'add', '--', 'flagged.txt', 'secret.txt', 'timed.txt');
    // Another text of the same length and time, which git add takes for the staged one (the default on
    // Windows). The owner is shown this one.
    git(f.work, 'config', 'core.trustctime', 'false');
    await writeFile(join(f.work, 'timed.txt'), 'GOOD\n');
    await longAgo('timed.txt');
    // Git was told to overlook changes of it.
    git(f.work, 'update-index', '--assume-unchanged', 'flagged.txt');
    await writeFile(join(f.work, 'flagged.txt'), 'shown\n');
    // A folder in the place of a file: the file is deleted, and what is in it is included.
    await rm(join(f.work, 'folder.txt'));
    await mkdir(join(f.work, 'folder.txt'));
    await writeFile(join(f.work, 'folder.txt', 'in.txt'), 'inside\n');

    const objects = git(f.work, 'count-objects');
    const readiness = await readContinueReadiness(f.engine, id);
    expect(git(f.work, 'count-objects')).toBe(objects);
    expect(readiness).toMatchObject({ ready: true, outsideChanges: [] });
    const review = { ...id, ...confirm(readiness) };
    const refuses = (request: typeof review, details: object) =>
      expect(continueBranchUpdate(f.engine, request)).rejects.toMatchObject({ details });
    const outdated = { reason: 'review-stale' };

    git(f.work, 'config', 'core.autocrlf', 'false');
    await refuses(review, outdated);
    git(f.work, 'config', 'core.autocrlf', 'true');

    // Staged without its filter: git add would leave the entry as it is.
    const cat = ['-c', 'filter.strip.clean=cat', '-c', 'filter.upper.clean=cat'];
    git(f.work, ...cat, 'add', '--renormalize', '--', 'secret.txt');
    expect(git(f.work, 'show', ':secret.txt')).toBe('SECRET=4711');
    await refuses(review, outdated);

    // Without an answer of Git nothing can be confirmed, and nothing is staged.
    git(f.work, 'config', 'filter.upper.required', 'true');
    git(f.work, 'config', 'filter.upper.clean', 'false');
    const unanswered = await readContinueReadiness(f.engine, id);
    expect(unanswered.ready).toBe(false);
    await refuses({ ...id, ...confirm(unanswered) }, { reason: 'staging-failed' });
    expect(git(f.work, 'ls-files', '--unmerged', '--', 'lf.txt')).not.toBe('');
    git(f.work, 'config', 'filter.upper.clean', 'tr a-z A-Z');

    // The file is staged anew as the review says, whatever is in the index by now.
    const last = await readContinueReadiness(f.engine, id);
    expect(await continueBranchUpdate(f.engine, { ...id, ...confirm(last) })).toMatchObject({
      stage: 'completed',
      outcome: 'merged',
    });
    const committed = (path: string) =>
      execFileSync('git', ['show', `HEAD:${path}`], { cwd: f.work }).toString();
    expect(
      Object.fromEntries(
        [...names, 'folder.txt/in.txt'].map((path) => [
          path,
          path === 'folder.txt' ? '' : committed(path),
        ]),
      ),
    ).toEqual({
      'crlf.txt': 'resolved\r\n',
      'filtered.txt': 'RESOLVED\r\n',
      'flagged.txt': 'shown\n',
      'folder.txt': '',
      'folder.txt/in.txt': 'inside\n',
      'lf.txt': 'resolved\n',
      'secret.txt': 'SECRET=\n',
      'timed.txt': 'GOOD\n',
    });
  }, 240000);

  it('deletes a file taken out of the index alone, which the list of the files says too', async () => {
    const f = await fixture({ 'both.txt': 'line\n', 'theirs.txt': 'line\n' });
    await put(f.work, { 'both.txt': 'branch\n', 'theirs.txt': null });
    await put(f.root, { 'both.txt': 'main\n', 'theirs.txt': 'main\n', 'added.txt': 'main\n' });
    const { operationId } = await start(f);
    const id = { specId: f.specId, operationId, include: ['added.txt'] };
    git(f.work, 'rm', '-q', '--cached', '--', 'added.txt', 'both.txt', 'theirs.txt');

    // The answers that `takenOut.test-support.ts` of the merge review in specflow-ui has: keep both in step.
    const listed = await readWorktreeChanges(f.engine, f.specId, () =>
      Promise.resolve(() => false),
    );
    expect(
      listed.files.map(({ path, status, content, untracked, unmerged }) => ({
        path,
        status,
        hasContent: content !== undefined,
        untracked,
        unmerged,
      })),
    ).toEqual([
      { path: 'added.txt', status: 'A', hasContent: true, untracked: true, unmerged: undefined },
      {
        path: 'both.txt',
        status: 'D',
        hasContent: false,
        untracked: undefined,
        unmerged: undefined,
      },
      { path: 'theirs.txt', status: 'A', hasContent: true, untracked: true, unmerged: undefined },
    ]);
    const readiness = await readContinueReadiness(f.engine, id);
    expect(readiness.included).toEqual([{ path: 'added.txt', change: 'staged', present: false }]);
    const conflict = { resolution: 'resolved', markers: false, unmerged: false, present: false };
    expect(readiness.conflicts).toEqual([
      { path: 'both.txt', kind: 'content', ...conflict, edited: true },
      { path: 'theirs.txt', kind: 'delete-modify', ...conflict, edited: true },
    ]);
    // Its patch is the deletion.
    const patches = await readWorktreePatches(
      f.engine,
      f.specId,
      { readKey: listed.readKey, files: [{ path: 'both.txt' }] },
      () => Promise.resolve(() => false),
    );
    expect(patches.files).toMatchObject([{ path: 'both.txt', state: 'patch' }]);

    expect(
      await continueBranchUpdate(f.engine, {
        ...id,
        reviewFingerprint: readiness.reviewFingerprint,
        reviewed: ['both.txt', 'theirs.txt', 'added.txt'].map((path) => ({
          path,
          shown: 'absent',
        })),
      }),
    ).toMatchObject({ stage: 'completed', outcome: 'merged' });
    expect(
      git(f.work, 'ls-tree', '--name-only', 'HEAD', 'added.txt', 'both.txt', 'theirs.txt'),
    ).toBe('');
    expect(await readFile(join(f.work, 'both.txt'), 'utf8')).toContain('<<<<<<<');
  }, 240000);

  it('refuses the resolver Turn another process admits while Continue stages', async () => {
    const { f, head, tip, id, workspaceId } = await conflicted();
    await recordBranchUpdateResolver(f.engine, { ...id, sessionId: 'session-1' });
    const readiness = await readContinueReadiness(f.engine, id);

    let admission: Other | undefined;
    const view = await continueBranchUpdate(
      f.engine,
      { ...id, ...confirm(readiness) },
      {
        afterStaged: async () => {
          admission = await (await other(f, 'admit', id.operationId, workspaceId)).outcome();
        },
      },
    );

    expect(admission).toMatchObject({ outcome: 'refused', code: 'RESOURCE_CONFLICT' });
    expect(view).toMatchObject({ stage: 'completed', outcome: 'merged' });
    expect(view.resolvers[0]?.turnId).toBeUndefined();
    expect(git(f.work, 'log', '-1', '--format=%P')).toBe(head + ' ' + tip);
    expect(git(f.work, 'status', '--porcelain')).toBe('');
  }, 240000);

  it('lets exactly one of Continue and an Abort in another process win', async () => {
    const { f, head, tip, id, workspaceId, readiness } = await conflicted();
    const go = join(await mkdtemp(join(tmpdir(), 'branch-update-go-')), 'go');
    cleanup.push(dirname(go));
    const abort = await other(f, 'abort', id.operationId, workspaceId, go);
    await abort.ready();

    await writeFile(go, '');
    const continued = await continueBranchUpdate(f.engine, { ...id, ...confirm(readiness) }).then(
      (view) => ({ won: true as const, stage: view.stage }),
      (error: unknown) => ({ won: false as const, error }),
    );
    const aborted = await abort.outcome();

    expect([continued.won, aborted.outcome === 'done']).toContain(true);
    expect(continued.won).not.toBe(aborted.outcome === 'done');
    const merged = git(f.work, 'log', '-1', '--format=%P');
    const mergeHead = join(git(f.work, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD');
    const mergeState = await readFile(mergeHead).then(
      () => true,
      () => false,
    );
    if (continued.won) {
      expect(continued.stage).toBe('completed');
      expect(merged).toBe(head + ' ' + tip);
    } else {
      expect(aborted).toMatchObject({ outcome: 'done', stage: 'aborted' });
      expect(git(f.work, 'rev-parse', 'HEAD')).toBe(head);
    }

    expect(mergeState).toBe(false);
    expect(git(f.work, 'status', '--porcelain')).toBe('');
    expect(await readBranchUpdateStatus(f.engine, f.specId)).not.toMatchObject({
      kind: 'operation',
      operation: {
        stage: expect.stringMatching(
          /^(?:conflicts|staging|commit-initiated|abort-initiated|recovery-required)$/u,
        ) as unknown,
      },
    });
  }, 240000);
});
