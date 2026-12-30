import { describe, expect, it } from 'vitest';

import {
  parseBlobContents,
  parseCommitObject,
  parseDiffTree,
  parseObjectSizes,
  parseRenamesAndCopies,
  filePatchOf,
  LINK_TARGET_MAX,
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

describe('parseRenamesAndCopies', () => {
  it('keeps the renames and copies of name-status entries and refuses an unknown entry', () => {
    const output = [
      'M',
      'keep.txt',
      'R100',
      '.env',
      'src/b.ts',
      'D',
      'old.pem',
      'C075',
      'a',
      'b',
      '',
    ].join('\0');

    expect(parseRenamesAndCopies(output)).toEqual([
      { status: 'R', previousPath: '.env', path: 'src/b.ts' },
      { status: 'C', previousPath: 'a', path: 'b' },
    ]);
    expect(parseRenamesAndCopies('')).toEqual([]);
    expect(() => parseRenamesAndCopies('X\0a\0')).toThrow(/Unexpected Git output/u);
    expect(() => parseRenamesAndCopies('R100\0a\0')).toThrow(/Unexpected Git output/u);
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
  it('reads sizes, and link targets to the next header, capped', () => {
    expect(parseObjectSizes(`${A} blob 12\n${B} blob 14\n`)).toEqual(
      new Map([
        [A, 12],
        [B, 14],
      ]),
    );
    // A multi-byte target, a target with a newline, a non-UTF-8 one (decoded with U+FFFD, so its
    // characters no longer match the byte size) and a long one.
    const long = 'x'.repeat(LINK_TARGET_MAX + 1);
    expect(
      parseBlobContents(
        `${A} blob 7\nżółw\n${B} blob 3\na\nb\n${S} blob 1\n�\n${Z} blob ${long.length}\n${long}\n`,
        [A, B, S, Z],
      ),
    ).toEqual(
      new Map([
        [A, { target: 'żółw', truncated: false }],
        [B, { target: 'a\nb', truncated: false }],
        [S, { target: '�', truncated: false }],
        [Z, { target: 'x'.repeat(LINK_TARGET_MAX), truncated: true }],
      ]),
    );
    expect(() => parseBlobContents(`${A} missing\n`, [A])).toThrow(/blob header/u);
    expect(() => parseBlobContents(`${A} blob 1\nx\n`, [B])).toThrow(/another object/u);
  });
});

describe('filePatchOf', () => {
  const section = (from: string, to: string, body: string) => `diff --git ${from} ${to}\n${body}`;
  const modified = section(
    'a/src.txt',
    'b/src.txt',
    '--- a/src.txt\n+++ b/src.txt\n@@ -1 +1,2 @@\n l1\n+diff --git x\n',
  );
  const copy = section(
    'a/src.txt',
    'b/copy.txt',
    'similarity index 100%\ncopy from src.txt\ncopy to copy.txt\n',
  );

  it('is the sections naming exactly the file', () => {
    expect(filePatchOf(modified, 'src.txt', undefined)).toBe(modified);
    // A copy beside its modified source.
    expect(filePatchOf(copy + modified, 'copy.txt', 'src.txt')).toBe(copy);
    // A type change: Git's deletion and creation of the path, together.
    const deleted = section(
      'a/tc',
      'b/tc',
      'deleted file mode 100644\n--- a/tc\n+++ /dev/null\n@@ -1 +0,0 @@\n-plain\n',
    );
    const created = section(
      'a/tc',
      'b/tc',
      'new file mode 120000\n--- /dev/null\n+++ b/tc\n@@ -0,0 +1 @@\n+target\n',
    );
    expect(filePatchOf(deleted + created, 'tc', undefined)).toBe(deleted + created);
    // A file replaced by a directory: the directory's files are other changes.
    const removed = section('a/foo', 'b/foo', 'deleted file mode 100644\n');
    const inside = section('a/foo/bar', 'b/foo/bar', 'new file mode 100644\n');
    expect(filePatchOf(removed + inside, 'foo', undefined)).toBe(removed);
  });

  it('starts a section only after a line feed', () => {
    const lines = ['\r', '\u2028'].map((end) => `+x${end}diff --git a/src.txt b/src.txt\n`);
    const text = modified + lines.join('');
    expect(filePatchOf(text, 'src.txt', undefined)).toBe(text);
    const other = `+x\rdiff --git a/y b/y\n`;
    expect(filePatchOf(modified + other, 'src.txt', undefined)).toBe(modified + other);
  });

  it('matches quoted names, and is undefined for a file the commit does not change', () => {
    const quoted = section('"a/t\\tq\\"x\\\\ż"', '"b/t\\tq\\"x\\\\ż"', 'new file mode 100644\n');
    expect(filePatchOf(quoted, 't\tq"x\\ż', undefined)).toBe(quoted);
    expect(filePatchOf('', 'src.txt', undefined)).toBeUndefined();
    expect(filePatchOf(modified, 'src.txt', 'old.txt')).toBeUndefined();
    expect(() => filePatchOf('fatal: x\n', 'src.txt', undefined)).toThrow(/no file patch/u);
  });

  it('never takes an ambiguous header for a rename or copy', () => {
    // `q/x b/q` modified: its header also reads as a rename of `q/x b/q b/q/x` to `q`.
    const ambiguous = section(
      'a/q/x b/q',
      'b/q/x b/q',
      '--- a/q/x b/q\n+++ b/q/x b/q\n@@ -1 +1 @@\n-a\n+b\n',
    );
    expect(filePatchOf(ambiguous, 'q', 'q/x b/q b/q/x')).toBeUndefined();
    expect(filePatchOf(ambiguous, 'q/x b/q', undefined)).toBe(ambiguous);
    // A rename is matched by its own lines, never as the plain change of its new path.
    const renamed = section(
      'a/old',
      'b/new',
      'similarity index 90%\nrename from old\nrename to new\n',
    );
    expect(filePatchOf(renamed, 'new', 'old')).toBe(renamed);
    expect(filePatchOf(renamed, 'new', undefined)).toBeUndefined();
    expect(filePatchOf(copy, 'copy.txt', 'other.txt')).toBeUndefined();
  });
});
