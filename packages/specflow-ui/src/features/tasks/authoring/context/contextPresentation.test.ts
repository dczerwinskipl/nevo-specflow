import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import { referenceKey, type ContextRow, type TaskContextEntry } from './contextModel';
import {
  entryDetails,
  entryName,
  entryState,
  isSectionProblem,
  type ContextNames,
} from './contextPresentation';

const t = ((key: string, options?: { ref?: string; section?: string }) =>
  key.endsWith('sectionAmbiguous')
    ? `${key}(${options?.section})`
    : options?.ref
      ? `${key}(${options.ref})`
      : key) as unknown as TFunction;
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

  it('treats only section problems as needing attention rather than missing', () => {
    expect(isSectionProblem('section-not-found')).toBe(true);
    expect(isSectionProblem('section-ambiguous')).toBe(true);
    expect(isSectionProblem('not-found')).toBe(false);
  });

  it.each([
    [
      'section-not-found',
      'taskAuthoring.context.sectionNotFoundLabel',
      'architecture#architecture/policy-resolution',
    ],
    [
      'section-ambiguous',
      'taskAuthoring.context.sectionAmbiguousLabel',
      'architecture/policy-resolution',
    ],
  ] as const)('labels a %s problem and explains it', (reason, label, named) => {
    const row: ContextRow = {
      index: 1,
      entry: section,
      locked: false,
      problem: { kind: 'unresolved', reason },
    };

    expect(entryState(row, t)).toEqual({
      text: `${label} · taskAuthoring.context.requiredShort`,
      attention: true,
      stack: true,
    });
    expect(entryDetails(row, t)[1]).toBe(`${label.replace('Label', '')}(${named})`);
  });
});

describe('the state of a context row', () => {
  it('says whether the entry is needed, with no special label for the first task.md', () => {
    const taskMd: TaskContextEntry = { kind: 'task-document', id: 'task', required: true };
    expect(entryState({ index: 0, entry: taskMd, locked: true }, t)).toEqual({
      text: 'taskAuthoring.context.required',
      stack: true,
    });
    // An own list without task.md first: its first row is an ordinary entry.
    expect(
      entryState({ index: 0, entry: { ...section, required: false }, locked: false }, t),
    ).toEqual({ text: 'taskAuthoring.context.optional', stack: true });
  });
});
