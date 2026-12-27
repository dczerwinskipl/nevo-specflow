// Real Git, one small repository: a read never rewrites the user's index.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { executeGit } from './process';

let root = '';
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
});

it('reads the status without refreshing the index of a file only its time changed', async () => {
  root = await mkdtemp(join(tmpdir(), 'git-read-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  const file = join(root, 'a.txt');
  const index = join(root, '.git', 'index');
  git('init', '-q');
  await writeFile(file, 'one\n');
  // Older than the index: Git skips the refresh of an entry it may have raced with.
  await utimes(file, new Date('2020-01-01'), new Date('2020-01-01'));
  git('add', '.');
  await utimes(file, new Date('2021-01-01'), new Date('2021-01-01'));
  const before = await readFile(index);

  const status = await executeGit(root, ['status', '--porcelain=v1']);

  expect(status).toMatchObject({ exitCode: 0, stdout: 'A  a.txt\n' });
  expect((await readFile(index)).equals(before)).toBe(true);

  // The same read with optional locks does rewrite it, so the assertion above means something.
  git('status');
  expect((await readFile(index)).equals(before)).toBe(false);
});
