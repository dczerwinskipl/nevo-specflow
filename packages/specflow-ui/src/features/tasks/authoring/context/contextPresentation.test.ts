import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import { referenceKey, type ContextRow, type TaskContextEntry } from './contextModel';
import { entryDetails, entryName, entryState, type ContextNames } from './contextPresentation';

const t = ((key: string, options?: { ref?: string }) =>
  options?.ref ? `${key}(${options.ref})` : key) as unknown as TFunction;
const names: ContextNames = {
  taskDocuments: new Map([['task', 'task.md']]),
  specificationDocuments: new Map([['architecture', 'architecture.md']]),
};
const section: TaskContextEntry = {
  kind: 'specification-document',
  id: 'architecture',
  section: 'architecture/policy-resolution',
  required: true,
};

describe('context rows of a document section', () => {
  it('names the document and the section, and keys the section apart from the document', () => {
    expect(entryName(section, names)).toBe('architecture.md › architecture/policy-resolution');
    expect(
      entryName({ kind: 'project-document', id: 'a.b', section: 'intro', required: true }, names),
    ).toBe('a.b › intro');
    expect(referenceKey(section)).toBe(
      'specification-document:architecture#architecture/policy-resolution',
    );
    expect(referenceKey({ ...section, section: undefined })).toBe(
      'specification-document:architecture',
    );
  });

  it.each([
    ['section-not-found', 'taskAuthoring.context.sectionNotFoundLabel'],
    ['section-ambiguous', 'taskAuthoring.context.sectionAmbiguousLabel'],
  ] as const)('labels a %s problem and explains it', (reason, label) => {
    const row: ContextRow = {
      index: 1,
      entry: section,
      locked: false,
      problem: { kind: 'unresolved', reason },
    };

    expect(entryState(row, t)).toEqual({
      text: `${label} · taskAuthoring.context.requiredShort`,
      attention: true,
    });
    expect(entryDetails(row, t)[1]).toBe(
      `${label.replace('Label', '')}(architecture#architecture/policy-resolution)`,
    );
  });
});
