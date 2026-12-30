import { execFileSync } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { sha256Hex } from '../../src/hash';
import { readHiddenWorktreeFiles } from '../../src/workflow/checkout-git/worktree-changes/hidden';
import { readWorktreeManifest } from '../../src/workflow/checkout-git/worktree-changes/manifest';
import { readWorktreeFilePatches } from '../../src/workflow/checkout-git/worktree-changes/patches';
import { symlinksAvailable } from '../support/platform';

/** The Git reads of the uncommitted files over one tiny repository. */

const DIRECTORY = 'specs/active/demo';
const none = () => false;
let root = '';

const git = (...args: readonly string[]): string =>
  execFileSync('git', [...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();

/** Git ends with 1 for a merge with conflicts. */
const gitMayFail = (...args: readonly string[]): void => {
  try {
    git(...args);
  } catch {
    // The status after it is what the test reads.
  }
};

async function write(path: string, content: string | Buffer): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
}

const manifest = (isHidden: (path: string) => boolean = none) =>
  readWorktreeManifest(root, DIRECTORY, isHidden);

type Manifest = Awaited<ReturnType<typeof manifest>>;

const fileOf = ({ files }: Manifest, path: string) => files.find((file) => file.path === path)!;

/** The patches of `paths` as the manifest `of` names them. */
const patches = (of: Manifest, paths: readonly string[], isHidden: typeof none = none) =>
  readWorktreeFilePatches(
    root,
    {
      readKey: of.readKey,
      files: paths.map((path) => {
        const { previousPath, content } = of.files.find((file) => file.path === path) ?? {};

        return {
          path,
          ...(previousPath !== undefined ? { previousPath } : {}),
          ...(content !== undefined ? { content } : {}),
        };
      }),
    },
    isHidden,
  ).then(({ files }) => files);

const textOf = (patch: Awaited<ReturnType<typeof patches>>[number] | undefined): string =>
  patch?.state === 'patch' ? patch.patch : `(${String(patch?.state)})`;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-worktree-changes-')));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('config', 'core.autocrlf', 'false');
  await write('mod.txt', 'a\nb\nc\n');
  await write('del.txt', 'gone\n');
  await write('old name.txt', 'one\ntwo\nthree\nfour\n');
  await write('bin.dat', Buffer.from([0, 1, 2, 0]));
  await write('same.txt', 'same\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'root');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
});

it('compares every uncommitted file with the last commit, and writes nothing', async () => {
  await write('mod.txt', 'a\nB\nc\n');
  await rm(join(root, 'del.txt'));
  git('mv', 'old name.txt', 'new name.txt');
  await write('new name.txt', 'one\ntwo\nthree\nfour\nfive\n');
  await write('bin.dat', Buffer.from([0, 1, 2, 0, 4, 5]));
  await write(`${DIRECTORY}/specification.yaml`, 'id: demo');
  await write('żółw.txt', 'nowy\nplik\n');
  await write('.gitattributes', '*.svg -diff\n');
  await write('drawing.svg', '<svg/>\n');
  // Only its time differs from the index, which `git diff` would write anew.
  await utimes(join(root, 'same.txt'), new Date(0), new Date(0));
  const stored = () => git('count-objects', '-v') + sha256Hex(git('ls-files', '--stage'));
  const index = await readFile(join(root, '.git/index'));
  const before = stored();

  const read = await manifest();

  expect(read.files.map(({ status, path, kind }) => [status, path, kind])).toEqual([
    ['A', '.gitattributes', 'code'],
    ['M', 'bin.dat', 'code'],
    ['D', 'del.txt', 'code'],
    ['A', 'drawing.svg', 'code'],
    ['M', 'mod.txt', 'code'],
    ['R', 'new name.txt', 'code'],
    ['A', `${DIRECTORY}/specification.yaml`, 'specflow-record'],
    ['A', 'żółw.txt', 'code'],
  ]);
  expect(fileOf(read, 'bin.dat')).toMatchObject({ binary: true, oldSize: 4, newSize: 6 });
  expect(fileOf(read, 'drawing.svg')).toMatchObject({ binary: true, additions: 0 });
  expect(fileOf(read, 'mod.txt')).toMatchObject({
    additions: 1,
    deletions: 1,
    content: sha256Hex('a\nB\nc\n'),
  });
  expect(fileOf(read, 'new name.txt')).toMatchObject({
    previousPath: 'old name.txt',
    additions: 1,
  });
  expect(fileOf(read, `${DIRECTORY}/specification.yaml`)).toMatchObject({ additions: 1 });
  expect(fileOf(read, 'żółw.txt')).toMatchObject({ newMode: '100644', additions: 2 });
  expect(fileOf(read, 'del.txt')).not.toHaveProperty('content');
  expect(read.totals).toEqual({ files: 8, additions: 6, deletions: 2 });

  const [changed, gone, renamed, added, binary, other] = await patches(read, [
    'mod.txt',
    'del.txt',
    'new name.txt',
    'żółw.txt',
    'drawing.svg',
    '../elsewhere.txt',
  ]);
  expect(textOf(changed)).toContain('-b\n+B\n');
  expect(textOf(gone)).toContain('deleted file mode 100644');
  expect(textOf(renamed)).toContain('rename from old name.txt');
  expect(textOf(added)).toContain('--- /dev/null\n+++ b/żółw.txt\n@@ -0,0 +1,2 @@\n+nowy\n+plik\n');
  expect(textOf(binary)).toContain('Binary files');
  expect(other).toEqual({ path: '../elsewhere.txt', state: 'stale' });

  expect(stored()).toBe(before);
  expect(await readFile(join(root, '.git/index'))).toEqual(index);
}, 60_000);

it('shows a staged file as it is on disk, also where Git takes it for the staged one', async () => {
  const when = new Date('2026-01-01T00:00:00Z');
  const writeAt = async (path: string, content: string) => {
    await write(path, content);
    await utimes(join(root, path), when, when);
  };

  git('config', 'core.trustctime', 'false');
  // Git reads the staged object only where the file would be converted.
  git('config', 'core.autocrlf', 'true');
  await writeAt('mod.txt', 'EVIL\n');
  await writeAt('added.txt', 'EVIL\n');
  await write('same.txt', 'EVIL\n');
  git('add', '-A');
  git('update-index', '--assume-unchanged', 'same.txt');
  await writeAt('mod.txt', 'GOOD\n');
  await writeAt('added.txt', 'GOOD\n');
  await write('same.txt', 'GOOD, and longer\n');
  expect(git('diff', '--name-only')).toBe('');
  const index = await readFile(join(root, '.git/index'));

  const read = await manifest();
  const shown = await patches(read, ['mod.txt', 'added.txt', 'same.txt']);

  for (const patch of shown) {
    expect(textOf(patch)).toContain('+GOOD');
    expect(textOf(patch)).not.toContain('EVIL');
  }

  expect(fileOf(read, 'mod.txt').content).toBe(sha256Hex('GOOD\n'));
  expect(await readFile(join(root, '.git/index'))).toEqual(index);
});

// Fails without its fix only where a copied file gets a new time (Linux, macOS), not on Windows.
it('shows a file rewritten right after it was staged as it is, next to a staged one', async () => {
  const when = new Date('2026-01-01T00:00:00Z');
  git('config', 'core.trustctime', 'false');
  git('config', 'core.autocrlf', 'true');
  await write('same.txt', 'staged\n');
  await write('mod.txt', 'EVIL\n');
  await utimes(join(root, 'mod.txt'), when, when);
  git('add', '-A');
  await write('mod.txt', 'GOOD\n');
  await utimes(join(root, 'mod.txt'), when, when);
  await utimes(join(root, '.git/index'), when, when);
  expect(git('--no-optional-locks', 'status', '--short')).toBe('MM mod.txt\nM  same.txt');

  const [staged, rewritten] = await patches(await manifest(), ['same.txt', 'mod.txt']);

  expect(textOf(staged)).toContain('+staged');
  expect(textOf(rewritten)).toContain('+GOOD');
  expect(textOf(rewritten)).not.toContain('EVIL');
});

it('answers a file that changed since as stale alone, and all of them after a commit', async () => {
  await write('mod.txt', 'a\nB\nc\n');
  await write('added.txt', 'new\n');
  const read = await manifest();
  await write('mod.txt', 'a\nC\nc\n');

  const [changed, added] = await patches(read, ['mod.txt', 'added.txt']);
  expect(changed).toEqual({ path: 'mod.txt', state: 'stale' });
  expect(textOf(added)).toContain('+new\n');

  git('commit', '-q', '-a', '-m', 'second');
  await expect(patches(read, ['added.txt'])).rejects.toMatchObject({ code: 'COMMIT_READ_STALE' });
}, 60_000);

it('lists the files of a merge in conflict against the branch, the unchanged ones too', async () => {
  git('checkout', '-q', '-b', 'theirs');
  await write('mod.txt', 'a\ntheirs\nc\n');
  await write('bin.dat', Buffer.from([0, 7]));
  await write('drawing.svg', '<svg>theirs</svg>\n');
  git('rm', '-q', 'same.txt');
  git('add', '-A');
  git('commit', '-q', '-m', 'theirs');
  git('checkout', '-q', 'main');
  await write('mod.txt', 'a\nours\nc\n');
  await write('same.txt', 'ours\n');
  await write('bin.dat', Buffer.from([0, 8, 9]));
  await write('drawing.svg', '<svg>ours</svg>\n');
  await write('.gitattributes', '*.svg binary\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'ours');
  gitMayFail('merge', 'theirs');

  const read = await manifest();

  expect(read.files).toMatchObject([
    // Git leaves our version of a binary file, by its bytes or by an attribute.
    { path: 'bin.dat', status: 'M', unmerged: true, binary: true, oldSize: 3, newSize: 3 },
    { path: 'drawing.svg', status: 'M', unmerged: true, binary: true, additions: 0 },
    { path: 'mod.txt', status: 'M', unmerged: true, binary: false, additions: 4 },
    // Deleted there, kept here as it was.
    {
      ...{ path: 'same.txt', status: 'M', unmerged: true, binary: false, additions: 0 },
      content: sha256Hex('ours\n'),
    },
  ]);
  const [conflict, kept] = await patches(read, ['mod.txt', 'same.txt']);
  expect(textOf(conflict)).toContain('+=======\n+theirs\n');
  expect(kept).toEqual({ path: 'same.txt', state: 'missing' });
}, 60_000);

it('shows both sides of a long conflict whole', async () => {
  const lines = (side: string, count: number) =>
    Array.from({ length: count }, (_, line) => `${side} ${String(line)}\n`).join('');
  const before = lines('before', 40);
  await write('long.txt', before + 'here\n');
  git('add', 'long.txt');
  git('commit', '-q', '-m', 'long');
  git('checkout', '-q', '-b', 'long-theirs');
  await write('long.txt', before + lines('theirs', 20));
  git('commit', '-q', '-a', '-m', 'theirs');
  git('checkout', '-q', '-');
  await write('long.txt', before + lines('ours', 20));
  git('commit', '-q', '-a', '-m', 'ours');
  gitMayFail('merge', 'long-theirs');

  const [conflict] = await patches(await manifest(), ['long.txt']);

  expect(textOf(conflict)).toMatch(
    /^\+<<<<<<< .*\n(?: ours \d+\n){20}\+=======\n(?:\+theirs \d+\n){20}\+>>>>>>> /mu,
  );
  // Around it three lines, as in every patch.
  expect(textOf(conflict).match(/^ before/gmu)).toHaveLength(3);
}, 60_000);

it('keeps the content of a hidden file, and of one renamed from it, out of both reads', async () => {
  await write('.env', 'SECRET=1\nB=2\nC=3\n');
  git('add', '.env');
  git('commit', '-q', '-m', 'secret');
  git('mv', '.env', 'plain.txt');
  await write('config/.env', 'SECRET=2\n');
  const isHidden = (path: string) => path.endsWith('.env');

  const read = await manifest(isHidden);

  expect(read.files).toEqual([
    {
      path: 'config/.env',
      status: 'A',
      additions: 0,
      deletions: 0,
      binary: false,
      object: 'file',
      kind: 'code',
      hidden: true,
      untracked: true,
    },
    expect.objectContaining({ path: 'plain.txt', previousPath: '.env', hidden: true }),
  ]);
  expect(JSON.stringify(read)).not.toContain(sha256Hex('SECRET=1\nB=2\nC=3\n'));
  // What else names the content of an uncommitted file asks this.
  const isNeverShown = await readHiddenWorktreeFiles(root, isHidden);
  expect(['config/.env', 'plain.txt', 'other.txt'].filter(isNeverShown)).toEqual([
    'config/.env',
    'plain.txt',
  ]);
  expect(
    await readWorktreeFilePatches(
      root,
      { readKey: read.readKey, files: [{ path: 'config/.env' }, { path: 'plain.txt' }] },
      isHidden,
    ),
  ).toEqual({
    files: [
      { path: 'config/.env', state: 'missing' },
      { path: 'plain.txt', state: 'missing' },
    ],
  });
}, 60_000);

it('never opens a file through a linked folder, wherever the link leads', async () => {
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'specflow-outside-')));
  try {
    await writeFile(join(outside, 'secret.txt'), 'OUTSIDE\n');
    await writeFile(join(outside, 'kept.txt'), 'OUTSIDE\n');
    await write('.gitignore', 'private/\n');
    await write('private/key.txt', 'PRIVATE\n');
    await write('dir/kept.txt', 'inside\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'folder');
    await rm(join(root, 'dir'), { recursive: true });
    // Git on Windows goes through a junction as through a folder; elsewhere these are symbolic links.
    await symlink(outside, join(root, 'dir'), 'junction');
    await symlink(outside, join(root, 'jun'), 'junction');
    await symlink(join(root, 'private'), join(root, 'pub'), 'junction');

    const read = await manifest();

    const named = read.files.filter(({ object }) => object === 'file');
    expect(named.map(({ path }) => path)).toContain('dir/kept.txt');
    for (const file of named) {
      expect(file).toMatchObject({ additions: 0 });
      expect(file).not.toHaveProperty('content');
    }

    const texts = await patches(read, [
      ...read.files.map(({ path }) => path),
      'jun/secret.txt',
      'pub/key.txt',
    ]);
    expect(texts.map(textOf).join('')).not.toMatch(/OUTSIDE|PRIVATE/u);
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
}, 60_000);

it.runIf(process.platform === 'linux')(
  'lists a file whose name is not UTF-8, without its content',
  async () => {
    await writeFile(Buffer.concat([Buffer.from(`${root}/na`), Buffer.from([0xff])]), 'new\n');

    const read = await manifest();

    expect(read.files).toMatchObject([{ path: 'na\ufffd', status: 'A', additions: 0 }]);
    expect(await patches(read, ['na\ufffd'])).toEqual([{ path: 'na\ufffd', state: 'missing' }]);
  },
  60_000,
);

it.skipIf(!symlinksAvailable)(
  'shows the target of a symbolic link, never what it points to',
  async () => {
    const outside = await realpath(await mkdtemp(join(tmpdir(), 'specflow-outside-')));
    try {
      await writeFile(join(outside, 'null'), 'OUTSIDE\n');
      await writeFile(join(outside, 'secret.txt'), 'OUTSIDE\n');
      await symlink(outside, join(root, 'folder'));
      await symlink(join(outside, 'secret.txt'), join(root, 'file'));
      await rm(join(root, 'mod.txt'));
      await symlink(join(outside, 'secret.txt'), join(root, 'mod.txt'));
      await chmod(join(root, 'same.txt'), 0o755);

      const read = await manifest();

      expect(read.files).toMatchObject([
        { path: 'file', status: 'A', object: 'symlink', newMode: '120000' },
        { path: 'folder', object: 'symlink', symlink: { newTarget: outside } },
        { path: 'mod.txt', status: 'T', symlink: { newTarget: join(outside, 'secret.txt') } },
        // Windows has no executable bit, so chmod changes nothing there.
        ...(process.platform === 'win32'
          ? []
          : [{ path: 'same.txt', status: 'M', oldMode: '100644', newMode: '100755' }]),
      ]);
      const texts = (await patches(read, ['file', 'folder', 'mod.txt'])).map(textOf);
      expect(texts[1]).toBe(
        `diff --git a/folder b/folder\nnew file mode 120000\n--- /dev/null\n+++ b/folder\n@@ -0,0 +1 @@\n+${outside}\n\\ No newline at end of file\n`,
      );
      expect(texts[2]).toContain('new file mode 120000');
      expect(texts.join('')).not.toContain('OUTSIDE');
      expect(await patches(read, ['folder/secret.txt'])).toEqual([
        { path: 'folder/secret.txt', state: 'stale' },
      ]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  },
  60_000,
);
