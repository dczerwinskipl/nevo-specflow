import { describe, expect, it } from 'vitest';
import { documentKindOf, documentViewOf } from './documentContentKinds';

const text = { kind: 'text' as const, content: '# Title' };

const preview = { draft: { editing: false }, sourceShown: false };

describe('document content kinds', () => {
  it('opens markdown of an archived specification (not editable) as a preview, never as raw source', () => {
    // The archived-shell seed: overview.md is text the Runtime reports as not editable.
    const kind = documentKindOf({ path: 'overview.md', ...text, editable: false });
    expect(kind.id).toBe('markdown');
    expect(documentViewOf(kind, { draft: { editing: true }, sourceShown: false }, true)).toBe(
      'preview',
    );
  });

  it('opens non-markdown text that cannot be edited as read-only source (whitespace kept)', () => {
    const kind = documentKindOf({ path: 'traces/replay.json', ...text, editable: false });
    expect(kind.id).toBe('text');
    expect(documentViewOf(kind, preview, true)).toBe('source');
  });

  it('keeps editable markdown with Preview and Edit, and plain text with its editor', () => {
    expect(documentKindOf({ path: 'ux.md', ...text, editable: true }).views).toEqual([
      'preview',
      'edit',
    ]);
    expect(documentKindOf({ path: 'notes.txt', ...text, editable: true }).id).toBe('text');
  });

  it('opens HTML as a page, with its source as the other view', () => {
    const kind = documentKindOf({ path: 'mocks/visit.HTML', ...text, editable: false });
    expect(kind.id).toBe('html');
    expect(documentViewOf(kind, preview, true)).toBe('page');
    expect(documentViewOf(kind, { ...preview, sourceShown: true }, true)).toBe('source');
    // Renamed to Markdown while its source was shown.
    const markdown = documentKindOf({ path: 'visit.md', ...text, editable: true });
    expect(documentViewOf(markdown, { draft: { editing: true }, sourceShown: true })).toBe('edit');
    expect(documentViewOf(markdown, { ...preview, sourceShown: true })).toBe('preview');
    // Too large to be read here, so too large for a frame.
    expect(documentKindOf({ path: 'visit.html', kind: 'text' }).id).toBe('file');
  });

  it('opens images, binary files and text above the read limit with their own views', () => {
    expect(documentKindOf({ path: 'a.png', kind: 'image' }).id).toBe('image');
    expect(documentKindOf({ path: 'a.bin', kind: 'binary' }).id).toBe('file');
    expect(documentKindOf({ path: 'huge.md', kind: 'text' }).id).toBe('file');
  });
});
