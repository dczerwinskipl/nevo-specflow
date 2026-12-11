import { describe, expect, it } from 'vitest';

import {
  documentOutline,
  resolveDocumentSection,
  resolveSection,
  splitSectionReference,
} from './sections';

// Anonymized from a dogfood Specification: an architecture document and an API draft.
const ARCHITECTURE = [
  'Intro before the first heading.',
  '',
  '# Architecture',
  '',
  '## Policy resolution',
  'The effective policy wins.',
  '',
  '### Precedence',
  'Task over Specification.',
  '',
  '## Storage',
  'Files.',
  '',
  '## Storage',
  'A second storage section.',
  '',
  '# API draft',
  '',
  '## Service provider interface',
  'One port.',
  '',
].join('\n');

describe('documentOutline', () => {
  it('lists the chunker sections with their file lines, subsections included', () => {
    expect(documentOutline(ARCHITECTURE)).toEqual([
      { id: '_top', startLine: 1, endLine: 1 },
      { id: 'architecture', startLine: 3, endLine: 15 },
      { id: 'architecture/policy-resolution', startLine: 5, endLine: 9 },
      { id: 'architecture/policy-resolution/precedence', startLine: 8, endLine: 9 },
      { id: 'architecture/storage', startLine: 11, endLine: 12 },
      { id: 'architecture/storage~2', startLine: 14, endLine: 15 },
      { id: 'api-draft', startLine: 17, endLine: 20 },
      { id: 'api-draft/service-provider-interface', startLine: 19, endLine: 20 },
    ]);
  });

  it('leaves a frontmatter block out of the outline but counts its lines', () => {
    expect(documentOutline('---\nid: x\n# not a heading\n---\n\n# Title\nBody\n')).toEqual([
      { id: 'title', startLine: 6, endLine: 7 },
    ]);
  });
});

describe('resolveSection', () => {
  const outline = documentOutline(ARCHITECTURE);

  it.each([
    ['an exact full id', 'architecture/policy-resolution', 'architecture/policy-resolution'],
    ['a unique last slug', 'precedence', 'architecture/policy-resolution/precedence'],
    ['the text before the first heading', '_top', '_top'],
    ['a repeated sibling by its full id', 'architecture/storage~2', 'architecture/storage~2'],
    ['a top-level heading', 'api-draft', 'api-draft'],
  ])('finds %s', (_name, ref, id) => {
    expect(resolveSection(outline, ref)).toMatchObject({ kind: 'found', section: { id } });
  });

  it('is ambiguous for a last slug several sections end in, naming them', () => {
    expect(resolveSection(outline, 'storage')).toEqual({
      kind: 'ambiguous',
      candidates: ['architecture/storage', 'architecture/storage~2'],
    });
  });

  it('names every section when nothing matches', () => {
    expect(resolveSection(outline, 'deployment')).toEqual({
      kind: 'not-found',
      candidates: outline.map((section) => section.id),
    });
    // A partial path is not a last slug.
    expect(resolveSection(outline, 'policy-resolution/precedence').kind).toBe('not-found');
  });
});

describe('resolveDocumentSection', () => {
  it('returns the exact bytes of the section lines, line ends included', () => {
    const crlf = ARCHITECTURE.replace(/\n/gu, '\r\n');
    const resolution = resolveDocumentSection(crlf, 'policy-resolution');

    expect(resolution).toEqual({
      kind: 'found',
      section: {
        id: 'architecture/policy-resolution',
        startLine: 5,
        endLine: 9,
        text: '## Policy resolution\r\nThe effective policy wins.\r\n\r\n### Precedence\r\nTask over Specification.\r\n',
      },
    });
  });
});

describe('splitSectionReference', () => {
  it('splits at the first #, a whole document without one', () => {
    expect(splitSectionReference('architecture#policy-resolution')).toEqual({
      document: 'architecture',
      section: 'policy-resolution',
    });
    expect(splitSectionReference('architecture')).toEqual({ document: 'architecture' });
  });
});
