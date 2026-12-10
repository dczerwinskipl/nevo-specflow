import { describe, expect, it } from 'vitest';

import { parseAgentNoteEvent } from './note-codec';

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
