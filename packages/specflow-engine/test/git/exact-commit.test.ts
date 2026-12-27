// Integration (real Git): the commit holds exactly the contents that were checked, whatever happens
// to the files, the index and the branch meanwhile. Every write in between is forced through a seam
// of the port, never by timing.
import { randomUUID } from 'node:crypto';
import { chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { executeGitMutation, MUTATION_TERMINATED } from '../../src/git/mutation';
import { GitCapabilityError } from '../../src/git/errors';
import { executeGit } from '../../src/git/process';
import { bootstrapProjectHome, type SpecFlowEngine } from '../../src/testing';
import {
  createGitCommitPort,
  type CommitPortSeams,
} from '../../src/version-control/commits/git-adapter';
import { tidyMessage } from '../../src/version-control/commits/exact-commit';
import type { EngineCommitRequest } from '../../src/version-control/commits/port';
import { changesIndex, movesBranch, stuckGit } from '../support/commit-seams';
import { commitStaged, contentsOnDisk, createGitTestProject, git } from '../support/git-project';
import { onPosix } from '../support/platform';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })),
  );
});

async function write(root: string, path: string, content: string): Promise<void> {
  const target = join(root, path);
  await mkdir(join(target, '..'), { recursive: true });
  await writeFile(target, content);
}

const read = (root: string, path: string): Promise<string> => readFile(join(root, path), 'utf8');
const inCommit = (root: string, path: string, at = 'HEAD'): string =>
  git(root, 'cat-file', 'blob', `${at}:${path}`);
const status = (root: string): string[] =>
  git(root, 'status', '--porcelain=v1', '--untracked-files=all')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** A project on `feature/work` with the given files committed. */
async function project(
  files: Readonly<Record<string, string>> = { 'docs/a.md': 'a\n', 'docs/b.md': 'b\n' },
): Promise<{ root: string; engine: SpecFlowEngine; parent: string }> {
  const root = await createGitTestProject('exact-commit-', 'runtime: {}\ngit:\n  enabled: true\n');
  roots.push(root);
  git(root, 'checkout', '-q', '-b', 'feature/work');
  for (const [path, content] of Object.entries(files)) {
    await write(root, path, content);
  }

  git(root, 'add', '.');
  commitStaged(root, 'base');

  return {
    root,
    engine: await bootstrapProjectHome(root),
    parent: git(root, 'rev-parse', 'HEAD'),
  };
}

function request(
  root: string,
  paths: string[],
  overrides: Partial<EngineCommitRequest> = {},
): EngineCommitRequest {
  return {
    root,
    expectedBranch: 'feature/work',
    paths,
    contents: contentsOnDisk(root, paths),
    operationId: randomUUID(),
    kind: 'manual-commit',
    subject: 'Update the notes',
    ...overrides,
  };
}

/** The user commits by hand, as `git commit` does in a terminal. */
const userCommit = (root: string, ...args: string[]): void => {
  git(root, '-c', 'user.name=U', '-c', 'user.email=u@example.invalid', 'commit', '-q', ...args);
};

describe('a file written while it is committed (real Git)', () => {
  it.each(['afterContentsRead', 'afterRecheck', 'afterIndex'] as const)(
    'commits the checked contents and keeps the write (%s)',
    async (seam) => {
      const { root, engine } = await project();
      await write(root, 'docs/a.md', 'checked\n');
      await write(root, 'docs/new.md', 'checked new\n');
      await rm(join(root, 'docs/b.md'));
      const commits = createGitCommitPort(engine, {
        [seam]: async () => {
          await write(root, 'docs/a.md', 'typed by the user\n');
          await rm(join(root, 'docs/new.md'));
          await write(root, 'docs/b.md', 'written again\n');
        },
      } satisfies CommitPortSeams);

      const { sha } = await commits.commit(
        request(root, ['docs/a.md', 'docs/new.md', 'docs/b.md']),
      );

      expect(git(root, 'rev-parse', 'HEAD')).toBe(sha);
      expect(inCommit(root, 'docs/a.md')).toBe('checked');
      expect(inCommit(root, 'docs/new.md')).toBe('checked new');
      expect(git(root, 'ls-tree', '--name-only', 'HEAD', 'docs/b.md')).toBe('');
      expect(await read(root, 'docs/a.md')).toBe('typed by the user\n');
      expect(await read(root, 'docs/b.md')).toBe('written again\n');
      // Nothing of the user is staged: the edits are ordinary changes of the working tree.
      expect(git(root, 'diff', '--cached', '--name-only')).toBe('');
      expect(status(root)).toEqual(['M docs/a.md', 'D docs/new.md', '?? docs/b.md']);

      await createGitCommitPort(engine).commit(request(root, ['docs/a.md']));
      expect(inCommit(root, 'docs/a.md')).toBe('typed by the user');
    },
  );

  it('refuses a file that changed before the port read it, and changes nothing', async () => {
    const { root, engine, parent } = await project();
    await write(root, 'docs/a.md', 'checked\n');
    const input = request(root, ['docs/a.md']);
    await write(root, 'docs/a.md', 'typed by the user\n');
    const index = await readFile(join(root, '.git/index'));

    await expect(createGitCommitPort(engine).commit(input)).rejects.toMatchObject({
      code: 'COMMIT_BLOCKED',
      reason: 'content-changed',
    });

    expect(git(root, 'rev-parse', 'HEAD')).toBe(parent);
    expect((await readFile(join(root, '.git/index'))).equals(index)).toBe(true);
    expect(await read(root, 'docs/a.md')).toBe('typed by the user\n');
  });

  it('refuses a filtered file that changed between the check and the filter', async () => {
    const { root, engine, parent } = await project({
      '.gitattributes': '*.up filter=up\n',
      'docs/a.md': 'a\n',
    });
    git(root, 'config', 'filter.up.clean', 'tr a-z A-Z');
    await write(root, 'docs/x.up', 'checked\n');
    let edited = false;
    const commits = createGitCommitPort(engine, {
      mutate: async (cwd, args, options) => {
        if (!edited && args.includes('hash-object')) {
          edited = true;
          await write(root, 'docs/x.up', 'typed by the user\n');
        }

        return executeGitMutation(cwd, args, options);
      },
    });

    await expect(commits.commit(request(root, ['docs/x.up']))).rejects.toMatchObject({
      reason: 'content-changed',
    });
    expect(git(root, 'rev-parse', 'HEAD')).toBe(parent);

    // Without the edit the commit holds what the filter makes of the checked contents.
    await createGitCommitPort(engine).commit(request(root, ['docs/x.up']));
    expect(inCommit(root, 'docs/x.up')).toBe('TYPED BY THE USER');
    expect(status(root)).toEqual([]);
  });
});

describe('a branch that moves while the Engine commits (real Git)', () => {
  it.each(['afterRecheck', 'afterIndex'] as const)(
    'keeps the commit the user made of another file, and commits on top of it (%s)',
    async (seam) => {
      const { root, engine } = await project();
      await write(root, 'docs/a.md', 'checked\n');
      await write(root, 'docs/b.md', 'committed by the user\n');
      const index = git(root, 'ls-files', '--stage', 'docs/a.md');
      const commits = createGitCommitPort(engine, {
        [seam]: () => {
          userCommit(root, '--only', '-m', 'mine', 'docs/b.md');

          return Promise.resolve();
        },
      } satisfies CommitPortSeams);

      await expect(commits.commit(request(root, ['docs/a.md']))).rejects.toMatchObject({
        code: 'COMMIT_BLOCKED',
        reason: 'head-changed',
      });

      const mine = git(root, 'rev-parse', 'HEAD');
      expect(git(root, 'log', '-1', '--format=%s')).toBe('mine');
      expect(git(root, 'ls-files', '--stage', 'docs/a.md')).toBe(index);
      expect(status(root)).toEqual(['M docs/a.md']);

      const again = await createGitCommitPort(engine).commit(request(root, ['docs/a.md']));
      expect(again.parentHead).toBe(mine);
      expect(inCommit(root, 'docs/b.md')).toBe('committed by the user');
    },
  );

  it('stages no reversal when the plain commit of the user took the files along', async () => {
    const { root, engine } = await project();
    await write(root, 'docs/a.md', 'checked\n');
    await write(root, 'docs/new.md', 'checked new\n');
    const commits = createGitCommitPort(engine, {
      afterIndex: () => {
        userCommit(root, '-m', 'mine');

        return Promise.resolve();
      },
    });

    await expect(commits.commit(request(root, ['docs/a.md', 'docs/new.md']))).rejects.toMatchObject(
      { reason: 'head-changed' },
    );

    expect(inCommit(root, 'docs/a.md')).toBe('checked');
    expect(inCommit(root, 'docs/new.md')).toBe('checked new');
    expect(git(root, 'diff', '--cached', '--name-only')).toBe('');
    expect(status(root)).toEqual([]);
  });

  it('starts no commit during a merge that began after the first check', async () => {
    const { root, engine, parent } = await project();
    await write(root, 'docs/a.md', 'checked\n');
    const commits = createGitCommitPort(engine, {
      afterPreflight: () => writeFile(join(root, '.git/MERGE_HEAD'), parent + '\n'),
    });

    await expect(commits.commit(request(root, ['docs/a.md']))).rejects.toMatchObject({
      reason: 'git-busy',
    });
    expect(git(root, 'rev-parse', 'HEAD')).toBe(parent);
  });
});

describe('the result against `git commit --only` (real Git)', () => {
  const CRLF_TRACKED = 'one\r\ntwo\r\n';

  it('makes the same tree, the same index and the same message', async () => {
    const { root, engine } = await project({
      '.gitattributes': [
        '*.txt text',
        '*.crlf text eol=crlf',
        '*.auto text=auto',
        '*.up filter=up',
        '',
      ].join('\n'),
      'docs/a.md': 'a\n',
      'docs/both.md': 'one\ntwo\n',
      'docs/gone.md': 'gone\n',
      'docs/staged.md': 'staged\n',
      'docs/other.md': 'other\n',
      'docs/zażółć.md': 'x\n',
      'docs/swap': 'a file\n',
    });
    git(root, 'config', 'filter.up.clean', 'tr a-z A-Z');
    // A file with CRLF in the index under `text=auto`: `git add` keeps its line endings.
    git(root, 'config', 'core.safecrlf', 'false');
    await write(root, 'docs/kept.auto', CRLF_TRACKED);
    const blob = git(root, 'hash-object', '-w', '--no-filters', 'docs/kept.auto');
    git(root, 'update-index', '--add', '--cacheinfo', `100644,${blob},docs/kept.auto`);
    commitStaged(root, 'crlf in the index');

    const paths = [
      'docs/a.md',
      'docs/both.md',
      'docs/gone.md',
      'docs/new.md',
      'docs/zażółć.md',
      'docs/kept.auto',
      'docs/x.txt',
      'docs/x.crlf',
      'docs/x.auto',
      'docs/x.up',
      'docs/raw.md',
    ];
    await write(root, 'docs/a.md', 'a changed\n');
    // Partly staged by the user, inside the commit; other files staged and partly staged, outside it.
    await write(root, 'docs/both.md', 'ONE\ntwo\n');
    git(root, 'add', 'docs/both.md');
    await write(root, 'docs/both.md', 'ONE\nTWO\n');
    await write(root, 'docs/staged.md', 'staged by the user\n');
    await write(root, 'docs/other.md', 'other, first\n');
    git(root, 'add', 'docs/staged.md', 'docs/other.md');
    await write(root, 'docs/other.md', 'other, second\n');
    await write(root, 'docs/note.md', 'announced\n');
    git(root, 'add', '--intent-to-add', 'docs/note.md');
    await rm(join(root, 'docs/gone.md'));
    await write(root, 'docs/new.md', 'new\n');
    await write(root, 'docs/zażółć.md', 'changed\n');
    await write(root, 'docs/kept.auto', CRLF_TRACKED + 'three\r\n');
    for (const name of ['x.txt', 'x.crlf', 'x.auto', 'raw.md']) {
      await write(root, `docs/${name}`, 'one\r\ntwo\r\n');
    }

    await write(root, 'docs/x.up', 'filtered\n');

    const plain = root + '-plain';
    roots.push(plain);
    await cp(root, plain, { recursive: true });
    const body = [
      'First line  \n\n\n\nafter blank lines\t',
      `inner${' '.repeat(300)}blanks`,
      '',
    ].join('\n');
    const { sha } = await createGitCommitPort(engine).commit(request(root, paths, { body }));
    const added = paths.filter((path) => path !== 'docs/gone.md');
    const exact = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false'];
    git(plain, ...exact, 'add', '--intent-to-add', '--', ...added);
    git(
      plain,
      ...exact,
      '-c',
      'user.name=U',
      '-c',
      'user.email=u@example.invalid',
      'commit',
      '--only',
      '-qm',
      'Update the notes',
      '-m',
      body,
      '-m',
      git(root, 'log', '-1', '--format=%(trailers:only)', sha),
      '--',
      ...paths,
    );

    expect(git(root, 'rev-parse', 'HEAD^{tree}')).toBe(git(plain, 'rev-parse', 'HEAD^{tree}'));
    expect(git(root, 'ls-files', '--stage')).toBe(git(plain, 'ls-files', '--stage'));
    expect(git(root, 'log', '-1', '--format=%B')).toBe(git(plain, 'log', '-1', '--format=%B'));
    expect(status(root)).toEqual(status(plain));
    expect(git(root, 'reflog', '-1', '--format=%gs')).toBe('commit: Update the notes');
  });

  it('tidies a message to the byte as `git commit -m` does', async () => {
    const { root } = await project();
    const paragraphs = [
      '\n \n  Subject \t',
      `inner${' \t'.repeat(2000)}blanks \t \r\n\n \n\t\n\nnext`,
      // Blanks for JavaScript, not for Git.
      ...['\f', '\v', '\u00a0', '\u2028', '\u3000', '\ufeff'].map(
        (kept) => `kept${kept} \n${kept}`,
      ),
      ' \n\n',
    ];
    git(root, 'commit', '--allow-empty', '-q', ...paragraphs.flatMap((text) => ['-m', text]));

    const commit = (await executeGit(root, ['cat-file', 'commit', 'HEAD'])).stdout;
    expect(tidyMessage(paragraphs)).toBe(commit.slice(commit.indexOf('\n\n') + 2));
  });

  it('refuses a name that differs from a tracked file only in case', async () => {
    const { root, engine, parent } = await project();
    git(root, 'config', 'core.ignorecase', 'true');
    await write(root, 'docs/A.md', 'another spelling\n');

    await expect(
      createGitCommitPort(engine).commit(request(root, ['docs/A.md'])),
    ).rejects.toMatchObject({ code: 'COMMIT_BLOCKED', reason: 'case-variant' });
    expect(git(root, 'rev-parse', 'HEAD')).toBe(parent);
  });

  it('keeps the executable bit of the index where the file system has none', async () => {
    const { root, engine } = await project({ 'run.sh': 'echo 1\n' });
    git(root, 'config', 'core.filemode', 'false');
    git(root, 'update-index', '--chmod=+x', 'run.sh');
    await write(root, 'run.sh', 'echo 2\n');

    await createGitCommitPort(engine).commit(request(root, ['run.sh']));

    expect(git(root, 'ls-tree', 'HEAD', 'run.sh')).toMatch(/^100755 /u);
    expect(status(root)).toEqual([]);
  });

  it.skipIf(!onPosix)(
    'commits an executable bit that was added and one that was removed',
    async () => {
      const { root, engine } = await project({ 'run.sh': 'echo 1\n', 'plain.sh': 'echo 1\n' });
      await chmod(join(root, 'run.sh'), 0o755);
      git(root, 'add', 'run.sh');
      commitStaged(root, 'executable');
      await write(root, 'run.sh', 'echo 2\n');
      await chmod(join(root, 'run.sh'), 0o644);
      await write(root, 'plain.sh', 'echo 2\n');
      await chmod(join(root, 'plain.sh'), 0o755);

      await createGitCommitPort(engine).commit(request(root, ['run.sh', 'plain.sh']));

      expect(git(root, 'ls-tree', 'HEAD', 'run.sh')).toMatch(/^100644 /u);
      expect(git(root, 'ls-tree', 'HEAD', 'plain.sh')).toMatch(/^100755 /u);
      expect(status(root)).toEqual([]);
    },
  );
});

describe('a repository that cannot be read once the branch may have moved (real Git)', () => {
  it.each(['rev-parse', 'merge-base'])(
    'is an unknown outcome, not a branch without the commit (%s)',
    async (unreadable) => {
      const { root, engine } = await project();
      await write(root, 'docs/a.md', 'checked\n');
      let moved = false;
      const prepared: string[] = [];
      const commits = createGitCommitPort(engine, {
        // The move lands, a commit of the user follows, and the answer of Git is lost.
        mutate: async (cwd, args, options) => {
          const result = await executeGitMutation(cwd, args, options);
          if (movesBranch(args)) {
            userCommit(root, '--allow-empty', '--only', '-m', 'mine');
            moved = true;

            throw new GitCapabilityError('GIT_OPERATION_UNCERTAIN', 'Killed.', MUTATION_TERMINATED);
          }

          return result;
        },
        read: (cwd, args, options) =>
          moved && args.includes(unreadable)
            ? Promise.resolve({ exitCode: 128, stdout: '', stderr: 'fatal: bad object' })
            : executeGit(cwd, args, options),
      });

      await expect(
        commits.commit(
          request(root, ['docs/a.md'], {
            onPrepared: (sha) => {
              prepared.push(sha);

              return Promise.resolve();
            },
          }),
        ),
      ).rejects.toMatchObject({ code: 'GIT_OPERATION_UNCERTAIN', reason: 'commit-interrupted' });

      expect(git(root, 'rev-parse', 'HEAD~1')).toBe(prepared[0]);
      expect(git(root, 'diff', '--cached', '--name-only')).toBe('');
    },
  );
});

describe('a Git process that does not end after it was killed (real Git)', () => {
  const changed = async () => {
    const at = await project();
    await write(at.root, 'docs/a.md', 'checked\n');

    return at;
  };

  it.each(['hash-object', 'read-tree', 'update-index', 'write-tree', 'commit-tree'])(
    'refuses the commit when it can change nothing anybody sees (%s)',
    async (command) => {
      const { root, engine, parent } = await changed();
      const index = await readFile(join(root, '.git/index'));
      const stuck = stuckGit((args) => args.includes(command));
      const prepared: string[] = [];

      await expect(
        createGitCommitPort(engine, { mutate: stuck.mutate }).commit(
          request(root, ['docs/a.md'], {
            onPrepared: (sha) => {
              prepared.push(sha);

              return Promise.resolve();
            },
          }),
        ),
      ).rejects.toMatchObject({ code: 'COMMIT_BLOCKED', reason: 'commit-timed-out' });
      await stuck.finish();

      expect(prepared).toEqual([]);
      expect(git(root, 'rev-parse', 'HEAD')).toBe(parent);
      expect((await readFile(join(root, '.git/index'))).equals(index)).toBe(true);
      expect(await read(root, 'docs/a.md')).toBe('checked\n');
    },
  );

  it.each([
    { step: 'the update of the index', matches: changesIndex },
    { step: 'the move of the branch', matches: movesBranch },
  ])('says that the outcome is not known during $step', async ({ matches }) => {
    const { root, engine, parent } = await changed();
    const stuck = stuckGit(matches);
    const prepared: string[] = [];

    await expect(
      createGitCommitPort(engine, { mutate: stuck.mutate }).commit(
        request(root, ['docs/a.md'], {
          onPrepared: (sha) => {
            prepared.push(sha);

            return Promise.resolve();
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'GIT_OPERATION_UNCERTAIN', reason: 'not-terminated' });
    expect(prepared).toHaveLength(1);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(parent);

    // It does its work after the answer: this is why the answer was not a refusal.
    await stuck.finish();
    const moved = matches === movesBranch;
    expect(git(root, 'rev-parse', 'HEAD')).toBe(moved ? prepared[0] : parent);
    expect(status(root)).toEqual(moved ? [] : ['M  docs/a.md']);
  });

  it('says that the outcome is not known while the index is taken back', async () => {
    const { root, engine } = await changed();
    const stuck = stuckGit(changesIndex, 2);
    const commits = createGitCommitPort(engine, {
      mutate: stuck.mutate,
      afterIndex: () => {
        userCommit(root, '--allow-empty', '--only', '-m', 'mine');

        return Promise.resolve();
      },
    });

    await expect(commits.commit(request(root, ['docs/a.md']))).rejects.toMatchObject({
      code: 'GIT_OPERATION_UNCERTAIN',
      reason: 'not-terminated',
    });
    expect(git(root, 'diff', '--cached', '--name-only')).toBe('docs/a.md');
    await stuck.finish();
    expect(git(root, 'diff', '--cached', '--name-only')).toBe('');
  });

  it('has committed when only the refresh of the index does not end', async () => {
    const { root, engine } = await changed();
    const stuck = stuckGit((args) => args.includes('--refresh'));

    const { sha } = await createGitCommitPort(engine, { mutate: stuck.mutate }).commit(
      request(root, ['docs/a.md']),
    );

    expect(git(root, 'rev-parse', 'HEAD')).toBe(sha);
    expect(status(root)).toEqual([]);
  });
});
