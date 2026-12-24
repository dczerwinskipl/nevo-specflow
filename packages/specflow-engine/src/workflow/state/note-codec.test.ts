import { describe, expect, it } from 'vitest';

import {
  parseAgentNote,
  parseAgentNoteEvent,
  serializeAgentNote,
  serializeAgentNoteEvent,
} from './note-codec';

const NOTE = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const EVENT = '00000000-0000-4000-8000-000000000001';

describe('agent note event files', () => {
  it('read a Task resolution stored before Task titles unchanged, and one with its title', () => {
    const stored = [
      'schemaVersion: 1',
      `id: ${EVENT}`,
      `noteId: ${NOTE}`,
      'previous: null',
      'at: 2026-12-10T09:00:00.000Z',
      'author: { kind: owner, actorId: "local:ann", trust: local }',
      'change: { kind: resolve, resolution: task-created, reason: Covered., taskId: api }',
      '',
    ].join('\n');

    expect(parseAgentNoteEvent(stored, NOTE, EVENT).change).toEqual({
      kind: 'resolve',
      resolution: 'task-created',
      reason: 'Covered.',
      taskId: 'api',
    });
    const titled = stored.replace('taskId: api }', 'taskId: api, taskTitle: Login API }');
    expect(parseAgentNoteEvent(titled, NOTE, EVENT).change).toMatchObject({
      taskTitle: 'Login API',
    });
  });
});

describe('planning event files', () => {
  it('read and write a plan or a postponement only as schema version 3', () => {
    const stored = [
      'schemaVersion: 3',
      `id: ${EVENT}`,
      `noteId: ${NOTE}`,
      'previous: null',
      'at: 2026-12-10T09:00:00.000Z',
      'author: { kind: owner, actorId: "local:ann", trust: local }',
      'change: { kind: plan, taskIds: [api], taskTitles: [Login API] }',
      '',
    ].join('\n');
    const event = parseAgentNoteEvent(stored, NOTE, EVENT);

    expect(serializeAgentNoteEvent(event)).toContain('schemaVersion: 3');
    for (const version of ['1', '2']) {
      expect(() =>
        parseAgentNoteEvent(
          stored.replace('schemaVersion: 3', `schemaVersion: ${version}`),
          NOTE,
          EVENT,
        ),
      ).toThrow(expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }) as Error);
    }
  });
});

describe('decision request files (#328 S2)', () => {
  const escalate = (version: number) =>
    [
      `schemaVersion: ${String(version)}`,
      `id: ${EVENT}`,
      `noteId: ${NOTE}`,
      'previous: null',
      'at: 2026-12-10T09:00:00.000Z',
      'author: { kind: owner, actorId: "local:ann", trust: local }',
      'change: { kind: escalate, reason: Needs a scope change. }',
      '',
    ].join('\n');

  it('read a decision event only as schema version 2, and refuse it otherwise', () => {
    expect(parseAgentNoteEvent(escalate(2), NOTE, EVENT).change.kind).toBe('escalate');
    // A version-1 file never carries the decision vocabulary: a binary of version 1 refuses it too.
    expect(() => parseAgentNoteEvent(escalate(1), NOTE, EVENT)).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }) as Error,
    );
    const ordinary = escalate(2).replace(
      'change: { kind: escalate, reason: Needs a scope change. }',
      'change: { kind: reopen, reason: Again. }',
    );
    expect(() => parseAgentNoteEvent(ordinary, NOTE, EVENT)).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }) as Error,
    );
  });

  it('write each file with the version its content needs, and refuse any other', () => {
    const event = parseAgentNoteEvent(escalate(2), NOTE, EVENT);
    expect(serializeAgentNoteEvent(event)).toContain('schemaVersion: 2');
    expect(() => serializeAgentNoteEvent({ ...event, schemaVersion: 1 })).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_INPUT_INVALID' }) as Error,
    );

    const note = {
      schemaVersion: 1 as const,
      id: NOTE,
      kind: 'issue' as const,
      title: 'Export',
      body: 'Is it in scope?',
      source: { kind: 'owner' as const, actorId: 'local:ann', trust: 'local' as const },
      target: {},
      refs: [],
      createdAt: '2026-12-10T09:00:00.000Z',
    };
    expect(() => serializeAgentNote(note)).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_INPUT_INVALID' }) as Error,
    );
    const stored = serializeAgentNote({ ...note, schemaVersion: 2 });
    expect(parseAgentNote(stored, NOTE).source).toEqual(note.source);
    expect(() =>
      parseAgentNote(stored.replace('schemaVersion: 2', 'schemaVersion: 1'), NOTE),
    ).toThrow(expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }) as Error);
  });
});

describe('a file that is not YAML', () => {
  it('is reported by the place it breaks at, never with its text', () => {
    const texts = ['title: [secret-word\nbody: x\n', 'title: "secret-word\n'];
    for (const text of texts) {
      expect(() => parseAgentNote(text, NOTE)).toThrow(
        expect.objectContaining({
          code: 'WORKFLOW_STATE_CORRUPT',
          reason: expect.stringMatching(
            /^Not valid YAML: [a-z ]+ \(line \d+, column \d+\)\.$/u,
          ) as string,
          message: expect.not.stringContaining('secret-word') as string,
        }) as Error,
      );
    }

    // An alias of nothing: the parser gives no code or place.
    expect(() => parseAgentNote('title: *secret-word\n', NOTE)).toThrow(
      expect.objectContaining({ reason: 'Not valid YAML.' }) as Error,
    );
  });
});
