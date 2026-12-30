import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  archiveSpecificationWithCommit,
  bootstrapProjectHome,
  createSpecificationForTesting,
  inspectArchiveRecovery,
  inspectArchivePhysicalRecovery,
  inspectCloseOperation,
  prepareCloseGitIntegration,
  closeSpecification,
  closeWorktree,
  publishCloseGitFastForward,
  requireVerifiedCloseIntegration,
  readWorkspaceSpecification,
  reserveCloseOperation,
  openSpecFlowEngine,
  openWorkflow,
  startSpecificationExecution,
} from '../../src/testing';
import {
  abortBranchUpdate,
  continueBranchUpdate,
  previewBranchUpdate,
  readBranchCommits,
  readContinueReadiness,
  reviewedAsItIs,
  updateBranch,
} from '../../src/specs/branch-update';
import { pendingCloseOperation, resumeCloseOperation } from '../../src/specs/operations/api';
import { predictMergeConflicts } from '../../src/specs/lifecycle/admission/merge-prediction';
import { GitCapabilityError } from '../../src/git/errors';
import { createGitTestProject, git, commitStaged } from '../support/git-project';

/** What every mutating Git process of the Engine printed as warnings or errors. */
const mutationOutput: string[] = [];
/** Runs before a mutating Git process, with its arguments. */
let beforeMutation: ((args: readonly string[]) => Promise<void>) | undefined;
vi.mock('../../src/git/mutation', async (original) => {
  const actual = await original<typeof import('../../src/git/mutation')>();

  return {
    ...actual,
    executeGitMutation: async (...args: Parameters<typeof actual.executeGitMutation>) => {
      await beforeMutation?.(args[1]);
      const result = await actual.executeGitMutation(...args);
      mutationOutput.push(result.stderr);

      return result;
    },
  };
});

// As with a Git older than 2.38: a conflict is then found by the merge itself.
vi.mock('../../src/specs/lifecycle/admission/merge-prediction', () => ({
  predictMergeConflicts: vi.fn(() => Promise.resolve([])),
}));

const roots: string[] = [];
afterEach(async () => {
  beforeMutation = undefined;
  for (const root of roots.splice(0).reverse()) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
});

async function put(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

/** Every file below `folder` with its content, trimmed as `git()` trims its output. */
async function filesBelow(folder: string): Promise<Record<string, string>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

  return Object.fromEntries(
    await Promise.all(
      files.map(async (path) => [
        relative(folder, path).replaceAll('\\', '/'),
        (await readFile(path, 'utf8')).trim(),
      ]),
    ),
  ) as Record<string, string>;
}

async function fixture(includeUnicodeFile = false) {
  const root = await createGitTestProject(
    'archive-in-primary-Ż ',
    'runtime: {}\ngit:\n  enabled: true\n',
  );
  roots.push(root);
  const branch = git(root, 'symbolic-ref', '--short', 'HEAD');
  await writeFile(
    join(root, '.nevo/config.yaml'),
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: ' + branch + '\n',
  );
  git(root, 'add', '.nevo/config.yaml');
  commitStaged(root, 'target branch');
  const engine = await bootstrapProjectHome(root);
  const registry = await engine.readRegistry();
  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Archive scoped changes',
    created: '2026-10-18',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'existing', workspaceId: registry.primaryWorkspaceId },
  });
  git(root, 'add', '--', spec.relativeManifestPath, 'specs/active/' + spec.slug + '/overview.md');
  commitStaged(root, 'create spec');
  if (includeUnicodeFile) {
    const filename = 'Notes [draft] Żółć.txt';
    const active = 'specs/active/' + spec.slug + '/' + filename;
    await writeFile(join(root, active), 'portable archive data\\n');
    git(root, 'add', '--', ':(literal)' + active);
    commitStaged(root, 'add literal Unicode archive file');
  }

  const operationId = randomUUID();
  await reserveCloseOperation(engine, {
    kind: 'specification-close',
    operationId,
    specId: spec.specId,
  });

  return { root, engine, spec, operationId };
}

/** A committed Specification in its own managed worktree. */
async function linkedFixture() {
  const root = await createGitTestProject(
    'archive-conflict-Ż ',
    'runtime: {}\ngit:\n  enabled: true\n',
  );
  roots.push(root);
  const branch = git(root, 'symbolic-ref', '--short', 'HEAD');
  await writeFile(
    join(root, '.nevo/config.yaml'),
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: ' + branch + '\n',
  );
  git(root, 'add', '.nevo/config.yaml');
  commitStaged(root, 'configure');
  const engine = await bootstrapProjectHome(root);
  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Archived conflict source',
    created: '2026-10-18',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  roots.push(dirname(spec.workspaceRoot));
  git(
    spec.workspaceRoot,
    'add',
    '--',
    spec.relativeManifestPath,
    'specs/active/' + spec.slug + '/overview.md',
  );
  commitStaged(spec.workspaceRoot, 'canonical source');

  return { root, engine, spec };
}

describe('E2.T14 physical archive and exact scoped Git commit', () => {
  it('refuses a nonempty Engine hooksPath before archive mutation or hook execution', async () => {
    const { root, engine, spec, operationId } = await fixture();
    const hooks = join(engine.context.project.stateRoot, 'engine/integration-hooks-disabled');
    await mkdir(hooks, { recursive: true });
    const markerFile = join(root, 'hook-ran.txt');
    const hook = join(hooks, 'pre-commit');
    await writeFile(hook, '#!/bin/sh\nprintf violated > hook-ran.txt\nexit 29\n');
    await chmod(hook, 0o755);
    const pinnedHead = git(root, 'rev-parse', 'HEAD');
    await expect(archiveSpecificationWithCommit(engine, operationId)).rejects.toMatchObject({
      code: 'CLOSE_RECOVERY_REQUIRED',
    });
    expect((await inspectCloseOperation(engine, operationId))?.stage).toBe('reserved');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(pinnedHead);
    expect(
      await readFile(join(root, 'specs/active', spec.slug, 'specification.yaml'), 'utf8'),
    ).toContain(spec.specId);
    await expect(readFile(markerFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  }, 120000);

  it('inspects the physical archive after a crash before move and after rename', async () => {
    const { root, engine, spec, operationId } = await fixture();
    await expect(
      archiveSpecificationWithCommit(engine, operationId, () =>
        Promise.reject(new Error('simulated stop after durable archive intent')),
      ),
    ).rejects.toThrow('simulated stop');
    expect((await inspectCloseOperation(engine, operationId))?.stage).toBe('archive-initiated');
    expect(await inspectArchivePhysicalRecovery(engine, operationId)).toBe('source-unmoved');

    const oldPath = join(root, 'specs/active', spec.slug);
    const newPath = join(root, 'specs/archive', spec.slug);
    await mkdir(join(root, 'specs/archive'), { recursive: true });
    await rename(oldPath, newPath);
    expect(await inspectArchivePhysicalRecovery(engine, operationId)).toBe(
      'moved-original-manifest',
    );

    // A manifest without a legacy `status` key is archived unchanged: nothing is left to rewrite.
    const manifestPath = join(newPath, 'specification.yaml');
    expect(await readFile(manifestPath, 'utf8')).not.toMatch(/^status:/m);
    expect(await inspectArchiveRecovery(engine, operationId)).toBe('move-incomplete');
    await expect(archiveSpecificationWithCommit(engine, operationId)).rejects.toMatchObject({
      code: 'CLOSE_PREFLIGHT',
    });
    expect((await inspectCloseOperation(engine, operationId))?.stage).toBe('archive-initiated');
  }, 120000);

  it('settles a conflict found after the archive commit and releases the target', async () => {
    const { root, engine, spec } = await linkedFixture();
    await writeFile(join(spec.workspaceRoot, 'conflicting.txt'), 'linked version\n');
    git(spec.workspaceRoot, 'add', 'conflicting.txt');
    commitStaged(spec.workspaceRoot, 'linked edit');
    await writeFile(join(root, 'conflicting.txt'), 'primary version\n');
    git(root, 'add', 'conflicting.txt');
    commitStaged(root, 'primary edit');
    const primaryHead = git(root, 'rev-parse', 'HEAD');
    const operationId = randomUUID();
    const closed = await closeSpecification(engine, { operationId, specId: spec.specId });
    expect(closed).toMatchObject({
      status: 'requires-resolution',
      conflictPaths: ['conflicting.txt'],
      refusal: { repository: [{ kind: 'merge-conflict', paths: ['conflicting.txt'], count: 1 }] },
      journal: { outcome: 'archived-linked-awaiting-integration' },
    });
    expect(git(root, 'worktree', 'list', '--porcelain').match(/worktree /gu)).toHaveLength(2);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(primaryHead);
    expect(git(root, 'status', '--porcelain')).toBe('');
    const registry = await engine.readRegistry();
    expect(registry.specBindings.find((x) => x.specId === spec.specId)?.workspaceId).not.toBe(
      registry.primaryWorkspaceId,
    );
    expect((await readWorkspaceSpecification(spec.workspaceRoot, spec.specId)).location).toBe(
      'archive',
    );

    // The Worktree Close that merges the archive later is admitted.
    const next = await reserveCloseOperation(engine, {
      kind: 'worktree-close',
      operationId: randomUUID(),
      specId: spec.specId,
    });
    expect(next.journal.stage).toBe('reserved');
  }, 120000);

  it('updates the branch of an archive that is not merged, then a Worktree Close merges it', async () => {
    const { root, engine, spec } = await linkedFixture();
    git(root, 'config', 'user.name', 'SpecFlow Test');
    git(root, 'config', 'user.email', 'specflow@example.invalid');
    const { specId, workspaceRoot: worktree } = spec;
    git(root, 'merge', '-q', '--ff-only', git(worktree, 'rev-parse', 'HEAD'));
    await writeFile(join(worktree, 'conflicting.txt'), 'linked version\n');
    git(worktree, 'add', 'conflicting.txt');
    commitStaged(worktree, 'linked edit');
    // Git takes the emptied `specs/active` for a renamed folder and would move this file.
    await writeFile(join(root, 'specs/active/README.md'), 'about the folder\n');
    await writeFile(join(root, 'conflicting.txt'), 'primary version\n');
    git(root, 'add', 'conflicting.txt', 'specs/active/README.md');
    commitStaged(root, 'primary edit');
    const closeId = randomUUID();
    const { predictMergeConflicts: predict } = await vi.importActual<
      typeof import('../../src/specs/lifecycle/admission/merge-prediction')
    >('../../src/specs/lifecycle/admission/merge-prediction');
    vi.mocked(predictMergeConflicts).mockImplementation(predict);
    await expect(
      closeSpecification(engine, { operationId: closeId, specId }),
    ).rejects.toMatchObject({ repository: [{ kind: 'merge-conflict' }] });
    vi.mocked(predictMergeConflicts).mockReset();
    expect((await readWorkspaceSpecification(worktree, specId)).location).toBe('active');

    await closeSpecification(engine, { operationId: closeId, specId });

    const pending = { operationId: closeId, reason: 'archived-not-merged' };
    const reload = () => openSpecFlowEngine({ cwd: root });
    const mergeArchive = async () =>
      closeWorktree(await reload(), { operationId: randomUUID(), specId });
    const update = async () => {
      const on = await reload();
      const preview = await previewBranchUpdate(on, specId);
      expect(preview.blockers).toEqual([]);
      const operationId = randomUUID();
      const result = await updateBranch(on, {
        specId,
        operationId,
        base: 'git',
        previewFingerprint: preview.fingerprint,
      });
      expect(result).toMatchObject({
        operation: { stage: 'conflicts', conflicts: [{ path: 'conflicting.txt' }] },
      });

      return { specId, operationId };
    };

    const assertCannotStart = async () => {
      await expect(
        startSpecificationExecution(await openWorkflow(await reload()), {
          specId,
          archetype: 'feature',
          actor: { class: 'human', details: { actorId: 'local:owner', trust: 'local' } },
        }),
      ).rejects.toThrow('The Specification source is unavailable.');
    };

    await assertCannotStart();

    // The records it left in `specs/active` are still its own.
    await writeFile(join(root, 'specs/active', spec.slug, 'overview.md'), 'changed\n');
    git(root, 'commit', '-qam', 'change the records');
    expect((await previewBranchUpdate(await reload(), specId)).blockers).toMatchObject([
      { kind: 'spec-records-changed' },
    ]);
    git(root, 'reset', '-q', '--hard', 'HEAD~1');

    const archivedHead = git(worktree, 'rev-parse', 'HEAD');
    const aborted = await update();
    await expect(mergeArchive()).rejects.toMatchObject({
      code: 'CLOSE_PREFLIGHT',
      repository: [{ kind: 'git-operation-in-progress' }],
    });
    await abortBranchUpdate(await reload(), { ...aborted, confirmDestructive: true });
    expect(git(worktree, 'rev-parse', 'HEAD')).toBe(archivedHead);
    expect(git(worktree, 'status', '--porcelain')).toBe('');
    expect(await pendingCloseOperation(await reload(), specId)).toMatchObject(pending);

    const id = await update();
    await writeFile(join(worktree, 'conflicting.txt'), 'both versions\n');
    const readiness = await readContinueReadiness(await reload(), id);
    const { ready, reviewFingerprint } = readiness;
    const reviewed = reviewedAsItIs(readiness);
    expect(ready).toBe(true);
    expect(
      await continueBranchUpdate(await reload(), { ...id, reviewFingerprint, reviewed }),
    ).toMatchObject({
      stage: 'completed',
    });
    expect(
      (await readBranchCommits(await reload(), { specId, range: 'branch' })).commits.length,
    ).toBeGreaterThan(0);
    await assertCannotStart();
    expect(await pendingCloseOperation(await reload(), specId)).toMatchObject(pending);
    expect(await resumeCloseOperation(await reload(), closeId)).toMatchObject(pending);

    expect(await mergeArchive()).toMatchObject({ status: 'completed' });
    expect(git(root, 'worktree', 'list', '--porcelain').match(/worktree /gu)).toHaveLength(1);
    expect(await readFile(join(root, 'conflicting.txt'), 'utf8')).toBe('both versions\n');
    expect(await readFile(join(root, 'specs/active/README.md'), 'utf8')).toContain('about');
    expect((await readWorkspaceSpecification(root, specId)).location).toBe('archive');
    // Merged: an archived Specification like any other.
    await expect(previewBranchUpdate(await reload(), specId)).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_UNAVAILABLE',
    });
  }, 120000);

  it('settles a Close refused between its archive commit and the merge', async () => {
    const { root, engine, spec } = await linkedFixture();
    const operationId = randomUUID();
    await reserveCloseOperation(engine, {
      kind: 'specification-close',
      operationId,
      specId: spec.specId,
    });
    await archiveSpecificationWithCommit(engine, operationId);
    await writeFile(join(root, 'started-meanwhile.txt'), 'the target is not clean any more\n');

    expect(await closeSpecification(engine, { operationId, specId: spec.specId })).toMatchObject({
      status: 'requires-resolution',
      conflictPaths: [],
      refusal: { code: 'CLOSE_PREFLIGHT' },
      journal: { outcome: 'archived-linked-awaiting-integration' },
    });
    await rm(join(root, 'started-meanwhile.txt'));
    const notMerged = { operationId, status: 'requires-resolution', reason: 'archived-not-merged' };
    expect(await pendingCloseOperation(engine, spec.specId)).toMatchObject(notMerged);
    expect(await resumeCloseOperation(engine, operationId)).toMatchObject(notMerged);
    const merged = await closeWorktree(engine, { operationId: randomUUID(), specId: spec.specId });
    expect(merged.status).toBe('completed');
    expect(await pendingCloseOperation(engine, spec.specId)).toBeUndefined();
    expect((await readWorkspaceSpecification(root, spec.specId)).location).toBe('archive');
  }, 120000);

  it('integrates the POST-archive source commit for a managed linked Specification', async () => {
    const { root, engine, spec } = await linkedFixture();
    const original = git(spec.workspaceRoot, 'rev-parse', 'HEAD');
    const operationId = randomUUID();
    await reserveCloseOperation(engine, {
      kind: 'specification-close',
      operationId,
      specId: spec.specId,
      integrateToTargetBranch: true,
    });
    const archived = await archiveSpecificationWithCommit(engine, operationId);
    const committedSource = archived.archive?.committedHead;
    expect(archived.stage).toBe('archive-committed');
    expect(committedSource).not.toBe(original);
    expect((await readWorkspaceSpecification(spec.workspaceRoot, spec.specId)).location).toBe(
      'archive',
    );
    const prepared = await prepareCloseGitIntegration(engine, operationId);
    expect(prepared.integration?.sourceCommit).toBe(committedSource);
    expect(prepared.integration?.relationship).toBe('fast-forward');
    const verified = await publishCloseGitFastForward(engine, operationId);
    expect(verified.stage).toBe('integration-verified');
    expect(verified.integration?.publishedCommit).toBe(committedSource);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(committedSource);
    expect((await readWorkspaceSpecification(root, spec.specId)).location).toBe('archive');
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(await requireVerifiedCloseIntegration(engine, operationId)).toEqual(verified);
    // T15 owns eventual binding handover / archived Close settlement.
    const registry = await engine.readRegistry();
    expect(registry.specBindings.find((x) => x.specId === spec.specId)?.workspaceId).not.toBe(
      registry.primaryWorkspaceId,
    );
  }, 120000);

  it('LC26: archives literal bracketed and Unicode filenames under a spaced Git checkout', async () => {
    const { root, engine, spec, operationId } = await fixture(true);
    const filename = 'Notes [draft] Żółć.txt';
    const active = 'specs/active/' + spec.slug + '/' + filename;
    const archived = 'specs/archive/' + spec.slug + '/' + filename;
    const before = git(root, 'rev-parse', 'HEAD');
    const result = await archiveSpecificationWithCommit(engine, operationId);
    expect(result.stage).toBe('archive-committed');
    expect(result.archive?.committedHead).toBe(git(root, 'rev-parse', 'HEAD'));
    expect(git(root, 'rev-parse', 'HEAD')).not.toBe(before);
    expect(await readFile(join(root, archived), 'utf8')).toBe('portable archive data\\n');
    await expect(readFile(join(root, active), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(await inspectArchiveRecovery(engine, operationId)).toBe('committed');
  }, 120000);

  it('moves all owned files, preserves canonical specId, and commits only the two scoped trees', async () => {
    const { root, engine, spec, operationId } = await fixture();
    const oldPath = 'specs/active/' + spec.slug;
    const newPath = 'specs/archive/' + spec.slug;
    const before = git(root, 'rev-parse', 'HEAD');
    const journal = await archiveSpecificationWithCommit(engine, operationId);
    expect(journal.stage).toBe('archive-committed');
    expect(journal.archive?.sourceCommit).toBe(before);
    expect(journal.archive?.committedHead).toBe(git(root, 'rev-parse', 'HEAD'));
    expect(journal.archive?.committedTree).toBe(git(root, 'write-tree'));
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(git(root, 'rev-list', '--parents', '-n', '1', 'HEAD')).toBe(
      journal.archive?.committedHead + ' ' + before,
    );
    expect(
      git(root, 'diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', 'HEAD^', 'HEAD')
        .split('\n')
        .sort(),
    ).toEqual(
      [
        oldPath + '/overview.md',
        oldPath + '/specification.yaml',
        newPath + '/overview.md',
        newPath + '/specification.yaml',
      ].sort(),
    );
    const archived = await readWorkspaceSpecification(root, spec.specId);
    expect(archived.specId).toBe(spec.specId);
    expect(archived.location).toBe('archive');
    expect(await readFile(join(root, newPath, 'specification.yaml'), 'utf8')).not.toMatch(
      /^status:/m,
    );
    expect(await readFile(join(root, newPath, 'overview.md'), 'utf8')).toContain(spec.slug);
    expect(await inspectArchiveRecovery(engine, operationId)).toBe('committed');
    await expect(archiveSpecificationWithCommit(engine, operationId)).rejects.toMatchObject({
      code: 'CLOSE_PREFLIGHT',
    });
  }, 120000);

  it('stores CRLF files as their commits did with core.autocrlf, without a warning per file', async () => {
    const { root, engine, spec, operationId } = await fixture();
    const active = `specs/active/${spec.slug}/overview.md`;
    const archived = `specs/archive/${spec.slug}/overview.md`;
    git(root, 'config', 'core.autocrlf', 'true');
    // Git writes the committed file again, now with CRLF.
    await rm(join(root, active));
    git(root, 'checkout', '--', active);
    expect(await readFile(join(root, active), 'utf8')).toContain('\r\n');
    const blob = git(root, 'rev-parse', `HEAD:${active}`);
    mutationOutput.length = 0;

    expect((await archiveSpecificationWithCommit(engine, operationId)).stage).toBe(
      'archive-committed',
    );

    // The output of a mutation is bounded, so it must not grow with the files.
    expect(mutationOutput.join('')).toBe('');
    expect(git(root, 'rev-parse', `HEAD:${archived}`)).toBe(blob);
    expect(await readFile(join(root, archived), 'utf8')).toContain('\r\n');
    expect(git(root, 'status', '--porcelain')).toBe('');
  }, 120000);

  it('commits the files as it moved them, and stops the Close when one was edited since', async () => {
    const { root, engine, spec } = await linkedFixture();
    const worktree = spec.workspaceRoot;
    const archived = `specs/archive/${spec.slug}/overview.md`;
    const moved = git(worktree, 'show', `HEAD:specs/active/${spec.slug}/overview.md`);
    const primaryHead = git(root, 'rev-parse', 'HEAD');
    beforeMutation = async (args) => {
      if (args.includes('commit') || args.includes('update-ref')) {
        beforeMutation = undefined;
        await writeFile(join(worktree, archived), 'typed by a person\n');
      }
    };

    const operationId = randomUUID();
    await expect(
      closeSpecification(engine, { operationId, specId: spec.specId }),
    ).rejects.toMatchObject({ code: 'CLOSE_RECOVERY_REQUIRED' });

    expect(git(worktree, 'log', '-1', '--format=%s')).toBe(
      `archive(spec): ${spec.slug} [operation:${operationId}]`,
    );
    expect(git(worktree, 'show', `HEAD:${archived}`)).toBe(moved);
    expect(await readFile(join(worktree, archived), 'utf8')).toBe('typed by a person\n');
    expect(git(worktree, 'status', '--porcelain')).toBe(`M ${archived}`);
    expect((await inspectCloseOperation(engine, operationId))?.stage).toBe(
      'archive-commit-initiated',
    );
    expect(git(root, 'rev-parse', 'HEAD')).toBe(primaryHead);
  }, 120000);

  it('takes staged Task files the commit before lacks, and leaves nothing staged', async () => {
    const { root, engine, spec, operationId } = await fixture();
    const folder = `specs/active/${spec.slug}`;
    await put(root, `${folder}/tasks/t-01/task.md`, 'as staged\n');
    await put(root, `${folder}/.execution/tasks/t-01.yaml`, 'record: 1\n');
    git(root, 'add', folder);
    // SpecFlow wrote the record again since: the later one replaces the staged one.
    await put(root, `${folder}/.execution/tasks/t-01.yaml`, 'record: 2\n');

    expect((await archiveSpecificationWithCommit(engine, operationId)).stage).toBe(
      'archive-committed',
    );

    const archived = `HEAD:specs/archive/${spec.slug}`;
    expect(git(root, 'show', `${archived}/tasks/t-01/task.md`)).toBe('as staged');
    expect(git(root, 'show', `${archived}/.execution/tasks/t-01.yaml`)).toBe('record: 2');
    expect(git(root, 'ls-files', folder)).toBe('');
    expect(git(root, 'status', '--porcelain')).toBe('');
  }, 120000);

  it('closes with Task files changed, removed or put back since they were staged', async () => {
    const { root, engine, spec } = await linkedFixture();
    const worktree = spec.workspaceRoot;
    const folder = `specs/active/${spec.slug}`;
    const task = (id: string) => `${folder}/tasks/${id}/task.md`;
    await put(worktree, task('t-03'), 'committed\n');
    git(worktree, 'add', folder);
    commitStaged(worktree, 'a Task');
    for (const id of ['t-01', 't-02', 't-03']) {
      await put(worktree, task(id), 'staged\n');
    }

    git(worktree, 'add', folder);
    await put(worktree, task('t-01'), 'edited since\n');
    await rm(join(worktree, task('t-02')));
    await put(worktree, task('t-03'), 'committed\n');
    expect(git(worktree, 'status', '--porcelain').split('\n')).toEqual([
      `AM ${task('t-01')}`,
      `AD ${task('t-02')}`,
      `MM ${task('t-03')}`,
    ]);
    const files = await filesBelow(join(worktree, folder));

    const closed = await closeSpecification(engine, {
      operationId: randomUUID(),
      specId: spec.specId,
    });

    expect(closed.status).toBe('completed');
    const archive = `specs/archive/${spec.slug}`;
    const tree = git(root, 'ls-tree', '-r', '--name-only', `HEAD:${archive}`).split('\n');
    expect(
      Object.fromEntries(tree.map((path) => [path, git(root, 'show', `HEAD:${archive}/${path}`)])),
    ).toEqual(files);
    expect(files).toMatchObject({ 'tasks/t-01/task.md': 'edited since' });
    expect(git(root, 'status', '--porcelain')).toBe('');
  }, 120000);

  it('keeps a version staged after the check, and stops the Close', async () => {
    const { root, engine, spec, operationId } = await fixture();
    const path = `specs/active/${spec.slug}/tasks/t-01/task.md`;
    await put(root, path, 'archived\n');
    git(root, 'add', path);

    await expect(
      archiveSpecificationWithCommit(engine, operationId, async () => {
        await put(root, path, 'staged by a person\n');
        git(root, 'add', path);
        await put(root, path, 'archived\n');
      }),
    ).rejects.toMatchObject({ code: 'CLOSE_RECOVERY_REQUIRED' });

    expect(git(root, 'show', `:${path}`)).toBe('staged by a person');
    expect(git(root, 'show', `HEAD:${path.replace('/active/', '/archive/')}`)).toBe('archived');
  }, 120000);

  it('stops for recovery when Git does not end while it moves the branch', async () => {
    const { root, engine, operationId } = await fixture();
    const before = git(root, 'rev-parse', 'HEAD');
    beforeMutation = (args) =>
      args.includes('update-ref')
        ? Promise.reject(
            new GitCapabilityError('GIT_OPERATION_UNCERTAIN', 'Git did not end.', 'not-terminated'),
          )
        : Promise.resolve();

    await expect(archiveSpecificationWithCommit(engine, operationId)).rejects.toMatchObject({
      code: 'CLOSE_RECOVERY_REQUIRED',
    });

    expect((await inspectCloseOperation(engine, operationId))?.stage).toBe(
      'archive-commit-initiated',
    );
    expect(git(root, 'rev-parse', 'HEAD')).toBe(before);
  }, 120000);

  it('refuses dirty unrelated files before publishing any archive intent', async () => {
    const { root, engine, spec, operationId } = await fixture();
    const original = git(root, 'rev-parse', 'HEAD');
    await writeFile(join(root, 'unrelated-change.txt'), 'do not touch\n');
    await expect(archiveSpecificationWithCommit(engine, operationId)).rejects.toMatchObject({
      code: 'CLOSE_PREFLIGHT',
    });
    expect((await inspectCloseOperation(engine, operationId))?.stage).toBe('reserved');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(original);
    expect(
      await readFile(join(root, 'specs/active', spec.slug, 'specification.yaml'), 'utf8'),
    ).toContain(spec.specId);
  }, 120000);

  it('refuses an existing archive destination rather than overwrite it', async () => {
    const { root, engine, spec, operationId } = await fixture();
    const before = git(root, 'rev-parse', 'HEAD');
    await mkdir(join(root, 'specs/archive', spec.slug), { recursive: true });
    await writeFile(join(root, 'specs/archive', spec.slug, 'user.md'), 'important\n');
    await expect(archiveSpecificationWithCommit(engine, operationId)).rejects.toMatchObject({
      code: 'CLOSE_PREFLIGHT',
    });
    expect(git(root, 'rev-parse', 'HEAD')).toBe(before);
    expect((await inspectCloseOperation(engine, operationId))?.stage).toBe('reserved');
  }, 120000);
});
