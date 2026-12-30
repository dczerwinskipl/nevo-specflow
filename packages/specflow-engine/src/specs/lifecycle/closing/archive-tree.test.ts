// Real Git: a Specification's worktree on its branch, and the integration branch in another one.
import { execFileSync } from 'node:child_process';
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sha256Hex } from '../../../hash';
import {
  archivedOn,
  commitArchive,
  findArchiveOnMain,
  holdsOnlyArchive,
  readArchiveOnMain,
  recordArchive,
  type RecordedArchive,
} from './archive-tree';

const specId = '00000000-0000-4000-8000-000000000001';
const operation = {
  operationId: '00000000-0000-4000-8000-000000000002',
  startedAt: '2026-01-01T10:00:00.500Z',
};
const CONFIG =
  '[user]\n\tname = Test\n\temail = test@example.invalid\n[core]\n\tautocrlf = false\n';
const slug = 'demo';
const active = `specs/active/${slug}`;
const archived = `specs/archive/${slug}`;

let home = '';
/** The worktree of the Specification, on `feature`. */
let work = '';
/** The checkout of `main`. */
let main = '';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', windowsHide: true }).trim();
const idOf = (revision: string) => git(main, 'rev-parse', revision);
const write = async (root: string, path: string, content: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
};

const commitAll = (root: string, message: string) => {
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', message);

  return git(root, 'rev-parse', 'HEAD');
};

/** `main` gets the work of the branch as a host squashes it. */
const squash = (branch: string) => {
  git(main, 'merge', '-q', '--squash', branch);
  git(main, 'commit', '-q', '-m', `${branch} (#1)`);

  return idOf('main');
};

const files = (tree: string) => git(main, 'ls-tree', '-r', '--name-only', tree).split('\n');

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'archive-tree-')));
  main = join(home, 'main');
  work = join(home, 'work');
  await mkdir(main);
  git(main, 'init', '-q', '-b', 'main');
  await appendFile(join(main, '.git', 'config'), CONFIG);

  await write(main, 'app.txt', 'one\n');
  await write(main, 'specs/active/other/notes.md', 'other\n');
  commitAll(main, 'start');
  git(main, 'worktree', 'add', '-q', '-b', 'feature', work);
  await write(
    work,
    `${active}/specification.yaml`,
    `spec_id: ${specId}\nid: ${slug}\ntitle: Demo\nstatus: active\n`,
  );
  await write(work, `${active}/notes.md`, 'first\n');
  await write(work, `${active}/.execution/specification.yaml`, 'state: running\n');
  commitAll(work, 'spec');
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
});

const record = () => recordArchive(work, { specId, slug, head: git(work, 'rev-parse', 'HEAD') });
const commit = (archive: RecordedArchive, base = idOf('main'), previous?: string) =>
  commitArchive(main, archive, { ...operation, base, ...(previous ? { previous } : {}) });

describe('the archive commit', () => {
  it('holds the Specification as it is on disk, and touches neither checkout', async () => {
    squash('feature');
    await write(work, `${active}/.execution/specification.yaml`, 'state: done\n');
    await write(work, `${active}/.execution/tasks/one.yaml`, 'state: done\n');
    await write(work, 'app.txt', 'staged\n');
    git(work, 'add', 'app.txt');
    await write(work, 'scratch.txt', 'mine\n');
    const state = async (root: string) => [
      git(root, 'symbolic-ref', 'HEAD'),
      git(root, 'for-each-ref'),
      git(root, 'status', '--porcelain=v2', '--untracked-files=all'),
      sha256Hex(
        await readFile(git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'index')),
      ),
    ];
    const before = [await state(work), await state(main)];

    const archive = await record();
    const sha = await commit(archive);

    expect([await state(work), await state(main)]).toEqual(before);
    expect(files(sha)).toEqual([
      'app.txt',
      'specs/active/other/notes.md',
      `${archived}/.execution/specification.yaml`,
      `${archived}/.execution/tasks/one.yaml`,
      `${archived}/notes.md`,
      `${archived}/specification.yaml`,
    ]);
    const read = (path: string) => git(main, 'show', `${sha}:${path}`);
    expect(read(`${archived}/.execution/specification.yaml`)).toBe('state: done');
    expect(read(`${archived}/specification.yaml`)).toBe(
      `spec_id: ${specId}\nid: ${slug}\ntitle: Demo`,
    );
    expect(read('app.txt')).toBe('one');
    expect(git(main, 'rev-list', '--parents', '-1', sha)).toBe(`${sha} ${idOf('main')}`);
    expect(archive.activeFiles.map((file) => file.relativePath)).toEqual([
      `${active}/.execution/specification.yaml`,
      `${active}/.execution/tasks/one.yaml`,
      `${active}/notes.md`,
      `${active}/specification.yaml`,
    ]);
  });

  it('is the same one when it is made again, by whoever and whenever', async () => {
    const sha = await commit(await record());
    git(main, 'config', 'user.name', 'Somebody else');
    git(main, 'config', 'commit.gpgSign', 'true');
    await write(work, 'app.txt', 'changed\n');

    expect(await commit(await record())).toBe(sha);
  });

  it('goes forward onto a main that moved, with the tree a merge would give', async () => {
    squash('feature');
    const archive = await record();
    const first = await commit(archive);
    await write(main, 'app.txt', 'two\n');
    const moved = commitAll(main, 'moved');

    const second = await commit(archive, moved, first);

    expect(git(main, 'rev-list', '--parents', '-1', second)).toBe(`${second} ${first} ${moved}`);
    expect(idOf(`${second}^{tree}`)).toBe(git(main, 'merge-tree', '--write-tree', moved, first));
    expect(git(main, 'diff', '--name-only', '--no-renames', moved, second).split('\n')).toEqual([
      `${active}/.execution/specification.yaml`,
      `${active}/notes.md`,
      `${active}/specification.yaml`,
      `${archived}/.execution/specification.yaml`,
      `${archived}/notes.md`,
      `${archived}/specification.yaml`,
    ]);
  });

  it('refuses an ignored file in the folder instead of publishing it', async () => {
    await write(work, `${active}/secret.log`, 'secret\n');
    await write(main, '.git/info/exclude', '*.log\n');

    await expect(record()).rejects.toMatchObject({
      code: 'CLOSE_PREFLIGHT',
      repository: [{ kind: 'specification-folder', reason: 'ignored-files' }],
    });
  });

  it('refuses a document that is not committed', async () => {
    await write(work, `${active}/notes.md`, 'edited\n');

    await expect(record()).rejects.toMatchObject({
      code: 'CLOSE_PREFLIGHT',
      paths: [`${active}/notes.md`],
    });
  });

  it('keeps the executable bit', async () => {
    await write(work, `${active}/run.sh`, 'true\n');
    git(work, 'add', '-A');
    git(work, 'update-index', '--chmod=+x', `${active}/run.sh`);
    await chmod(join(work, active, 'run.sh'), 0o755);
    git(work, 'commit', '-q', '-m', 'script');

    expect(git(main, 'ls-tree', (await record()).archiveTree, 'run.sh')).toMatch(/^100755 /u);
  });

  it.each([
    ['core.autocrlf', 'true', undefined],
    ['attributes, core.autocrlf', 'false', '* text=auto\n*.md text eol=crlf\n*.bin -text\n'],
  ])(
    'stores the line endings of the committed files: %s %s',
    async (_name, autocrlf, attributes) => {
      if (attributes !== undefined) {
        // Committed with CRLF before the attributes: Git keeps such a file as it is.
        await write(work, `${active}/kept.txt`, 'a\r\nb\r\n');
        await write(work, `${active}/raw.bin`, 'a\r\nb\n');
        commitAll(work, 'crlf');
        await write(work, '.gitattributes', attributes);
      }

      git(main, 'config', 'core.autocrlf', autocrlf);
      git(main, 'config', 'core.safecrlf', 'false');
      await write(work, `${active}/windows.md`, 'a\r\nb\r\n');
      commitAll(work, 'files');
      squash('feature');

      const archive = await record();
      const sha = await commit(archive);

      const blobs = (folder: string) =>
        git(main, 'ls-tree', '-r', folder)
          .split('\n')
          .filter((line) => !line.endsWith('\tspecification.yaml'));
      expect(blobs(archive.archiveTree)).toEqual(blobs(`feature:${active}`));
      expect(
        archive.activeFiles.find((file) => file.relativePath.endsWith('/windows.md'))!.sha256,
      ).toBe(sha256Hex(await readFile(join(work, active, 'windows.md'))));
      git(main, 'merge', '-q', '--ff-only', sha);
      expect(git(main, 'status', '--porcelain')).toBe('');
    },
  );
});

describe('a head that holds only the archive', () => {
  it('is ours and one the host updated, and not one with another change', async () => {
    squash('feature');
    const archive = await record();
    const ours = await commit(archive);
    const only = (head: string) => holdsOnlyArchive(main, archive, { main: idOf('main'), head });
    expect(await only(ours)).toBe(true);

    await write(main, 'app.txt', 'two\n');
    commitAll(main, 'moved');
    expect(await only(ours)).toBe(true);
    git(main, 'switch', '-q', '--detach', ours);
    git(main, 'merge', '-q', '--no-edit', 'main');
    expect(await only(idOf('HEAD'))).toBe(true);

    await write(main, 'more.txt', 'more\n');
    expect(await only(commitAll(main, 'foreign'))).toBe(false);
    git(main, 'switch', '-q', '--detach', ours);
    await write(main, `${archived}/notes.md`, 'edited\n');
    expect(await only(commitAll(main, 'edited archive'))).toBe(false);
    expect(await only(idOf('main'))).toBe(false);
  });

  it('is not one with a change that a later commit took back', async () => {
    squash('feature');
    const archive = await record();
    const ours = await commit(archive);
    git(main, 'switch', '-q', '--detach', ours);
    await write(main, 'app.txt', 'secret\n');
    commitAll(main, 'foreign');
    git(main, 'revert', '--no-edit', 'HEAD');

    const head = idOf('HEAD');
    expect(git(main, 'diff', '--name-only', ours, head)).toBe('');
    const heads = { main: idOf('main'), head };
    expect(await holdsOnlyArchive(main, archive, heads)).toBe(false);
    expect(await holdsOnlyArchive(main, archive, { ...heads, judged: ours })).toBe(false);
    // Only what was judged before is left out.
    expect(await holdsOnlyArchive(main, archive, { ...heads, judged: head })).toBe(true);
  });

  it('is not one whose merge would remove work of main', async () => {
    git(main, 'switch', '-q', '-c', 'other');
    await write(main, 'other.txt', 'other\n');
    // Git names the newest merge base first, and that is the one the archive stands on.
    vi.stubEnv('GIT_COMMITTER_DATE', '2026-01-01T00:00:00Z');
    commitAll(main, 'other');
    vi.unstubAllEnvs();
    git(main, 'switch', '-q', 'main');
    squash('feature');
    const archive = await record();
    const ours = await commit(archive);
    git(main, 'merge', '-q', '--no-edit', 'other');
    git(main, 'switch', '-q', '--detach', ours);
    git(main, 'merge', '-q', '-s', 'ours', '--no-edit', 'other');

    const head = idOf('HEAD');
    const merged = git(main, 'merge-tree', '--write-tree', 'main', head);
    expect(files(merged)).not.toContain('other.txt');
    expect(await holdsOnlyArchive(main, archive, { main: idOf('main'), head })).toBe(false);
  });

  it('is not one whose merge would change the archive, after main got a newer version', async () => {
    const lines = (last: string) => `one\ntwo\nthree\nfour\nfive\n${last}\n`;
    await write(work, `${active}/notes.md`, lines('six'));
    commitAll(work, 'v1');
    squash('feature');
    await write(work, `${active}/notes.md`, lines('changed'));
    const second = commitAll(work, 'v2');
    await write(work, `${active}/notes.md`, lines('six'));
    commitAll(work, 'v3');
    const archive = await record();
    const head = await commit(archive);
    git(main, 'checkout', '-q', second, '--', active);
    const moved = commitAll(main, 'feature (#2)');

    expect(await readArchiveOnMain(main, archive, { main: moved, head: idOf('feature') })).toBe(
      'to-archive',
    );
    expect(await holdsOnlyArchive(main, archive, { main: moved, head })).toBe(false);
    const again = await commit(archive, moved, head);
    expect(await holdsOnlyArchive(main, archive, { main: moved, head: again })).toBe(true);
  });
});

describe('the Specification in main', () => {
  const onMain = async (archive: RecordedArchive) =>
    readArchiveOnMain(main, archive, { main: idOf('main'), head: idOf('feature') });

  it('may be absent, or any version its branch had', async () => {
    const archive = await record();
    expect(await onMain(archive)).toBe('to-archive');
    expect(files(await archivedOn(main, archive, 'main'))).toContain(`${archived}/notes.md`);

    squash('feature');
    expect(await onMain(archive)).toBe('to-archive');
    await write(work, `${active}/notes.md`, 'second\n');
    commitAll(work, 'later');
    expect(await onMain(archive)).toBe('to-archive');
  });

  it('may be a version of a branch that was merged into its own', async () => {
    git(work, 'switch', '-q', '-c', 'side');
    await write(work, `${active}/notes.md`, 'side\n');
    commitAll(work, 'side');
    git(work, 'switch', '-q', 'feature');
    git(work, 'merge', '-q', '--no-ff', '-s', 'ours', '-m', 'keeps its own', 'side');
    squash('side');

    expect(await onMain(await record())).toBe('to-archive');
  });

  it('is not archived over a change of somebody else, which a merge would carry on silently', async () => {
    squash('feature');
    const archive = await record();
    const ours = await commit(archive);
    await write(main, `${active}/notes.md`, 'theirs\n');
    commitAll(main, 'theirs');

    expect(await onMain(archive)).toBe('active-changed');
    git(main, 'merge', '-q', '--no-edit', ours);
    expect(await onMain(archive)).toBe('other-archive');
  });

  it('is not archived over an archive with other content', async () => {
    const archive = await record();
    await write(main, `${archived}/notes.md`, 'older\n');
    commitAll(main, 'older archive');

    expect(await onMain(archive)).toBe('other-archive');
  });
});

describe('the archive in the history of main', () => {
  const merges: Record<string, (head: string) => void> = {
    merge: (head) => git(main, 'merge', '-q', '--no-ff', '--no-edit', head),
    squash: (head) => squash(head),
    rebase: (head) => git(main, 'cherry-pick', head),
    'squash that a pull merged into own work': (head) => {
      git(main, 'switch', '-q', '-c', 'own');
      git(main, 'commit', '-q', '--allow-empty', '-m', 'own');
      git(main, 'switch', '-q', 'main');
      squash(head);
      git(main, 'switch', '-q', 'own');
      git(main, 'merge', '-q', '--no-edit', 'main');
      git(main, 'switch', '-q', '-C', 'main');
    },
  };

  it.each(Object.keys(merges))(
    'is found after a %s, also when it was edited later',
    async (kind) => {
      const since = squash('feature');
      const archive = await record();
      const sha = await commit(archive);
      await write(main, 'app.txt', 'two\n');
      const before = commitAll(main, 'moved');
      const find = () => findArchiveOnMain(main, archive, { main: idOf('main'), since });
      expect(await find()).toBeUndefined();

      merges[kind]!(sha);
      const found = await find();
      expect(found).toBe(idOf('main'));
      expect(await readArchiveOnMain(main, archive, { main: found!, head: idOf('feature') })).toBe(
        'archived',
      );
      expect(before).not.toBe(found);

      await write(main, `${archived}/notes.md`, 'edited\n');
      commitAll(main, 'edited archive');
      expect(await find()).toBe(found);
    },
  );

  it.each([
    [
      'the active folder was kept',
      () => {
        git(main, 'checkout', '-q', 'HEAD', '--', active);
      },
    ],
    [
      'everything of it was dropped',
      () => {
        git(main, 'read-tree', '-u', '--reset', 'HEAD');
      },
    ],
  ])('is not there when a merge by hand brought its commit and %s', async (_name, change) => {
    const since = squash('feature');
    const archive = await record();
    git(main, 'merge', '-q', '--no-ff', '--no-commit', await commit(archive));
    change();
    git(main, 'commit', '-q', '--allow-empty', '-m', 'by hand');

    expect(await findArchiveOnMain(main, archive, { main: idOf('main'), since })).toBeUndefined();
  });

  it('is not the one of an earlier closing', async () => {
    squash('feature');
    const archive = await record();
    git(main, 'merge', '-q', '--ff-only', await commit(archive));
    git(main, 'mv', archived, active);
    git(main, 'checkout', '-q', 'feature', '--', active);
    const reopened = commitAll(main, 'reopened');
    expect(await readArchiveOnMain(main, archive, { main: reopened, head: idOf('feature') })).toBe(
      'to-archive',
    );

    expect(
      await findArchiveOnMain(main, archive, { main: reopened, since: reopened }),
    ).toBeUndefined();
  });
});
