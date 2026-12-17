import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readCommitManifest } from '../../src/workflow/checkout-git/commit-changes/manifest';
import { readCommitFilePatches } from '../../src/workflow/checkout-git/commit-changes/patches';

/**
 * The Git reads of an attempt commit's changes over one tiny repository: a root commit, then one
 * commit with every kind of change. Provenance is not part of these reads (it is checked before
 * them, `provenance.test.ts`).
 */
const DIRECTORY = 'specs/active/demo';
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
  git(['commit', '-q', '-m', 'second']);
  second = git(['rev-parse', 'HEAD']);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
});

describe('readCommitManifest', () => {
  it('lists every change of a commit against its first parent', async () => {
    const manifest = await readCommitManifest(root, second, DIRECTORY);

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
    expect(manifest.totals.files).toBe(9);
  });

  it('compares a root commit with the empty tree, and refuses an unknown commit', async () => {
    const manifest = await readCommitManifest(root, first, DIRECTORY);
    expect(manifest.parent).toBeNull();
    expect(manifest.files.every((file) => file.status === 'A')).toBe(true);

    await expect(readCommitManifest(root, 'f'.repeat(40), DIRECTORY)).rejects.toMatchObject({
      code: 'COMMIT_NOT_FOUND',
    });
  });
});

describe('readCommitFilePatches', () => {
  it('reads a batch, a rename, a missing file and a large file in full', async () => {
    const batch = await readCommitFilePatches(root, second, {
      files: [
        { path: 'mod.txt' },
        { path: 'żółw new.txt', previousPath: 'old name.txt' },
        { path: 'żółw new.txt' },
        { path: 'big.txt' },
      ],
    });

    expect(batch.files[0]).toMatchObject({ path: 'mod.txt', state: 'patch' });
    expect(batch.files[0]!.state === 'patch' && batch.files[0]!.patch).toContain('-b\n+B\n');
    expect(batch.files[1]).toMatchObject({ state: 'patch' });
    expect(batch.files[1]!.state === 'patch' && batch.files[1]!.patch).toContain(
      'rename from old name.txt',
    );
    expect(batch.files[2]).toEqual({ path: 'żółw new.txt', state: 'missing' });
    expect(batch.files[3]).toMatchObject({ state: 'too-large', limit: 'threshold' });

    const full = await readCommitFilePatches(root, second, {
      files: [{ path: 'big.txt' }],
      full: true,
    });
    expect(full.files[0]).toMatchObject({ path: 'big.txt', state: 'patch' });

    await expect(
      readCommitFilePatches(root, 'f'.repeat(40), { files: [{ path: 'mod.txt' }] }),
    ).rejects.toMatchObject({ code: 'COMMIT_NOT_FOUND' });
  });
});
