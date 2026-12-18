import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ATTR_SOURCE_MIN_GIT, supportsAttrSource } from '../../src/git/attr-source';
import { readSettingsKey } from '../../src/workflow/checkout-git/commit-changes/git';
import { readCommitManifest } from '../../src/workflow/checkout-git/commit-changes/manifest';
import { readCommitFilePatches } from '../../src/workflow/checkout-git/commit-changes/patches';

/**
 * The Git reads of an attempt commit's changes over one tiny repository: a root commit, then one
 * commit with every kind of change. Provenance is not part of these reads (it is checked before
 * them, `provenance.test.ts`).
 *
 * The reads need `git --attr-source` (Git 2.41 or newer); on an older Git the Engine refuses them
 * before reading (`git-version-unsupported`), so this file is skipped there.
 */
const supported = await supportsAttrSource(process.cwd());
if (!supported) {
  console.warn(
    `commit-changes.test.ts skipped: the reads need Git ${ATTR_SOURCE_MIN_GIT} or newer.`,
  );
}

const DIRECTORY = 'specs/active/demo';
/** No path hidden: the reads' own behaviour. */
const none = () => false;
let root = '';
let first = '';
let second = '';

const git = (args: readonly string[], input?: string): string =>
  execFileSync('git', [...args], { cwd: root, encoding: 'utf8', input }).trim();

async function write(path: string, content: string | Buffer): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
}

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-commit-changes-')));
  git(['init', '-q']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  git(['config', 'core.autocrlf', 'false']);
  await write('mod.txt', 'a\nb\nc\n');
  await write('del.txt', 'gone\n');
  await write('old name.txt', 'one\ntwo\nthree\nfour\n');
  await write('bin.dat', Buffer.from([0, 1, 2, 0]));
  await write('mode.sh', 'echo\n');
  await write('big.txt', 'x\n');
  await write('tc', 'plain\n');
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'root']);
  first = git(['rev-parse', 'HEAD']);

  await write('mod.txt', 'a\nB\nc\n');
  await rm(join(root, 'del.txt'));
  git(['mv', 'old name.txt', 'żółw new.txt']);
  await write('bin.dat', Buffer.from([0, 1, 2, 0, 4, 5]));
  await write('added.txt', 'new\n');
  await write(`${DIRECTORY}/specification.yaml`, 'id: demo\n');
  await write('big.txt', Array.from({ length: 40_000 }, (_, line) => `line ${line}\n`).join(''));
  git(['add', '-A']);
  git(['update-index', '--chmod=+x', 'mode.sh']);
  const target = git(['hash-object', '-w', '--stdin'], 'mod.txt');
  git(['update-index', '--add', '--cacheinfo', `120000,${target},link`]);
  // A type change: the file `tc` becomes a symbolic link.
  const linkTarget = git(['hash-object', '-w', '--stdin'], 'target');
  git(['update-index', '--cacheinfo', `120000,${linkTarget},tc`]);
  git(['commit', '-q', '-m', 'second']);
  second = git(['rev-parse', 'HEAD']);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
});

describe.skipIf(!supported)('readCommitManifest', () => {
  it('lists every change of a commit against its first parent', async () => {
    const manifest = await readCommitManifest(root, second, DIRECTORY, none);

    expect(manifest).toMatchObject({ sha: second, parent: first });
    expect(manifest.repository).toMatch(/^[0-9a-f]{32}$/u);
    expect(manifest.files.map((file) => [file.status, file.path, file.kind])).toEqual([
      ['A', 'added.txt', 'code'],
      ['M', 'big.txt', 'code'],
      ['M', 'bin.dat', 'code'],
      ['D', 'del.txt', 'code'],
      ['A', 'link', 'code'],
      ['M', 'mod.txt', 'code'],
      ['M', 'mode.sh', 'code'],
      ['A', `${DIRECTORY}/specification.yaml`, 'specflow-record'],
      ['T', 'tc', 'code'],
      ['R', 'żółw new.txt', 'code'],
    ]);
    const byPath = new Map(manifest.files.map((file) => [file.path, file]));
    expect(byPath.get('bin.dat')).toMatchObject({ binary: true, oldSize: 4, newSize: 6 });
    expect(byPath.get('link')).toMatchObject({
      object: 'symlink',
      newMode: '120000',
      symlink: { newTarget: 'mod.txt' },
    });
    expect(byPath.get('mode.sh')).toMatchObject({ oldMode: '100644', newMode: '100755' });
    expect(byPath.get('żółw new.txt')).toMatchObject({
      previousPath: 'old name.txt',
      additions: 0,
      deletions: 0,
    });
    expect(byPath.get('tc')).toMatchObject({
      object: 'symlink',
      oldMode: '100644',
      newMode: '120000',
      symlink: { newTarget: 'target' },
    });
    expect(manifest.totals.files).toBe(10);
  });

  it('compares a root commit with the empty tree, and refuses an unknown commit', async () => {
    const manifest = await readCommitManifest(root, first, DIRECTORY, none);
    expect(manifest.parent).toBeNull();
    expect(manifest.files.every((file) => file.status === 'A')).toBe(true);

    await expect(readCommitManifest(root, 'f'.repeat(40), DIRECTORY, none)).rejects.toMatchObject({
      code: 'COMMIT_NOT_FOUND',
    });
  });
});

describe.skipIf(!supported)('readCommitFilePatches', () => {
  it('reads a batch: a rename, a type change, a missing file and a large file in full', async () => {
    const readKey = await readSettingsKey(root);
    const batch = await readCommitFilePatches(
      root,
      second,
      {
        readKey,
        files: [
          { path: 'mod.txt' },
          { path: 'żółw new.txt', previousPath: 'old name.txt' },
          { path: 'żółw new.txt' },
          { path: 'big.txt' },
          { path: 'tc' },
          { path: 'unchanged-or-absent.txt' },
        ],
      },
      none,
    );

    expect(batch.files[0]).toMatchObject({ path: 'mod.txt', state: 'patch' });
    expect(batch.files[0]!.state === 'patch' && batch.files[0]!.patch).toContain('-b\n+B\n');
    expect(batch.files[1]).toMatchObject({ state: 'patch' });
    expect(batch.files[1]!.state === 'patch' && batch.files[1]!.patch).toContain(
      'rename from old name.txt',
    );
    // Named without its source, the renamed file reads as Git sees that path alone: created.
    expect(batch.files[2]).toMatchObject({ path: 'żółw new.txt', state: 'patch' });
    expect(batch.files[2]!.state === 'patch' && batch.files[2]!.patch).toContain('new file mode');
    expect(batch.files[3]).toMatchObject({ state: 'too-large', limit: 'threshold' });
    // The type change is one patch of Git's deletion and creation of the path.
    expect(batch.files[4]).toMatchObject({ path: 'tc', state: 'patch' });
    const typeChange = batch.files[4]!.state === 'patch' ? batch.files[4]!.patch : '';
    expect(typeChange).toContain('deleted file mode 100644');
    expect(typeChange).toContain('new file mode 120000');
    expect(batch.files[5]).toEqual({ path: 'unchanged-or-absent.txt', state: 'missing' });

    const full = await readCommitFilePatches(
      root,
      second,
      {
        readKey,
        files: [{ path: 'big.txt' }],
        full: true,
      },
      none,
    );
    expect(full.files[0]).toMatchObject({ path: 'big.txt', state: 'patch' });

    await expect(
      readCommitFilePatches(root, 'f'.repeat(40), { readKey, files: [{ path: 'mod.txt' }] }, none),
    ).rejects.toMatchObject({ code: 'COMMIT_NOT_FOUND' });
    // About fifteen Git processes: about 6 s on Windows, like the reads below.
  }, 60_000);

  it('reads the patch of a path containing a backslash, made outside Windows', async () => {
    // Built from objects (no checkout can hold `a\b.txt` on Windows): `a\b.txt` and `a/b.txt`.
    const blob = (content: string) => git(['hash-object', '-w', '--stdin'], content);
    const tree = (backslash: string, slash: string) => {
      const folder = git(['mktree'], `100644 blob ${blob(slash)}\tb.txt\n`);

      return git(
        ['mktree'],
        `100644 blob ${blob(backslash)}\ta\\b.txt\n040000 tree ${folder}\ta\n`,
      );
    };

    const before = git(['commit-tree', tree('one\n', 'same\n'), '-m', 'before']);
    const after = git(['commit-tree', tree('two\n', 'same\n'), '-p', before, '-m', 'after']);

    const manifest = await readCommitManifest(root, after, DIRECTORY, none);
    expect(manifest.files.map((file) => file.path)).toEqual(['a\\b.txt']);
    const batch = await readCommitFilePatches(
      root,
      after,
      {
        readKey: await readSettingsKey(root),
        files: [{ path: 'a\\b.txt' }, { path: 'a/b.txt' }],
      },
      none,
    );
    expect(batch.files[0]).toMatchObject({ path: 'a\\b.txt', state: 'patch' });
    expect(batch.files[0]!.state === 'patch' && batch.files[0]!.patch).toContain('+two');
    expect(batch.files[1]).toEqual({ path: 'a/b.txt', state: 'missing' });
    // A dozen Git processes: about 5 s on Windows, like the reads below.
  }, 60_000);
});

describe.skipIf(!supported)('hidden files', () => {
  // The paths the Runtime's exclusions would name; which rules name them is the Runtime's test.
  const HIDDEN = new Set(['.env', '.env.local', 'old.pem', 'id_rsa']);
  const isHidden = (path: string) => HIDDEN.has(path);

  it('lists a file hidden on either path without its details and never answers its patch', async () => {
    // Built from objects: `.env` → `src/b.ts` and `src/a.ts` → `.env.local` (renames, same
    // content), `old.pem` deleted, `id_rsa` added, `keep.txt` modified.
    const blob = (content: string) => git(['hash-object', '-w', '--stdin'], content);
    const tree = (files: Record<string, string>, src: Record<string, string>) => {
      const folder = git(
        ['mktree'],
        Object.entries(src)
          .map(([name, content]) => `100644 blob ${blob(content)}\t${name}\n`)
          .join(''),
      );

      return git(
        ['mktree'],
        Object.entries(files)
          .map(([name, content]) => `100644 blob ${blob(content)}\t${name}\n`)
          .join('') + `040000 tree ${folder}\tsrc\n`,
      );
    };

    const before = git([
      'commit-tree',
      tree({ '.env': 'TOKEN=one\n', 'old.pem': 'KEY\n', 'keep.txt': 'one\n' }, { 'a.ts': 'A=1\n' }),
      '-m',
      'before',
    ]);
    const after = git([
      'commit-tree',
      tree(
        { '.env.local': 'A=1\n', id_rsa: 'PRIVATE\n', 'keep.txt': 'two\n' },
        { 'b.ts': 'TOKEN=one\n' },
      ),
      '-p',
      before,
      '-m',
      'after',
    ]);

    const manifest = await readCommitManifest(root, after, DIRECTORY, isHidden);
    expect(manifest.files).toEqual([
      {
        path: '.env.local',
        previousPath: 'src/a.ts',
        status: 'R',
        additions: 0,
        deletions: 0,
        binary: false,
        object: 'file',
        kind: 'code',
        hidden: true,
      },
      {
        path: 'id_rsa',
        status: 'A',
        additions: 0,
        deletions: 0,
        binary: false,
        object: 'file',
        kind: 'code',
        hidden: true,
      },
      expect.objectContaining({ path: 'keep.txt', status: 'M', additions: 1, deletions: 1 }),
      {
        path: 'old.pem',
        status: 'D',
        additions: 0,
        deletions: 0,
        binary: false,
        object: 'file',
        kind: 'code',
        hidden: true,
      },
      {
        path: 'src/b.ts',
        previousPath: '.env',
        status: 'R',
        additions: 0,
        deletions: 0,
        binary: false,
        object: 'file',
        kind: 'code',
        hidden: true,
      },
    ]);
    expect(manifest.files[2]).not.toHaveProperty('hidden');
    expect(manifest.totals).toEqual({ files: 5, additions: 1, deletions: 1 });

    // Every path of a hidden file, named with or without its pair, reads as an unknown file does.
    const readKey = await readSettingsKey(root);
    const named = [
      { path: '.env.local', previousPath: 'src/a.ts' },
      { path: '.env.local' },
      { path: 'src/a.ts' },
      { path: 'src/b.ts', previousPath: '.env' },
      { path: '.env' },
      { path: 'old.pem' },
      { path: 'id_rsa' },
      { path: 'absent.txt' },
    ];
    const batch = await readCommitFilePatches(root, after, { readKey, files: named }, isHidden);
    expect(batch.files).toEqual(named.map(({ path }) => ({ path, state: 'missing' })));

    const alone = await readCommitFilePatches(
      root,
      after,
      { readKey, files: [{ path: 'src/b.ts' }, { path: 'keep.txt' }] },
      isHidden,
    );
    expect(alone.files[0]).toEqual({ path: 'src/b.ts', state: 'missing' });
    expect(alone.files[1]).toMatchObject({ path: 'keep.txt', state: 'patch' });
    expect(alone.files[1]!.state === 'patch' && alone.files[1]!.patch).toContain('-one\n+two\n');

    const full = await readCommitFilePatches(
      root,
      after,
      { readKey, files: [{ path: '.env' }], full: true },
      isHidden,
    );
    expect(full.files).toEqual([{ path: '.env', state: 'missing' }]);
  }, 60_000);
});

describe.skipIf(!supported)('attributes and local settings', () => {
  it("reads a commit the same in any checkout state, with the attributes of the commit's tree", async () => {
    const before = await read(second);
    expect(modOf(before.manifest)).toMatchObject({
      binary: false,
      additions: 1,
      deletions: 1,
    });

    // Attributes of the checkout (staged, then in the working tree) and of the user's config.
    await write('.gitattributes', '*.txt -diff\n');
    git(['add', '.gitattributes']);
    await write('.gitattributes', '*.txt binary\n');
    await write('.git/user-attributes', '*.txt -diff\n');
    git(['config', 'core.attributesFile', join(root, '.git/user-attributes')]);
    try {
      expect(await read(second)).toEqual(before);

      // Attributes the commit itself declares apply to it.
      await write('mod.txt', 'a\nB\nC\n');
      git(['commit', '-q', '-m', 'third', '--', '.gitattributes', 'mod.txt']);
      const third = await readCommitManifest(root, git(['rev-parse', 'HEAD']), DIRECTORY, none);
      expect(third.files.find((file) => file.path === 'mod.txt')).toMatchObject({ binary: true });
    } finally {
      git(['config', '--unset', 'core.attributesFile']);
      await rm(join(root, '.git/user-attributes'), { force: true });
    }
    // Five reads and a commit: about 20 Git processes, several seconds on a Windows host.
  }, 60_000);

  it('gives a new read key when info/attributes or a diff driver setting changes', async () => {
    const info = join(root, '.git/info/attributes');
    const before = await read(second);
    expect(modOf(before.manifest)).toMatchObject({ binary: false });

    try {
      // `$GIT_DIR/info/attributes`: Git has no option to skip it.
      await write('.git/info/attributes', 'mod.txt diff=demo\n');
      const named = await read(second);
      expect(named.manifest.readKey).not.toBe(before.manifest.readKey);
      await expectStale(before.manifest.readKey);

      // A setting of the driver an attribute names.
      git(['config', 'diff.demo.binary', 'true']);
      const binary = await read(second);
      expect(modOf(binary.manifest)).toMatchObject({ binary: true, additions: 0 });
      expect(binary.manifest.readKey).not.toBe(named.manifest.readKey);
      await expectStale(named.manifest.readKey);
    } finally {
      git(['config', '--unset', 'diff.demo.binary']);
      await rm(info, { force: true });
    }

    // Back to the settings of the first read: its key, and its answers.
    expect(await read(second)).toEqual(before);
  }, 60_000);
});

/** The manifest of `sha` and the patch of `mod.txt` read with the manifest's key. */
async function read(sha: string) {
  const manifest = await readCommitManifest(root, sha, DIRECTORY, none);
  const patches = await readCommitFilePatches(
    root,
    sha,
    {
      readKey: manifest.readKey,
      files: [{ path: 'mod.txt' }],
    },
    none,
  );

  return { manifest, patches };
}

function modOf(manifest: Awaited<ReturnType<typeof readCommitManifest>>) {
  return manifest.files.find((file) => file.path === 'mod.txt');
}

async function expectStale(readKey: string): Promise<void> {
  await expect(
    readCommitFilePatches(root, second, { readKey, files: [{ path: 'mod.txt' }] }, none),
  ).rejects.toMatchObject({ code: 'COMMIT_READ_STALE' });
}
