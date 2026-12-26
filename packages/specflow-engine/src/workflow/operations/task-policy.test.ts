import { describe, expect, it } from 'vitest';

import type { TaskContextEntry } from '../../tasks/resource/model';
import type { TaskContextIssue } from '../../tasks/resource/validate';
import { fakeReferences, SPEC } from './operations.test-support';
import { atListedPositions, effectiveContextOf, withTaskDocumentFirst } from './task-policy';

const task: TaskContextEntry = { kind: 'task-document', id: 'task', required: true };
const path: TaskContextEntry = { kind: 'path', path: 'src/a.ts', required: true };
const overview: TaskContextEntry = {
  kind: 'specification-document',
  id: 'overview',
  required: false,
};
const acceptance: TaskContextEntry = {
  kind: 'task-document',
  id: 'task',
  section: 'acceptance',
  required: true,
};
const documents = [{ id: 'task', path: 'task.md', type: 'task' }];

describe('task.md is the first entry of every effective context (#359)', () => {
  it.each<[string, TaskContextEntry[], TaskContextEntry[]]>([
    ['a list without it', [path, overview], [task, path, overview]],
    ['an empty list', [], [task]],
    ['a list with it in the middle', [path, task, overview], [task, path, overview]],
    ['a list with it optional', [{ ...task, required: false }, path], [task, path]],
    ['a list with it twice', [path, { ...task, required: false }, task], [task, path]],
    ['a list with it as a required artifact', [{ ...task, artifact: true }, path], [task, path]],
  ])('puts it first, required and once, in %s', (_name, listed, effective) => {
    expect(withTaskDocumentFirst(listed)).toEqual(effective);
  });

  it('keeps a note it had and leaves a section of task.md where it is', () => {
    expect(
      withTaskDocumentFirst([acceptance, path, { ...task, required: false, note: 'The scope.' }]),
    ).toEqual([{ ...task, note: 'The scope.' }, acceptance, path]);
  });

  it('returns a list that already starts with it as it is, and keeps the other entries', () => {
    const listed = [task, path, overview];
    expect(withTaskDocumentFirst(listed)).toBe(listed);

    const normalized = withTaskDocumentFirst([path, overview]);
    expect(normalized[1]).toBe(path);
    expect(normalized[2]).toBe(overview);
  });

  it('reads an explicit list with it first and leaves the default context as it was', async () => {
    const references = fakeReferences();

    await expect(
      effectiveContextOf({ references }, SPEC, { documents, context: [overview] }),
    ).resolves.toEqual({ entries: [task, overview], isDefault: false });
    await expect(effectiveContextOf({ references }, SPEC, { documents })).resolves.toEqual({
      entries: [task, { kind: 'specification-document', id: 'overview', required: true }],
      isDefault: true,
    });
  });

  it('leaves the files a document brought along out of the default context', async () => {
    const origin = { ref: 'artifact:x@1', sessionId: 's', revision: 'r' };
    const mock = { id: 'mock', path: 'mock.html', type: 'mock', origin };
    const photo = { ...mock, id: 'photo', path: 'mock-photos-a.jpg' };
    const { entries } = await effectiveContextOf({ references: fakeReferences() }, SPEC, {
      documents: [...documents, mock, { ...photo, origin: { ...origin, broughtBy: 'mock' } }],
    });

    expect(entries.map(({ kind, ...entry }) => [kind, 'id' in entry && entry.id])).toEqual([
      ['task-document', 'task'],
      ['task-document', 'mock'],
      ['specification-document', 'overview'],
    ]);
  });

  it('names a refused entry by its position in the list a create or an edit sent', () => {
    const listed = [path, overview];
    const effective = withTaskDocumentFirst(listed);
    const issue = (index: number): TaskContextIssue => ({
      index,
      entry: effective[index]!,
      reason: 'not-found',
    });

    expect(atListedPositions(listed, [issue(1), issue(2)]).map(({ index }) => index)).toEqual([
      0, 1,
    ]);
    expect(atListedPositions(undefined, [issue(2)]).map(({ index }) => index)).toEqual([2]);
  });
});
