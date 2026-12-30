import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { preserveFiles } from './preserve';

const copyFile = vi.hoisted(() => vi.fn<(from: string, to: string) => Promise<void>>());
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  copyFile.mockImplementation(original.copyFile);

  return { ...original, copyFile };
});

let base: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'preserve-'));
});
afterEach(() => rm(base, { recursive: true, force: true }));

const write = async (path: string, content: string) => {
  await mkdir(dirname(join(base, path)), { recursive: true });
  await writeFile(join(base, path), content);
};

const read = (path: string) => readFile(join(base, 'closed', path), 'utf8');
const preserve = (remove: readonly string[] = []) =>
  preserveFiles({
    root: join(base, 'work'),
    destination: join(base, 'closed'),
    copy: ['.nevo/local/scratch'],
    remove,
    chosen: ['report.md'],
    operationId: '1a2b3c4d-0000-4000-8000-000000000000',
  });

describe('copying the kept files of a worktree', () => {
  beforeEach(async () => {
    await write('work/.nevo/local/scratch/deep/note.md', 'note');
    await write('work/report.md', 'report');
  });

  it('keeps the places of the files and changes nothing when it runs again', async () => {
    expect(await preserve()).toBe(false);
    expect(await preserve()).toBe(true);

    expect(await read('scratch/deep/note.md')).toBe('note');
    expect(await read('files/report.md')).toBe('report');
    expect(await readdir(join(base, 'closed/files'))).toEqual(['report.md']);
  });

  it('leaves out exactly what is removed of a copied folder', async () => {
    await write('work/.nevo/local/scratch/app/bin/app.dll', 'binary');
    await write('work/.nevo/local/scratch/app/other/bin/kept.txt', 'appeared later');
    await write('work/.nevo/local/scratch/app/binary.md', 'text');
    const remove = ['.nevo/local/scratch/app/bin/'];

    expect(await preserve(remove)).toBe(false);
    expect(await preserve(remove)).toBe(true);
    expect((await readdir(join(base, 'closed/scratch/app'))).sort()).toEqual([
      'binary.md',
      'other',
    ]);
    expect(await read('scratch/app/other/bin/kept.txt')).toBe('appeared later');
  });

  it('never replaces another file with the same name', async () => {
    await write('closed/files/report.md', 'an earlier Close');
    await write('closed/files/report.1a2b3c4d.md', 'another one');
    await preserve();
    await preserve();

    expect(await read('files/report.md')).toBe('an earlier Close');
    expect(await read('files/report.1a2b3c4d.md')).toBe('another one');
    expect(await read('files/report.1a2b3c4d-2.md')).toBe('report');
    expect(await readdir(join(base, 'closed/files'))).toHaveLength(3);
  });

  it('fails when a copy differs from its original, without leaving the copy', async () => {
    copyFile.mockImplementationOnce((_from, to) => writeFile(to, 'torn'));

    await expect(preserve()).rejects.toThrow('differs');
    await preserve();
    expect(await read('scratch/deep/note.md')).toBe('note');
    expect(await readdir(join(base, 'closed/scratch/deep'))).toEqual(['note.md']);
  });

  it('notes where a link points and copies nothing from behind it', async () => {
    await write('outside/secret.txt', 'outside');
    await symlink(join(base, 'outside'), join(base, 'work/.nevo/local/scratch/linked'), 'junction');
    await preserve();

    expect((await readdir(join(base, 'closed/scratch'))).sort()).toEqual([
      'deep',
      'linked.link.txt',
    ]);
    expect(await read('scratch/linked.link.txt')).toContain('outside');
  });
});
