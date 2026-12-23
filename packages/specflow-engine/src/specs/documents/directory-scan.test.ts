import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { countArchiveInventory, listSpecificationFiles } from './directory-scan';
import { isUnaddressable } from '../document-rules/document-paths';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function spec(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'directory-scan-'));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, ...path.split('/'));
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, content);
  }

  return dir;
}

describe('listSpecificationFiles', () => {
  it('lists regular files in code-unit order and leaves hidden entries out', async () => {
    const dir = await spec({
      'specification.yaml': 'x',
      'overview.md': 'x',
      'B.md': 'x',
      'a/z.md': 'x',
      'a/.hidden.md': 'x',
      '.git/config': 'x',
      '.secret/inner.md': 'x',
    });
    const listed = await listSpecificationFiles(dir);
    expect(listed.paths).toEqual(['B.md', 'a/z.md', 'overview.md', 'specification.yaml']);
    expect(listed.truncated).toBe(false);
    expect(listed.unaddressable).toEqual([]);
  });

  it('descends eight folder levels and reports the ninth as truncation', async () => {
    const eight = Array.from({ length: 8 }, (_, index) => 'd' + index).join('/');
    const dir = await spec({ [eight + '/deep.md']: 'x', 'top.md': 'x' });
    expect((await listSpecificationFiles(dir)).truncated).toBe(false);
    expect((await listSpecificationFiles(dir)).paths).toContain(eight + '/deep.md');

    const nine = await spec({ [eight + '/d8/too-deep.md']: 'x', 'top.md': 'x' });
    const listed = await listSpecificationFiles(nine);
    expect(listed.truncated).toBe(true);
    expect(listed.paths).not.toContain(eight + '/d8/too-deep.md');
  });
});

describe('countArchiveInventory', () => {
  it('counts hidden files and the manifest like Close archive and reports no limit for a small tree', async () => {
    const dir = await spec({
      'specification.yaml': 'x',
      'overview.md': 'x',
      '.hidden': 'x',
      'a/.also/inner.md': 'x',
    });
    const count = await countArchiveInventory(dir);
    expect(count).toMatchObject({ files: 4, bounded: false, skippedCount: 0, exceeded: false });
  });
});

describe('countArchiveInventory and history files', () => {
  it('leaves the notes and run entries of the Specification out, and counts such folders elsewhere', async () => {
    const dir = await spec({
      'specification.yaml': 'x',
      '.execution/specification.yaml': 'x',
      '.execution/notes/one.yaml': 'x',
      '.execution/notes/one.two.yaml': 'x',
      '.execution/history/specification/000001.yaml': 'x',
      '.execution/history/tasks/api/000001.yaml': 'x',
      'notes/mine.md': 'x',
      'history/mine.md': 'x',
    });
    expect((await countArchiveInventory(dir)).files).toBe(4);
  });
});

describe('isUnaddressable', () => {
  const char = (code: number): string => String.fromCodePoint(code);
  it.each([
    ['a control character', 'a' + char(1) + 'b'],
    ['DEL', 'a' + char(0x7f) + 'b'],
    ['a C1 control', 'a' + char(0x85) + 'b'],
    ['a bidi override', 'doc' + char(0x202e) + 'fdp.md'],
    ['a bidi isolate', 'a' + char(0x2066) + 'b'],
    ['a zero-width space', 'a' + char(0x200b) + 'b'],
    ['a zero-width joiner', 'a' + char(0x200d) + 'b'],
    ['a byte order mark', char(0xfeff) + 'a.md'],
    ['U+2028', 'a' + char(0x2028) + 'b'],
    ['U+2029', 'a' + char(0x2029) + 'b'],
    ['a backslash', 'a' + String.fromCharCode(0x5c) + 'b'],
    ['U+FFFD', 'a' + char(0xfffd) + 'b'],
  ])('flags %s', (_name, name) => {
    expect(isUnaddressable(name)).toBe(true);
  });

  it.each(['plain.md', 'zażółć gęślą.md', 'a b.md', '日本語.txt', 'x-y_z.v2.md'])(
    'accepts %s',
    (name) => {
      expect(isUnaddressable(name)).toBe(false);
    },
  );
});

describe('an unreadable Specification directory', () => {
  it('is an unavailable source for both walks, not an internal error', async () => {
    const missing = join(tmpdir(), 'directory-scan-does-not-exist-' + String(Date.now()));
    await expect(listSpecificationFiles(missing)).rejects.toMatchObject({
      code: 'SPEC_SOURCE_UNAVAILABLE',
    });
    await expect(countArchiveInventory(missing)).rejects.toMatchObject({
      code: 'SPEC_SOURCE_UNAVAILABLE',
    });
  });
});
