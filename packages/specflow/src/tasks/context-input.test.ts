import { describe, expect, it } from 'vitest';

import { parseContextShorthand } from './context-input';

describe('parseContextShorthand', () => {
  it('maps each kind to a required entry', () => {
    expect(parseContextShorthand('spec-doc:overview')).toEqual({
      kind: 'specification-document',
      id: 'overview',
      required: true,
    });
    expect(parseContextShorthand('task-doc:task')).toEqual({
      kind: 'task-document',
      id: 'task',
      required: true,
    });
    expect(parseContextShorthand('project-doc:engineering.shared.testing')).toMatchObject({
      kind: 'project-document',
    });
    expect(parseContextShorthand('path:src/a.ts')).toEqual({
      kind: 'path',
      path: 'src/a.ts',
      required: true,
    });
  });

  it('keeps colons inside the value', () => {
    expect(parseContextShorthand('instructions:Mind this: it matters')).toEqual({
      kind: 'instructions',
      text: 'Mind this: it matters',
      required: true,
    });
  });

  it.each(['nokind', 'bogus:x', 'path:', 'path:  '])('rejects %j', (text) => {
    expect(() => parseContextShorthand(text)).toThrow(/kind/u);
  });

  it('names one section of a document with <id>#<section>, never of a path', () => {
    expect(parseContextShorthand('spec-doc:architecture#policy-resolution')).toEqual({
      kind: 'specification-document',
      id: 'architecture',
      section: 'policy-resolution',
      required: true,
    });
    expect(parseContextShorthand('task-doc:task#acceptance')).toMatchObject({
      kind: 'task-document',
      id: 'task',
      section: 'acceptance',
    });
    expect(
      parseContextShorthand('project-doc:architecture.workflow.workflow-tasks#context/sections'),
    ).toMatchObject({ id: 'architecture.workflow.workflow-tasks', section: 'context/sections' });
    expect(parseContextShorthand('path:docs/a#b.md')).toEqual({
      kind: 'path',
      path: 'docs/a#b.md',
      required: true,
    });
    expect(() => parseContextShorthand('spec-doc:architecture#')).toThrow(/section/u);
    expect(() => parseContextShorthand('spec-doc:#policy')).toThrow(/section/u);
  });

  it('marks a reference as a process artifact with the artifact: prefix', () => {
    expect(parseContextShorthand('artifact:task-doc:findings')).toEqual({
      kind: 'task-document',
      id: 'findings',
      required: true,
      artifact: true,
    });
    expect(parseContextShorthand('artifact:path:out/report.md')).toMatchObject({ artifact: true });
    expect(() => parseContextShorthand('artifact:instructions:x')).toThrow(/artifact/u);
    expect(() => parseContextShorthand('artifact:artifact:path:a')).toThrow(/kind/u);
  });
});
