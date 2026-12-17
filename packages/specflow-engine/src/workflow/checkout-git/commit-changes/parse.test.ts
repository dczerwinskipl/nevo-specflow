import { describe, expect, it } from 'vitest';

import {
  parseBlobContents,
  parseCommitObject,
  parseDiffTree,
  parseObjectSizes,
  selectFilePatch,
} from './parse';

const Z = '0'.repeat(40);
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const S = '1'.repeat(40);

/** `git diff-tree -r -z --raw --numstat -M -C` output: raw entries, then numstat entries. */
const diffTree = (raw: readonly string[][], numstat: readonly string[][]) =>
  [...raw.flat(), ...numstat.flat(), ''].join('\0');

describe('parseDiffTree', () => {
  it('joins raw and numstat entries of every status, object and side', () => {
    const output = diffTree(
      [
        [`:000000 100644 ${Z} ${A} A`, 'added.txt'],
        [`:100644 100644 ${A} ${B} M`, 'bin.dat'],
        [`:100644 100644 ${A} ${A} C100`, 'src.txt', 'copy.txt'],
        [`:100644 000000 ${A} ${Z} D`, 'del.txt'],
        [`:000000 120000 ${Z} ${A} A`, 'link'],
        [`:100644 100755 ${A} ${A} M`, 'mode.sh'],
        [`:100644 100644 ${A} ${B} R071`, 'ren2.txt', 'ren3.txt'],
        [`:000000 160000 ${Z} ${S} A`, 'sub'],
        [`:100644 120000 ${A} ${B} T`, 'tc'],
        [`:100644 100644 ${A} ${A} R100`, 'old name.txt', 'żółw new.txt'],
      ],
      [
        ['1\t0\tadded.txt'],
        ['-\t-\tbin.dat'],
        ['0\t0\t', 'src.txt', 'copy.txt'],
        ['0\t1\tdel.txt'],
        ['1\t0\tlink'],
        ['0\t0\tmode.sh'],
        ['1\t1\t', 'ren2.txt', 'ren3.txt'],
        ['1\t0\tsub'],
        ['1\t1\ttc'],
        ['0\t0\t', 'old name.txt', 'żółw new.txt'],
      ],
    );

    expect(parseDiffTree(output)).toEqual([
      {
        status: 'A',
        path: 'added.txt',
        newMode: '100644',
        newObject: A,
        additions: 1,
        deletions: 0,
        binary: false,
      },
      {
        status: 'M',
        path: 'bin.dat',
        oldMode: '100644',
        oldObject: A,
        newMode: '100644',
        newObject: B,
        additions: 0,
        deletions: 0,
        binary: true,
      },
      expect.objectContaining({ status: 'C', path: 'copy.txt', previousPath: 'src.txt' }),
      {
        status: 'D',
        path: 'del.txt',
        oldMode: '100644',
        oldObject: A,
        additions: 0,
        deletions: 1,
        binary: false,
      },
      expect.objectContaining({ status: 'A', path: 'link', newMode: '120000' }),
      expect.objectContaining({ status: 'M', oldMode: '100644', newMode: '100755', additions: 0 }),
      expect.objectContaining({
        status: 'R',
        path: 'ren3.txt',
        previousPath: 'ren2.txt',
        additions: 1,
        deletions: 1,
      }),
      expect.objectContaining({ status: 'A', path: 'sub', newMode: '160000', newObject: S }),
      expect.objectContaining({ status: 'T', path: 'tc', oldMode: '100644', newMode: '120000' }),
      expect.objectContaining({
        status: 'R',
        path: 'żółw new.txt',
        previousPath: 'old name.txt',
        additions: 0,
        deletions: 0,
      }),
    ]);
  });

  it('reads an empty commit and paths with tabs', () => {
    expect(parseDiffTree('')).toEqual([]);
    expect(
      parseDiffTree(diffTree([[`:000000 100644 ${Z} ${A} A`, 'a\tb']], [['2\t0\ta\tb']])),
    ).toEqual([expect.objectContaining({ path: 'a\tb', additions: 2 })]);
  });

  it('refuses output it did not ask for', () => {
    // Abbreviated ids, an unknown status, raw and numstat that disagree, a missing path.
    expect(() =>
      parseDiffTree(diffTree([[':000000 100644 0000000 abcdef1 A', 'a']], [['1\t0\ta']])),
    ).toThrow(/abbreviated/u);
    expect(() =>
      parseDiffTree(diffTree([[`:100644 100644 ${A} ${B} U`, 'a']], [['1\t0\ta']])),
    ).toThrow(/unknown entry/u);
    expect(() =>
      parseDiffTree(diffTree([[`:100644 100644 ${A} ${B} M`, 'a']], [['1\t0\tb']])),
    ).toThrow(/differ/u);
    expect(() => parseDiffTree(`:100644 100644 ${A} ${B} M\0`)).toThrow(/path is missing/u);
  });
});

describe('parseCommitObject', () => {
  it('reads the first parent, a root commit and a missing or non-commit object', () => {
    const commit = (body: string) => `${S} commit ${body.length}\n${body}\n`;
    expect(parseCommitObject(commit(`tree ${A}\nparent ${B}\nparent ${A}\n\nmsg`), S)).toEqual({
      state: 'found',
      parent: B,
    });
    expect(parseCommitObject(commit(`tree ${A}\nauthor x\n\nparent ${B}`), S)).toEqual({
      state: 'found',
      parent: null,
    });
    expect(parseCommitObject(`${S} missing\n`, S)).toEqual({ state: 'missing' });
    expect(parseCommitObject(`${S} tree 30\n...\n`, S)).toEqual({ state: 'missing' });
    expect(() => parseCommitObject(`${A} commit 1\n\n`, S)).toThrow(/another object/u);
  });
});

describe('object reads', () => {
  it('reads sizes and blob contents by byte length', () => {
    expect(parseObjectSizes(`${A} blob 12\n${B} blob 14\n`)).toEqual(
      new Map([
        [A, 12],
        [B, 14],
      ]),
    );
    // A multi-byte target and a target with a newline.
    expect(parseBlobContents(`${A} blob 7\nżółw\n${B} blob 3\na\nb\n`)).toEqual(
      new Map([
        [A, 'żółw'],
        [B, 'a\nb'],
      ]),
    );
    expect(() => parseBlobContents(`${A} blob 9\nshort\n`)).toThrow(/length/u);
  });
});

describe('selectFilePatch', () => {
  const modified =
    'diff --git a/src.txt b/src.txt\nindex 1..2 100644\n--- a/src.txt\n+++ b/src.txt\n@@ -1 +1,2 @@\n l1\n+diff --git x\n';
  const copy =
    'diff --git a/src.txt b/copy.txt\nsimilarity index 100%\ncopy from src.txt\ncopy to copy.txt\n';

  it('is the one file patch, or the copy beside its modified source', () => {
    expect(selectFilePatch(modified)).toBe(modified);
    expect(selectFilePatch(copy + modified)).toBe(copy);
    expect(() => selectFilePatch('')).toThrow(/no file patch/u);
    expect(() => selectFilePatch(modified + modified)).toThrow(/several/u);
  });
});
