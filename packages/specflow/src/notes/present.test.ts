import type { AgentNote, AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/notes';
import { describe, expect, it } from 'vitest';

import { noteChangeLines, noteLines, noteListLines } from './present';

const note: AgentNote = {
  schemaVersion: 1,
  id: '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d',
  kind: 'issue',
  title: 'Login ignores the locale',
  body: 'The login form ignores the locale.',
  source: { step: 'breakdown', attempt: 1, attemptId: 'attempt-1', sessionId: 'session-1' },
  target: {},
  refs: [],
  createdAt: '2026-12-10T08:00:00.000Z',
  actor: { provider: 'claude' },
};
const resolved: AgentNoteEvent = {
  schemaVersion: 1,
  id: '00000000-0000-4000-8000-000000000001',
  noteId: note.id,
  previous: null,
  at: '2026-12-10T09:00:00.000Z',
  author: { kind: 'owner', actorId: 'local:ann', trust: 'local' },
  change: { kind: 'resolve', resolution: 'task-created', reason: 'Covered by api.', taskId: 'api' },
};

describe('note presentation', () => {
  it('says which Tasks an open note is given to and how far each is, or that it is postponed, and names one put outside', () => {
    const base = { note, events: [] };
    const state = {
      status: 'open',
      storedStatus: 'open',
      target: { taskId: 'web' },
      revision: note.id,
      changedAt: note.createdAt,
    } as const;
    const planned: AgentNoteEntry = {
      ...base,
      state: {
        ...state,
        plan: {
          by: 'plan',
          tasks: [
            { taskId: 'api', taskTitle: 'API', progress: 'in-progress', handled: true },
            { taskId: 'web', taskTitle: 'Web', progress: 'draft' },
            { taskId: 'cli', taskTitle: 'CLI', progress: 'in-progress', inWork: true },
          ],
        },
      },
    };
    expect(noteLines(planned)).toContain(
      'Status: open (given to Task api "API" (its part is done), Task web "Web" (not started on), Task cli "CLI" (in its work))',
    );
    const declined = { taskId: 'api', taskTitle: 'API', reason: 'Out of scope.' };
    expect(
      noteLines({
        ...base,
        state: { ...state, target: {}, declined: { ...declined, eventId: resolved.id } },
      }),
    ).toContain('Status: open (Task api "API" did not do it: Out of scope.)');
    const postponed = { until: 'later', eventId: resolved.id } as const;
    expect(noteLines({ ...base, state: { ...state, target: {}, postponed } })).toContain(
      'Status: open (postponed by the owner for later; leave it)',
    );
    expect(
      noteLines({
        ...base,
        state: {
          ...state,
          status: 'outside',
          storedStatus: 'outside',
          target: {},
          postponed: { ...postponed, until: 'outside' },
        },
      }),
    ).toContain('Status: outside this Specification');
  });

  it('shows a note whose Task was cancelled as open again, with why and its history', () => {
    const entry: AgentNoteEntry = {
      note,
      events: [resolved],
      state: {
        status: 'open',
        storedStatus: 'done',
        target: {},
        revision: resolved.id,
        changedAt: resolved.at,
        statusEventId: resolved.id,
        reopened: { reason: 'task-cancelled', taskId: 'api' },
      },
    };

    const lines = noteLines(entry);

    expect(lines).toContain(
      'Status: open (it was resolved with Task api, which is cancelled; it needs handling again)',
    );
    expect(lines).toContain(
      'Handled: 2026-12-10T09:00:00.000Z 00000000-0000-4000-8000-000000000001 resolved as task-created (Task api) by the owner (local:ann): Covered by api.',
    );
    expect(lines.slice(-2)).toEqual([
      'History:',
      '- 2026-12-10T09:00:00.000Z 00000000-0000-4000-8000-000000000001 resolved as task-created (Task api) by the owner (local:ann): Covered by api.',
    ]);
    expect(noteListLines([entry])[0]).toContain('open (it was resolved with Task api');
  });

  it('says which Task an open note was about when it falls back to the Specification', () => {
    const entry: AgentNoteEntry = {
      note: { ...note, target: { taskId: 'api' } },
      events: [],
      state: {
        status: 'open',
        storedStatus: 'open',
        target: {},
        revision: note.id,
        changedAt: note.createdAt,
        fallback: { reason: 'task-finished', taskId: 'api', taskTitle: 'Login API' },
      },
    };

    expect(noteLines(entry)).toContain(
      'About: Specification (it was about Task api "Login API", which finished)',
    );
    expect(noteListLines([entry])[0]).toContain(
      '(about Specification (it was about Task api "Login API", which finished); from',
    );
  });

  it('says a replayed change that is no longer the latest changed nothing, and how to make it now', () => {
    const state = {
      status: 'open',
      storedStatus: 'open',
      target: {},
      revision: '00000000-0000-4000-8000-000000000002',
      changedAt: '2026-12-10T09:10:00.000Z',
    } as const;
    const replayed = { kind: 'replayed', noteId: note.id, eventId: resolved.id, state } as const;

    expect(noteChangeLines(replayed)).toEqual([
      `This command matched an earlier change ${resolved.id} of agent note ${note.id} and changed nothing: the note changed since.`,
      'Status: open; about Specification.',
      'To make this change now, run the command again with a different reason.',
    ]);
    // The latest change replayed is simply already recorded.
    expect(noteChangeLines({ ...replayed, state: { ...state, revision: resolved.id } })[0]).toBe(
      `Already recorded change ${resolved.id} of agent note ${note.id}.`,
    );
  });

  it('names a removed Task by the title its resolution stored, in the reopen line and the history', () => {
    const titled: AgentNoteEvent = {
      ...resolved,
      change: { ...resolved.change, taskTitle: 'Login API' } as AgentNoteEvent['change'],
    };
    const lines = noteLines({
      note,
      events: [titled],
      state: {
        status: 'open',
        storedStatus: 'done',
        target: {},
        revision: titled.id,
        changedAt: titled.at,
        statusEventId: titled.id,
        reopened: { reason: 'task-removed', taskId: 'api', taskTitle: 'Login API' },
      },
    });

    expect(lines).toContain(
      'Status: open (it was resolved with Task api "Login API", which is no longer registered; it needs handling again)',
    );
    expect(lines.at(-1)).toContain('resolved as task-created (Task api "Login API")');
  });

  it('shows a decision request’s phase, recommendation, decision and instruction (#328 S2)', () => {
    const decide: AgentNoteEvent = {
      schemaVersion: 2,
      id: '00000000-0000-4000-8000-000000000002',
      noteId: note.id,
      previous: null,
      at: '2026-12-11T09:00:00.000Z',
      author: { kind: 'owner', actorId: 'local:ann', trust: 'local' },
      change: {
        kind: 'decide',
        instruction: 'Add a Task for the export.',
        route: { kind: 'return', step: 'breakdown' },
        stepTitle: 'Break the solution down',
      },
    };
    const entry: AgentNoteEntry = {
      note,
      events: [decide],
      state: {
        status: 'open',
        storedStatus: 'open',
        target: {},
        revision: decide.id,
        changedAt: decide.at,
        decision: {
          phase: 'awaiting-execution',
          escalation: {
            eventId: '00000000-0000-4000-8000-000000000003',
            at: decide.at,
            reason: 'Is the export in scope?',
            recommendation: { text: 'Add a Task.', reason: 'The rest stays.' },
          },
          carrier: { kind: 'owner', reason: 'not-carried-out', sessionId: 'session-2' },
          current: {
            eventId: decide.id,
            at: decide.at,
            instruction: 'Add a Task for the export.',
            route: { kind: 'return', step: 'breakdown', title: 'Break the solution down' },
          },
        },
      },
    };

    const lines = noteLines(entry);
    expect(lines).toContain('Status: open (decision request, decided, not carried out yet)');
    expect(lines).toContain(
      `Decision: ${decide.id} (2026-12-11T09:00:00.000Z), returned to breakdown "Break the solution down"`,
    );
    expect(lines).toContain('Instruction: Add a Task for the export.');
    expect(lines).toContain('Request: 00000000-0000-4000-8000-000000000003');
    expect(lines).toContain('The agent recommends: Add a Task. Why: The rest stays.');
    expect(lines).toContain(
      'Carried out by: the owner: the agent that started on it ended without doing it',
    );
    expect(lines.at(-1)).toBe(
      `- 2026-12-11T09:00:00.000Z ${decide.id} decided with a return to breakdown by the owner (local:ann): Add a Task for the export.`,
    );
  });
});
