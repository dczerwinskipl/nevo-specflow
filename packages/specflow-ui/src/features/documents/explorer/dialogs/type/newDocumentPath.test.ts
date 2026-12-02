import { describe, expect, it } from 'vitest';
import { finalDocumentPath, newDocumentPathError } from './newDocumentPath';

const formats = ['md', 'txt'];

describe('new document relative paths', () => {
  it.each(['note.md', 'Test/note.md', 'research/api/notes.txt', 'v1.0/notes'])(
    'accepts %s',
    (path) => {
      expect(newDocumentPathError(path, formats)).toBeUndefined();
    },
  );

  it('adds the default extension to the basename, including under a dotted folder', () => {
    expect(finalDocumentPath('v1.0/notes')).toBe('v1.0/notes.md');
    expect(finalDocumentPath('research/api/notes.txt')).toBe('research/api/notes.txt');
    expect(finalDocumentPath('research/')).toBe('research/');
  });

  it.each([
    '/notes.md',
    'C:/notes.md',
    'C:\\notes.md',
    '../notes.md',
    'a/../notes.md',
    './notes.md',
    'a//notes.md',
    'a/',
    'a./notes.md',
    'a /notes.md',
    'a/notes.md ',
    'a/.notes.md',
    'a/CON.md',
    'NUL/notes.md',
    'a/no?tes.md',
    'a/notes.pdf',
    'a/notes\u0000.md',
    'a/notes\u200b.md',
    'a/notes\ud800.md',
    'Tasks/notes.md',
    `${'a/'.repeat(9)}notes.md`,
    `${'a'.repeat(199)}/b/${'c'.repeat(199)}/${'d'.repeat(100)}.md`,
    `${'ą'.repeat(101)}/notes.md`,
    `${'ą'.repeat(99)}a`,
  ])('refuses %j', (path) => {
    expect(newDocumentPathError(path, formats)).toBeDefined();
  });

  it('accepts the exact UTF-8 segment and folder-depth limits', () => {
    expect(newDocumentPathError(`${'ą'.repeat(98)}a.md`, formats)).toBeUndefined();
    expect(newDocumentPathError(`${'a/'.repeat(8)}notes.md`, formats)).toBeUndefined();
  });
});
