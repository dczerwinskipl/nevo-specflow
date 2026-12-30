/** What Git would stage, asked on a copy of the index, is what `git add` then stages (#264). */
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { readIndexEntries, stageExactly } from '../../src/specs/branch-update/git';
import { readStagedEntries } from '../../src/specs/branch-update/staged-entry';
import { git } from '../support/git-project';
import { symlinksAvailable } from '../support/platform';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'staged-entry-'));
  init(root);
});
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }));

function init(folder: string): void {
  git(folder, 'init', '-q', '-b', 'main');
  git(folder, 'config', 'user.name', 'Owner');
  git(folder, 'config', 'user.email', 'owner@example.invalid');
  git(folder, 'config', 'core.autocrlf', 'false');
}

const write = async (files: Record<string, string>) => {
  for (const [path, content] of Object.entries(files)) {
    await writeFile(join(root, path), content);
  }
};

const commit = (folder: string) => {
  git(folder, '-c', 'advice.addEmbeddedRepo=false', 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'files');
};

/** Every file of the repository with a hash of its bytes, the index included. */
async function repositoryFiles(): Promise<Record<string, string>> {
  const files = await readdir(join(root, '.git'), { recursive: true, withFileTypes: true });
  const hashes = files
    .filter((file) => file.isFile())
    .map(async ({ parentPath, name }) => {
      const path = join(parentPath, name);

      return [
        path,
        createHash('sha256')
          .update(await readFile(path))
          .digest('hex'),
      ] as const;
    });

  return Object.fromEntries(await Promise.all(hashes));
}

it('answers what git add then stages, and writes nothing', async () => {
  const names = ['deleted.txt', 'flagged.txt', 'folder', 'kept.txt', 'raw.txt', 'timed.txt'];
  await write({
    ...Object.fromEntries(names.map((name) => [name, 'line\n'])),
    '.gitattributes': 'upper.txt filter=upper\nraw.txt filter=upper\n',
    'upper.txt': 'line\r\n',
  });
  await mkdir(join(root, 'sub'));
  init(join(root, 'sub'));
  await write({ 'sub/file.txt': 'one\n' });
  commit(join(root, 'sub'));
  commit(root);

  git(root, 'config', 'filter.upper.clean', 'tr a-z A-Z');
  git(root, 'config', 'core.autocrlf', 'true');
  git(root, 'config', 'core.splitIndex', 'true');
  git(root, 'config', 'core.trustctime', 'false');
  // Staged without the filter, and staged with another text of the same length and time: git add alone
  // would look at neither again.
  const longAgo = (path: string) => utimes(join(root, path), 1_700_000_000, 1_700_000_000);
  await write({ 'raw.txt': 'secret\n', 'timed.txt': 'EVIL\n' });
  await longAgo('raw.txt');
  await longAgo('timed.txt');
  git(root, '-c', 'filter.upper.clean=cat', 'add', '--', 'raw.txt', 'timed.txt');
  await write({ 'timed.txt': 'GOOD\n' });
  await longAgo('timed.txt');
  git(root, 'update-index', '--assume-unchanged', 'flagged.txt');
  await write({
    'flagged.txt': 'overlooked\n',
    // Neither the filtered text with other line ends nor the file as it is.
    'upper.txt': 'resolved\r\n',
    'new.txt': 'new\n',
    'sub/file.txt': 'two\n',
  });
  commit(join(root, 'sub'));
  await rm(join(root, 'deleted.txt'));
  await rm(join(root, 'folder'));
  await mkdir(join(root, 'folder'));
  await write({ 'folder/in.txt': 'inside\n' });
  if (symlinksAvailable) {
    await symlink('kept.txt', join(root, 'link'));
  }

  const paths = [...names, 'folder/in.txt', 'new.txt', 'sub', 'upper.txt'].concat(
    symlinksAvailable ? ['link'] : [],
  );
  const before = await repositoryFiles();
  const answered = await readStagedEntries(root, paths);
  expect(await repositoryFiles()).toEqual(before);

  const object = (path: string) => answered?.get(path)?.object;
  const blob = (text: string) =>
    createHash('sha1')
      .update(`blob ${String(text.length)}\0${text}`)
      .digest('hex');
  expect(['deleted.txt', 'folder'].map(object)).toEqual([undefined, undefined]);
  expect(['raw.txt', 'upper.txt', 'flagged.txt', 'timed.txt'].map(object)).toEqual(
    ['SECRET\n', 'RESOLVED\r\n', 'overlooked\n', 'GOOD\n'].map(blob),
  );
  expect(answered?.get('sub')).toEqual({
    mode: '160000',
    object: git(join(root, 'sub'), 'rev-parse', 'HEAD'),
  });

  await stageExactly(root, paths);
  expect(answered).toEqual(await readIndexEntries(root, paths));
}, 120_000);

it('has no answer when a filter fails or hangs, and waits only so long', async () => {
  await write({ '.gitattributes': 'a.txt filter=slow\n', 'a.txt': 'line\n' });
  commit(root);
  git(root, 'config', 'filter.slow.required', 'true');
  await write({ 'a.txt': 'resolved\n' });
  git(root, 'config', 'filter.slow.clean', 'false');
  expect(await readStagedEntries(root, ['a.txt'])).toBeUndefined();

  // Git refuses a file that is left out of the checkout.
  git(root, 'config', 'filter.slow.clean', 'cat');
  git(root, 'update-index', '--skip-worktree', 'a.txt');
  expect(await readStagedEntries(root, ['a.txt'])).toBeUndefined();
  git(root, 'update-index', '--no-skip-worktree', 'a.txt');

  git(root, 'config', 'filter.slow.clean', 'sleep 60');
  const started = Date.now();
  expect(await readStagedEntries(root, ['a.txt'], 1000)).toBeUndefined();
  expect(Date.now() - started).toBeLessThan(20_000);
}, 120_000);
