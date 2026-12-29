import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  previewBranchUpdate,
  updateBranch,
  type BranchUpdateRequest,
  type MergedChange,
} from '../../src/specs/branch-update';
import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  installDefinitionsForTesting,
} from '../../src/testing';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

/**
 * The whole Update branch of a Specification whose pull request the host merged (ADR 0048). What
 * becomes of each kind of change is covered in `merged-changes.test.ts`.
 */

const cleanup: string[] = [];

async function put(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }

  git(root, 'add', '-A');
  commitStaged(root, 'change ' + Object.keys(files).join(', '));
}

/** A Specification in its own worktree, with `main` in the project's checkout. */
async function openProject() {
  const root = await createGitTestProject('update-after-merge-', 'runtime: {}\n');
  cleanup.push(root);
  git(root, 'branch', '-M', 'main');
  git(root, 'config', '--local', 'user.name', 'Owner');
  git(root, 'config', '--local', 'user.email', 'owner@example.invalid');
  await put(root, {
    '.nevo/config.yaml': 'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
    'app.txt': 'base\n',
  });
  const engine = await bootstrapProjectHome(root);
  await installDefinitionsForTesting(engine);
  const { workspaceRoot: work, specId } = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'After a merge',
    created: '2026-12-27',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  cleanup.push(dirname(work));
  git(work, 'add', '-A');
  commitStaged(work, 'spec records');
  const branch = git(work, 'branch', '--show-current');
  const commitOf = (ref: string) => git(work, 'rev-parse', ref);

  /** Squashes the branch into main, its records included, as the host does. */
  const squash = (): MergedChange => {
    git(root, 'merge', '-q', '--squash', branch);
    commitStaged(root, 'After a merge (#1)');

    return {
      reference: '#1',
      headCommit: commitOf(branch),
      mergeCommit: commitOf('main'),
      base: 'main',
    };
  };

  const update = async (merged: readonly MergedChange[], extra: Partial<BranchUpdateRequest>) =>
    updateBranch(engine, {
      specId,
      operationId: randomUUID(),
      base: 'git',
      previewFingerprint: (await previewBranchUpdate(engine, specId, 'integration', merged))
        .fingerprint,
      merged,
      ...extra,
    });

  return { root, work, engine, specId, commitOf, squash, update };
}

describe('Update branch after its pull request was merged', { timeout: 120_000 }, () => {
  let project: Awaited<ReturnType<typeof openProject>>;
  let change: MergedChange;
  beforeAll(async () => {
    project = await openProject();
    await put(project.work, { 'app.txt': 'work\n', 'feature.txt': 'feature\n' });
    change = project.squash();
  }, 120_000);
  afterAll(async () => {
    for (const root of cleanup.splice(0).reverse()) {
      await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    }
  });

  it('merges only what is new on both sides', async () => {
    const { root, work, engine, specId, commitOf, update } = project;
    await put(work, { 'app.txt': 'work, continued\n' });
    await put(root, { 'main.txt': 'main\n' });
    const head = commitOf('HEAD');

    // Without the fact Git sees the work and the records of the branch as somebody else's.
    const unaware = await previewBranchUpdate(engine, specId);
    expect(unaware.blockers.map(({ kind }) => kind)).toEqual(['spec-records-changed']);
    expect(unaware).not.toHaveProperty('merged');

    const aware = await previewBranchUpdate(engine, specId, 'integration', [change]);
    expect(aware).toMatchObject({
      blockers: [],
      merged: { references: ['#1'] },
      relation: { bothSides: { count: 0 } },
    });
    expect(aware.merged).not.toHaveProperty('takenBack');
    expect(aware).not.toHaveProperty('startPoint');

    // Said, and not a reason to refuse it; the answer of the host then makes the preview stale.
    const unknown = await previewBranchUpdate(engine, specId, 'integration', 'unknown');
    expect(unknown).toEqual({
      ...unaware,
      mergedUnknown: true,
      fingerprint: expect.not.stringMatching(unaware.fingerprint) as string,
    });

    // The merge became known only after the preview the owner saw.
    await expect(
      update([change], { previewFingerprint: unaware.fingerprint }),
    ).rejects.toMatchObject({ code: 'BRANCH_UPDATE_STALE' });
    await expect(update([change], { takenBack: 'keep' })).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_INVALID',
    });

    const operationId = randomUUID();
    expect(await update([change], { operationId })).toMatchObject({
      kind: 'operation',
      operation: {
        stage: 'completed',
        outcome: 'merged',
        conflicts: [],
        merged: {
          changes: [{ headCommit: change.headCommit, mergeCommit: change.mergeCommit }],
        },
      },
    });
    expect(await readFile(join(work, 'app.txt'), 'utf8')).toBe('work, continued\n');
    expect(await readFile(join(work, 'main.txt'), 'utf8')).toBe('main\n');
    expect(commitOf('HEAD^1')).toBe(head);
    expect(git(work, 'diff', '--name-only', head, 'HEAD')).toBe('main.txt');
    expect(git(work, 'merge-base', 'HEAD', 'main')).toBe(commitOf('main'));
    expect(git(work, 'log', '-1', '--format=%(trailers:only,unfold)').split('\n')).toEqual(
      expect.arrayContaining([
        'Nevo-Base: merged',
        `Nevo-Assumes-Integrated: ${change.headCommit}`,
      ]),
    );

    // The branch has main by now: the merge no longer concerns it.
    expect(await previewBranchUpdate(engine, specId, 'integration', [change])).toMatchObject({
      relation: { upToDate: true },
    });
    expect(await previewBranchUpdate(engine, specId, 'integration', 'unknown')).not.toHaveProperty(
      'mergedUnknown',
    );
    // Repeating the request returns the finished update; another decision is another request.
    expect(await update([change], { operationId })).toMatchObject({
      operation: { operationId, stage: 'completed' },
    });
    await expect(update([change], { operationId, takenBack: 'remove' })).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_INVALID',
    });
  });

  it('asks about work that was taken back, and does what the owner chose', async () => {
    const { root, work, engine, specId, commitOf, squash, update } = project;
    await put(work, { 'late.txt': 'late\n' });
    const second = { ...squash(), reference: '#2' };
    git(root, 'rm', '-q', 'late.txt');
    commitStaged(root, 'take late.txt back');
    const merged = [change, second];
    const head = commitOf('HEAD');

    const preview = await previewBranchUpdate(engine, specId, 'integration', merged);
    expect(preview).toMatchObject({
      blockers: [],
      merged: {
        references: ['#2'],
        takenBack: { references: ['#2'], count: 1, paths: ['late.txt'], canKeep: true },
      },
    });
    await expect(update(merged, {})).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_CONFIRMATION_REQUIRED',
      details: { reason: 'work-taken-back', paths: ['late.txt'] },
    });
    expect(commitOf('HEAD')).toBe(head);

    expect(await update(merged, { takenBack: 'keep' })).toMatchObject({
      operation: { stage: 'completed', outcome: 'merged' },
    });
    expect(git(work, 'diff', '--name-only', head, 'HEAD')).toBe('');
    expect(git(work, 'log', '-1', '--format=%B')).toContain('Nevo-Taken-Back: keep');

    // The same branch and main again, now with the other answer.
    git(work, 'reset', '-q', '--hard', head);
    expect(await update(merged, { takenBack: 'remove' })).toMatchObject({
      operation: { stage: 'completed', outcome: 'merged' },
    });
    expect(git(work, 'diff', '--name-only', head, 'HEAD')).toBe('late.txt');
    expect(git(work, 'log', '-1', '--format=%B')).toContain('Nevo-Taken-Back: remove');
  });

  it('brings a commit of the host that changed the work, and asks nothing', async () => {
    const { root, work, engine, specId, commitOf, squash, update } = project;
    const branch = git(work, 'branch', '--show-current');
    await put(work, { 'lines.txt': 'one\ntwo\nthree\n', 'gone.txt': 'gone\n' });
    const shared = commitOf('HEAD');
    // Edits one line, removes another and a file.
    git(work, 'rm', '-q', 'gone.txt');
    await put(work, { 'lines.txt': 'one, better\ntwo\n' });
    const third = { ...squash(), reference: '#3' };
    git(work, 'reset', '-q', '--hard', shared);
    await put(work, { 'own.txt': 'own\n' });

    const preview = await previewBranchUpdate(engine, specId, 'integration', [third]);
    expect(preview).toMatchObject({ blockers: [], merged: { references: ['#3'] } });
    expect(preview.merged).not.toHaveProperty('takenBack');
    expect(preview.merged).not.toHaveProperty('rewritten');
    expect(await update([third], {})).toMatchObject({
      operation: {
        stage: 'completed',
        outcome: 'merged',
        conflicts: [],
        merged: { changes: [{ headCommit: shared, mergeCommit: third.mergeCommit }] },
      },
    });
    expect(git(root, 'diff', '--name-only', 'main', branch, '--', ':(exclude)specs')).toBe(
      'own.txt',
    );
  });

  it('says that one of two is not known, and works with the other', async () => {
    const { work, engine, specId, commitOf, squash, update } = project;
    const start = commitOf('main');
    git(work, 'reset', '-q', '--hard', start);
    await put(work, { 'four.txt': 'four\n' });
    const fourth = { ...squash(), reference: '#4' };
    await put(work, { 'five.txt': 'five\n' });
    const fifth = { ...squash(), reference: '#5' };
    // New commits in place of both, the second one with new work in it.
    git(work, 'reset', '-q', '--hard', start);
    await put(work, { 'four.txt': 'four\n' });
    git(work, 'commit', '-q', '--amend', '-m', 'four again');
    const known = commitOf('HEAD');
    await put(work, { 'five.txt': 'five\nown\n' });

    const preview = await previewBranchUpdate(engine, specId, 'integration', [fourth, fifth]);
    expect(preview).toMatchObject({
      blockers: [],
      merged: { references: ['#4'] },
      mergedUnknown: true,
    });
    expect(await update([fourth, fifth], {})).toMatchObject({
      operation: { merged: { changes: [{ headCommit: known }] } },
    });
  });
});
