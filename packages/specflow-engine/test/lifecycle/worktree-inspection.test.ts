import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { executeGit } from '../../src/git/process';
import { inspectWorktree } from '../../src/specs/lifecycle/cleanup/inspect';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

vi.mock('../../src/git/process', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/git/process')>();

  return { ...original, executeGit: vi.fn(original.executeGit) };
});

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
    matchBuildOutput: () => undefined,
    specificationFolders: [],
  });

it('only keeps a worktree with a repository inside a tracked folder', async () => {
  expect((await inspect()).contents).toMatchObject({ ask: [], changed: [] });
  expect((await inspect()).contents.keepOnly).toBeUndefined();

  git(join(worktree, 'pkg'), 'init', '-q');

  expect(git(worktree, 'status', '--porcelain', '--ignored')).toBe('');
  expect((await inspect()).contents.keepOnly).toBe('nested-repository');
}, 60_000);

it('reads the messages of Git untranslated', async () => {
  vi.mocked(executeGit).mockClear();
  await inspect();

  const calls = vi.mocked(executeGit).mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  for (const [, , options] of calls) {
    expect(options?.env).toEqual({ LC_ALL: 'C' });
  }
}, 60_000);
