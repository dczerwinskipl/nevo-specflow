import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { git } from '../../../../test/support/git-project';
import { closingRef, keepArchiveCommit, releaseArchiveCommit } from './archive-ref';

const operationId = 'c7a4b0de-1111-4111-8111-111111111111';
let root: string;
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }));

it('keeps the newest archive commit from being pruned until the Close ends', async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'archive-ref-')));
  git(root, 'init', '-q');
  const person = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid'];
  const tree = git(root, 'write-tree');
  const commit = (message: string, ...parents: string[]): string =>
    git(root, ...person, 'commit-tree', tree, '-m', message, ...parents);
  const first = commit('first');
  const second = commit('second', '-p', first);

  await keepArchiveCommit(root, operationId, first);
  await keepArchiveCommit(root, operationId, second);
  await keepArchiveCommit(root, operationId, second);
  git(root, 'prune', '--expire=now');
  expect(git(root, 'rev-parse', closingRef(operationId))).toBe(second);
  expect(git(root, 'cat-file', '-t', first)).toBe('commit');

  await releaseArchiveCommit(root, operationId);
  await releaseArchiveCommit(root, operationId);
  expect(git(root, 'for-each-ref')).toBe('');
  git(root, 'prune', '--expire=now');
  expect(git(root, 'cat-file', '--batch-check', '--batch-all-objects')).not.toContain(second);
});
