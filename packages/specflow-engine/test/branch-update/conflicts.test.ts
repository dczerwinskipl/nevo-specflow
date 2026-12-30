import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { readConflicts, unmergedPaths } from '../../src/specs/branch-update/git';
import { git } from '../support/git-project';
import { removeRepositories, repository } from '../support/merged-work';

afterEach(removeRepositories);

it('names a conflict that Git resolved from memory', { timeout: 60_000 }, async () => {
  const f = await repository({ 'known.txt': 'base\n', 'new.txt': 'base\n', 'clean.txt': 'base\n' });
  await f.commit('work', { 'known.txt': 'work\n' });
  await f.commit('main', { 'known.txt': 'main\n', 'clean.txt': 'main\n' });
  git(f.root, 'config', 'rerere.enabled', 'true');
  git(f.root, 'config', 'rerere.autoupdate', 'true');
  git(f.root, 'checkout', '-q', 'work');
  const merge = () => expect(() => git(f.root, 'merge', '-q', '--no-commit', 'main')).toThrow();
  merge();
  await writeFile(join(f.root, 'known.txt'), 'both\n');
  git(f.root, 'rerere');
  git(f.root, 'merge', '--abort');

  merge();
  expect(await unmergedPaths(f.root)).toEqual([]);
  const known = { path: 'known.txt', kind: 'content' };
  expect(await readConflicts(f.root)).toEqual([known]);
  git(f.root, 'merge', '--abort');
  expect(await readConflicts(f.root)).toEqual([]);

  // Beside one that it does not know.
  git(f.root, 'checkout', '-q', 'main');
  await f.commit('main', { 'new.txt': 'new on main\n' });
  git(f.root, 'checkout', '-q', 'work');
  await writeFile(join(f.root, 'new.txt'), 'new work\n');
  git(f.root, 'commit', '-q', '-a', '-m', 'work');
  merge();
  expect(await unmergedPaths(f.root)).toEqual(['new.txt']);
  expect(await readConflicts(f.root)).toEqual([known, { path: 'new.txt', kind: 'content' }]);
});
