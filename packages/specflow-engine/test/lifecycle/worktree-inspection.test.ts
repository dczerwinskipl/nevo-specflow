import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { inspectWorktree } from '../../src/specs/lifecycle/cleanup/inspect';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

let root: string;
let worktree: string;
beforeEach(async () => {
  root = await createGitTestProject('worktree-inspection-', 'runtime: {}\n');
  await mkdir(join(root, 'pkg/deep'), { recursive: true });
  await writeFile(join(root, 'pkg/deep/a.txt'), 'a\n');
  git(root, 'add', 'pkg');
  commitStaged(root, 'a tracked folder');
  worktree = root + '-linked';
  git(root, 'worktree', 'add', '-q', '-b', 'linked', worktree);
});
afterEach(async () => {
  for (const path of [worktree, root]) {
    await rm(path, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
});

const inspect = () =>
  inspectWorktree(worktree, join(root, '.git'), {
    isBuildOutput: () => false,
    specificationFolders: [],
  });

it('only keeps a worktree with a repository inside a tracked folder', async () => {
  expect((await inspect()).contents).toMatchObject({ ask: [], changed: [] });
  expect((await inspect()).contents.keepOnly).toBeUndefined();

  git(join(worktree, 'pkg'), 'init', '-q');

  expect(git(worktree, 'status', '--porcelain', '--ignored')).toBe('');
  expect((await inspect()).contents.keepOnly).toBe('nested-repository');
}, 60_000);
