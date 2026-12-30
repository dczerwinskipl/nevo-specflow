import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { ASKED_FILES_MAX, withSizes, type WorktreeContents } from './classify';
import {
  buildOutputMatcher,
  DEFAULT_BUILD_OUTPUT,
} from '../../../version-control/worktrees/build-output';
import { inspectScratch, overCopyLimit } from './inspect';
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

  expect(await overCopyLimit(root, { copy: ['notes', 'c'], remove: [] }, limit)).toBe(reason);
});

it('names the folder with the most files to decide about when those are too many', async () => {
  const asked = (path: string) => ({ path, kind: 'untracked' as const, files: 1, bytes: 1 });
  const ask = [
    ...Array.from({ length: ASKED_FILES_MAX }, (_, index) => asked(`file-${String(index)}.txt`)),
    ...['data/a.csv', 'data/exports/a.csv', 'data/exports/b.csv'].map(asked),
  ];

  expect(await mostFilesIn({ ask, keepOnly: 'too-many-files' })).toBe('data/exports');
});

const SCRATCH = '.nevo/local/scratch/';

async function writeScratch(...paths: string[]) {
  for (const path of paths) {
    await mkdir(dirname(join(root, SCRATCH, path)), { recursive: true });
    await writeFile(join(root, SCRATCH, path), 'x'.repeat(10));
  }
}

it('finds build output by its name in the scratch folder, and never behind a link', async () => {
  const isBuildOutput = buildOutputMatcher(DEFAULT_BUILD_OUTPUT);
  expect(await inspectScratch(root, isBuildOutput)).toBeUndefined();

  await writeScratch('app/bin/node_modules/a.js', 'app/deep/obj/a.o', 'app/tsconfig.tsbuildinfo');
  expect(await inspectScratch(root, isBuildOutput)).toEqual({
    buildOutput: ['app/bin/', 'app/deep/obj/', 'app/tsconfig.tsbuildinfo'].map(
      (path) => SCRATCH + path,
    ),
    rest: false,
  });

  await symlink(join(root, SCRATCH, 'app'), join(root, SCRATCH, 'dist'), 'junction');
  const linked = await inspectScratch(root, (name) => name === 'dist' || name === 'obj');
  expect(linked).toEqual({ buildOutput: [SCRATCH + 'app/deep/obj/'], rest: true });
});

it('counts build output of the scratch folder neither towards the limit nor as copied', async () => {
  await writeScratch('notes.md', 'app/a.ts', 'app/bin/a', 'app/bin/b', 'app/bin/c');
  const copy = ['.nevo/local/scratch'];
  const remove = [SCRATCH + 'app/bin/'];
  const limit = { files: 2, bytes: 20 };

  expect(await overCopyLimit(root, { copy, remove: [] }, limit)).toBe('too-many-files');
  expect(await overCopyLimit(root, { copy, remove }, limit)).toBeUndefined();
  expect(
    await describeWorktreeFiles(root, withSizes({ changed: [], remove, copy, ask: [] }, []), 'one'),
  ).toMatchObject({
    remove: { entries: [{ path: SCRATCH + 'app/bin/' }], count: 1 },
    copy: { entries: [{ path: '.nevo/local/scratch', files: 2, bytes: 20 }] },
  });
});

it('names much build output by the folder at the top of the scratch folder', async () => {
  const many = Array.from(
    { length: 10 },
    (_, index) => `${SCRATCH}app/module-${String(index)}/bin/`,
  );
  const remove = [...many, SCRATCH + 'one/deep/dist/', SCRATCH + 'bin/', 'src/bin/'];
  const describe = async (paths: readonly string[]) =>
    (
      await describeWorktreeFiles(
        root,
        withSizes({ changed: [], remove: paths, copy: [], ask: [] }, []),
        'one',
      )
    ).remove;

  expect(await describe(remove)).toEqual({
    entries: [
      { path: SCRATCH + 'app/', buildOutput: 10 },
      { path: SCRATCH + 'one/deep/dist/' },
      { path: SCRATCH + 'bin/' },
      { path: 'src/bin/' },
    ],
    count: 4,
  });
  expect((await describe(many)).entries).toEqual(many.map((path) => ({ path })));
});
