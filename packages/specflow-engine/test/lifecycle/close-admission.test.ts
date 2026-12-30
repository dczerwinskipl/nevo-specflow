import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { branchProblems, type BranchToMerge } from '../../src/specs/lifecycle/admission/checks';
import { changedByTarget } from '../../src/specs/lifecycle/admission/merge-prediction';
import { mergeDivergentInScratch } from '../../src/version-control/git/integration-scratch';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

/** One repository; every case branches from `base` and compares commits only. */
let root: string;
let base: string;

beforeAll(async () => {
  root = await createGitTestProject('close-admission-Ż ', 'runtime: {}\n');
  git(root, 'config', '--local', 'user.name', 'Test');
  git(root, 'config', '--local', 'user.email', 'test@example.invalid');
  base = await commitOn('main', {
    'specs/active/own/overview.md': 'own\n',
    'specs/active/other/overview.md': 'other\n',
    'shared.txt': 'base\n',
  });
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
});

/** Commits `files` on `branch`, created at `from` when it is new; returns the commit. */
async function commitOn(branch: string, files: Record<string, string>, from = 'HEAD') {
  git(root, 'switch', '-q', '-C', branch, from);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
    git(root, 'add', '--', path);
  }

  commitStaged(root, 'change ' + branch);

  return git(root, 'rev-parse', 'HEAD');
}

async function blockers(
  source: string,
  target: string,
  kind: BranchToMerge['kind'],
  throughRequest = false,
) {
  const problems = await branchProblems({
    kind,
    root,
    source,
    target,
    targetBranch: 'main',
    specifications: [{ slug: 'own', location: 'active' }],
    throughRequest,
  });

  return problems.flatMap((problem) => problem.repository);
}

it('reports a foreign Specification, the configuration and the conflicts at once', async () => {
  const source = await commitOn(
    'feature',
    {
      'specs/active/own/overview.md': 'own, changed\n',
      'specs/active/other/overview.md': 'other, changed\n',
      '.nevo/config.yaml': 'runtime: {}\n# changed\n',
      'shared.txt': 'feature\n',
    },
    base,
  );
  const target = await commitOn('main', { 'shared.txt': 'main\n' }, base);

  expect(await blockers(source, target, 'specification-close')).toEqual([
    {
      kind: 'other-specification-changes',
      paths: ['specs/active/other/overview.md'],
      count: 1,
    },
    { kind: 'project-config-changed' },
    { kind: 'merge-conflict', paths: ['shared.txt'], count: 1 },
  ]);
});

it('reports a clean merge that would change the files of the closing Specification', async () => {
  const source = await commitOn('feature', { 'code.ts': 'feature\n' }, base);
  const target = await commitOn('main', { 'specs/active/own/overview.md': 'from main\n' }, base);

  expect(await blockers(source, target, 'worktree-close')).toEqual([
    { kind: 'merge-conflict', paths: ['specs/active/own/overview.md'], count: 1 },
  ]);
  // The answer with a Git that cannot merge without a checkout.
  expect(await changedByTarget(root, source, target, ['specs/active/own'])).toEqual([
    'specs/active/own/overview.md',
  ]);
});

it('asks for the target in the branch when both were merged into each other', async () => {
  const feature = await commitOn('feature', { 'code.ts': 'feature\n' }, base);
  const main = await commitOn('main', { 'main.ts': 'main\n' }, base);
  git(root, 'switch', '-q', '--detach', feature);
  git(root, 'merge', '-q', '--no-edit', main);
  const source = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '-q', '--detach', main);
  git(root, 'merge', '-q', '--no-edit', feature);
  const target = await commitOn('main', { 'later.ts': 'main\n' });
  const ahead = await commitOn('feature', { 'later-code.ts': 'feature\n' }, source);

  expect(await blockers(ahead, target, 'specification-close')).toEqual([
    { kind: 'several-merge-bases' },
  ]);
});

it('merges an archive that empties specs/active with a file the target added there', async () => {
  git(root, 'switch', '-q', '-C', 'feature', base);
  await mkdir(join(root, 'specs/archive'), { recursive: true });
  git(root, 'mv', 'specs/active/own', 'specs/archive/own');
  git(root, 'mv', 'specs/active/other', 'specs/archive/other');
  commitStaged(root, 'archive');
  const sourceCommit = git(root, 'rev-parse', 'HEAD');
  const targetCommit = await commitOn('main', { 'specs/active/README.md': 'main\n' }, base);

  expect(
    await mergeDivergentInScratch({
      scratchRoot: root,
      sourceCommit,
      targetCommit,
      hooksDirectory: join(root, 'no-hooks'),
    }),
  ).toMatchObject({ status: 'candidate' });
  expect(git(root, 'ls-files', 'specs')).toContain('specs/active/README.md');
});

it('never merges a branch that goes into the target through a change request', async () => {
  const change = { 'code.ts': 'feature\n' };
  const source = await commitOn('feature', change, base);
  const kinds = ['worktree-close', 'workspace-close'] as const;
  const main = await commitOn('main', { 'later.ts': 'main\n' }, base);
  for (const kind of kinds) {
    await expect(blockers(source, main, kind, true)).rejects.toMatchObject({
      code: 'CLOSE_PREFLIGHT',
      repository: [{ kind: 'merged-through-request' }],
    });
    // The target has its commits, so there is nothing to merge.
    expect(await blockers(base, main, kind, true)).toEqual([]);
  }

  const squashed = await commitOn('main', change);
  expect(await blockers(source, squashed, 'worktree-close', true)).toEqual([
    { kind: 'already-merged' },
  ]);
  expect(await blockers(source, squashed, 'workspace-close', true)).toEqual([]);

  // A commit without a change would still need a merge.
  const empty = git(root, 'commit-tree', '-m', 'empty', '-p', base, base + '^{tree}');
  expect(await blockers(empty, main, 'worktree-close', true)).toEqual([{ kind: 'already-merged' }]);
});

it('recognizes content merged outside SpecFlow, on the target or only on its upstream', async () => {
  const merged = {
    'specs/active/own/overview.md': 'own, changed\n',
    'specs/active/other/overview.md': 'other, changed\n',
  };
  const source = await commitOn('feature', merged, base);
  const squashed = await commitOn('main', { ...merged, 'later.txt': 'main\n' }, base);

  expect(await blockers(source, squashed, 'worktree-close')).toEqual([{ kind: 'already-merged' }]);
  expect(await blockers(source, squashed, 'specification-close')).toEqual([]);

  git(root, 'update-ref', 'refs/remotes/origin/main', squashed);
  git(root, 'config', 'remote.origin.url', root);
  git(root, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
  git(root, 'config', 'branch.main.remote', 'origin');
  git(root, 'config', 'branch.main.merge', 'refs/heads/main');
  expect(await blockers(source, base, 'specification-close')).toEqual([
    { kind: 'target-behind-upstream', branch: 'main', upstream: 'origin/main' },
  ]);

  const unrelated = git(root, 'commit-tree', '-m', 'unrelated', base + '^{tree}');
  git(root, 'update-ref', 'refs/remotes/origin/main', unrelated);
  expect(await blockers(source, base, 'specification-close')).toMatchObject([
    { kind: 'other-specification-changes' },
  ]);
});
