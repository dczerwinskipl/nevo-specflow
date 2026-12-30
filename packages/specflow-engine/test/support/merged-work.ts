import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  readMergedChanges,
  treeOfUpdate,
  type MergedChange,
  type MergedUpdate,
} from '../../src/specs/branch-update/merged-changes';
import { git } from './git-project';

/**
 * Merged work (ADR 0048) on plain repositories of a few one-line files: `main`, a branch `work`, and the
 * merges a host makes.
 */

const created: string[] = [];

export async function removeRepositories(): Promise<void> {
  for (const root of created.splice(0)) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
}

/** Lines far enough from each other to be hunks of their own. */
export const text = (changes: Record<number, string> = {}) =>
  Array.from({ length: 21 }, (_, line) => `${changes[line] ?? `line ${String(line)}`}\n`).join('');

export type Files = Record<string, string | null>;

export async function repository(files: Files = {}) {
  const root = await mkdtemp(join(tmpdir(), 'nevo-merged-'));
  created.push(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Owner');
  git(root, 'config', 'user.email', 'owner@example.invalid');
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'config', 'maintenance.auto', 'false');
  git(root, 'config', 'gc.auto', '0');
  let clock = 1_800_000_000;
  let current = 'main';

  const on = (branch: string) => {
    if (current !== branch) {
      git(root, 'checkout', '-q', branch);
      current = branch;
    }
  };

  /** Commits `changes` on `branch`; `null` deletes a file. */
  const commit = async (branch: string, changes: Files) => {
    on(branch);
    for (const [path, content] of Object.entries(changes)) {
      if (content === null) {
        git(root, 'rm', '-q', '--', path);
      } else {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), content);
      }
    }

    git(root, 'add', '-A');

    return seal('change');
  };

  /** Each commit a minute after the last, so that no two are written at the same time. */
  const seal = (message: string) => {
    clock += 60;
    git(root, 'commit', '-q', '--allow-empty', `--date=${String(clock)} +0000`, '-m', message);

    return git(root, 'rev-parse', 'HEAD');
  };

  let number = 0;
  /** Merges `work` as the host would. */
  const merge = (method: 'squash' | 'merge' | 'rebase'): MergedChange => {
    const headCommit = git(root, 'rev-parse', 'work');
    if (method === 'rebase') {
      git(root, 'checkout', '-q', '--detach', 'work');
      git(root, 'rebase', '-q', 'main');
      const rebased = git(root, 'rev-parse', 'HEAD');
      git(root, 'checkout', '-q', 'main');
      git(root, 'merge', '-q', '--ff-only', rebased);
      current = 'main';
    } else {
      on('main');
      git(root, 'merge', '-q', method === 'squash' ? '--squash' : '--no-ff', '--no-commit', 'work');
      seal(`a ${method}`);
    }

    number += 1;

    return {
      reference: `#${String(number)}`,
      headCommit,
      mergeCommit: git(root, 'rev-parse', 'main'),
      base: 'main',
    };
  };

  const revert = (commitish: string, ...options: readonly string[]) => {
    on('main');
    git(root, 'revert', '--no-edit', ...options, commitish);

    return git(root, 'rev-parse', 'HEAD');
  };

  const read = (...merged: readonly MergedChange[]) =>
    readMergedChanges(root, {
      head: git(root, 'rev-parse', 'work'),
      integration: { branch: 'main', commit: git(root, 'rev-parse', 'main') },
      merged,
      isRecord: (path) => path.startsWith('specs/active/one/'),
    });

  /** The files of `work` after `update`, as Git merges it: `path` with its content or `undefined`. */
  const merged = async (update: MergedUpdate, ...paths: readonly string[]) => {
    const parents = ['main', ...(update.contained ? [update.contained] : [])];
    const side = git(
      root,
      'commit-tree',
      await treeOfUpdate(root, update),
      ...parents.flatMap((parent) => ['-p', git(root, 'rev-parse', parent)]),
      '-m',
      'side',
    );
    on('work');
    git(root, 'merge', '-q', '--no-edit', side);
    const files = git(root, 'ls-files').split('\n');

    return paths.map((path) => (files.includes(path) ? content('HEAD', path) : undefined));
  };

  /** Every file here ends with one line break, which the helper cuts. */
  const content = (commitish: string, path: string) =>
    git(root, 'show', `${commitish}:${path}`) + '\n';

  await commit('main', { 'a.txt': text(), 'other.txt': 'other\n', ...files });
  git(root, 'branch', 'work');

  return { root, commit, content, merge, revert, read, merged };
}

/** The branch changes two places of `a.txt` and adds `new.txt`. */
export const WORK = {
  'a.txt': text({ 3: 'work', 15: 'work too' }),
  'new.txt': 'one\ntwo\nthree\n',
};
