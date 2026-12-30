import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { ASKED_FILES_MAX, withSizes, type WorktreeContents } from './classify';
import { overCopyLimit } from './inspect';
import { describeWorktreeFiles } from './worktree-files';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'worktree-files-'));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const mostFilesIn = async ({ ask = [], ...rest }: Partial<WorktreeContents>) =>
  (
    await describeWorktreeFiles(
      root,
      withSizes({ changed: [], remove: [], copy: [], ask: [], ...rest }, ask),
      'nevo-1',
    )
  ).mostFilesIn;

it('names the folder with the most files to copy when they are too many', async () => {
  const copy = ['.nevo/local/notes', '.nevo/local/scratch', '.nevo/local/one.txt'];
  for (const path of ['notes/a.md', 'scratch/deep/a.md', 'scratch/b.md', 'one.txt']) {
    await mkdir(dirname(join(root, '.nevo/local', path)), { recursive: true });
    await writeFile(join(root, '.nevo/local', path), 'x');
  }

  expect(await mostFilesIn({ copy, keepOnly: 'too-many-files' })).toBe('.nevo/local/scratch');
  // The number of files says nothing about their size.
  expect(await mostFilesIn({ copy, keepOnly: 'too-large' })).toBeUndefined();
  expect(await mostFilesIn({ copy })).toBeUndefined();
  expect(await mostFilesIn({ copy, keepOnly: 'locked' })).toBeUndefined();
});

it.each([
  ['nothing at the limit', { files: 3, bytes: 30 }, undefined],
  ['the files', { files: 2, bytes: 30 }, 'too-many-files'],
  ['their size', { files: 3, bytes: 29 }, 'too-large'],
  ['their size, used up before the last file', { files: 3, bytes: 5 }, 'too-large'],
  ['both', { files: 2, bytes: 5 }, 'too-many-files'],
])('tells what of the copies is over the limit: %s', async (_name, limit, reason) => {
  await mkdir(join(root, 'notes'));
  for (const path of ['notes/a', 'notes/b', 'c']) {
    await writeFile(join(root, path), 'x'.repeat(10));
  }

  expect(await overCopyLimit(root, ['notes', 'c'], limit)).toBe(reason);
});

it('names the folder with the most files to decide about when those are too many', async () => {
  const asked = (path: string) => ({ path, kind: 'untracked' as const, files: 1, bytes: 1 });
  const ask = [
    ...Array.from({ length: ASKED_FILES_MAX }, (_, index) => asked(`file-${String(index)}.txt`)),
    ...['data/a.csv', 'data/exports/a.csv', 'data/exports/b.csv'].map(asked),
  ];

  expect(await mostFilesIn({ ask, keepOnly: 'too-many-files' })).toBe('data/exports');
});
