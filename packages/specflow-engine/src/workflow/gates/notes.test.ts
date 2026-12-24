import type { AgentNote, AgentNoteEntry, AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../definitions/shipped-registry';
import { loadDefinitions } from '../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../specs/definitions/test-support';
import { resolveExecutionCatalogue } from '../definitions/catalogue';
import type { NotesGate } from '../definitions/model';
import { foldAgentNote, type AgentNoteTasks } from '../state/note-fold';
import { seedDefinitionFiles } from '../operations/operations.test-support';
import { agentNote, agentNoteEvent } from '../state/store-contract.test-support';
import { evaluateNotesGate, GATE_NOTES_LISTED } from './notes';

const noteId = (n: number) => `0b9a8c7d-6e5f-4a3b-9c2d-${String(n).padStart(12, '0')}`;
const note = (n: number, taskId?: string): AgentNote => ({
  ...agentNote(noteId(n), `2026-12-10T08:${String(n).padStart(2, '0')}:00.000Z`),
  title: `Note ${String(n)}`,
  ...(taskId !== undefined ? { target: { taskId } } : {}),
});
const gate = (scope: NotesGate['scope']): NotesGate => ({ id: 'notes', type: 'notes', scope });
const tasks: AgentNoteTasks = new Map([
  ['api', { status: 'ready', title: 'API', finished: false }],
  ['cli', { status: 'ready', title: 'CLI', finished: true }],
]);

const readable = (entries: readonly AgentNoteEntry[]) => ({ entries, unreadable: [] });

describe('evaluateNotesGate', () => {
  it('is not satisfied while a note file does not read back: it may be an open note', () => {
    const file = { noteId: noteId(9), path: 'spec/.execution/notes/n.yaml', reason: 'Not YAML.' };

    expect(
      evaluateNotesGate(gate('all'), 'spec', { entries: [], unreadable: [file] }),
    ).toMatchObject({ status: 'unsatisfied', openCount: 0, unreadable: [file.path] });
  });

  const entries = [
    foldAgentNote(note(1), [], tasks),
    foldAgentNote(note(2, 'api'), [], tasks),
    foldAgentNote(note(3, 'cli'), [], tasks),
    foldAgentNote(
      note(4),
      [
        agentNoteEvent(
          '00000000-0000-4000-8000-000000000001',
          noteId(4),
          '2026-12-10T09:00:00.000Z',
        ),
      ],
      tasks,
    ),
  ];

  it('scope specification: the open notes about the whole Specification, a fallen-back one included', () => {
    expect(evaluateNotesGate(gate('specification'), 'spec', readable(entries))).toEqual({
      id: 'notes',
      type: 'notes',
      label: 'No agent note about the whole Specification is open',
      labelDeclared: false,
      noteScope: 'specification',
      scope: { kind: 'specification', specId: 'spec' },
      status: 'unsatisfied',
      openCount: 2,
      notes: [
        { noteId: noteId(1), kind: 'issue', title: 'Note 1' },
        {
          noteId: noteId(3),
          kind: 'issue',
          title: 'Note 3',
          fallback: { reason: 'task-finished', taskId: 'cli', taskTitle: 'CLI' },
        },
      ],
    });
  });

  it('scope all: every open note, whatever it is about; a resolved one never counts', () => {
    const status = evaluateNotesGate(
      { ...gate('all'), label: 'Notes handled' },
      'spec',
      readable(entries),
    );

    expect(status).toMatchObject({ label: 'Notes handled', labelDeclared: true, openCount: 3 });
    expect(status.notes?.map((entry) => [entry.noteId, entry.taskId])).toEqual([
      [noteId(1), undefined],
      [noteId(2), 'api'],
      [noteId(3), undefined],
    ]);
    expect(evaluateNotesGate(gate('all'), 'spec', readable(entries.slice(3)))).toMatchObject({
      status: 'satisfied',
    });
    expect(evaluateNotesGate(gate('all'), 'spec', readable([]))).not.toHaveProperty('notes');
  });

  it('counts what the owner planned or postponed only for scope all, and a note resolved into a live Task never', () => {
    const changed = (n: number, change: AgentNoteEvent['change'], tasksNow = tasks) =>
      foldAgentNote(
        note(n),
        [
          agentNoteEvent(
            '00000000-0000-4000-8000-000000000002',
            noteId(n),
            '2026-12-10T09:00:00.000Z',
            change,
          ),
        ],
        tasksNow,
      );
    const count = (scope: NotesGate['scope'], entry: AgentNoteEntry) =>
      evaluateNotesGate(gate(scope), 'spec', readable([entry])).openCount ?? 0;
    const planned = changed(5, { kind: 'plan', taskIds: ['api'], taskTitles: ['API'] });
    const later = changed(6, { kind: 'postpone', until: 'later' });
    const due = changed(
      7,
      { kind: 'postpone', until: 'later' },
      new Map([['cli', tasks.get('cli')!]]),
    );
    const outside = changed(8, { kind: 'postpone', until: 'outside', reason: 'Next one.' });
    const created = changed(9, {
      kind: 'resolve',
      resolution: 'task-created',
      reason: 'Covered.',
      taskId: 'api',
    });

    expect(
      [planned, later, due, outside, created].map((entry) => count('specification', entry)),
    ).toEqual([0, 0, 1, 0, 0]);
    expect([planned, later, due, outside, created].map((entry) => count('all', entry))).toEqual([
      1, 1, 1, 0, 0,
    ]);
  });

  it('names the oldest open notes and counts every one of them', () => {
    const many = Array.from({ length: GATE_NOTES_LISTED + 3 }, (_, index) =>
      foldAgentNote(note(index + 1), []),
    );
    const status = evaluateNotesGate(gate('specification'), 'spec', readable(many));

    expect(status.openCount).toBe(GATE_NOTES_LISTED + 3);
    expect(status.notes).toHaveLength(GATE_NOTES_LISTED);
    expect(status.notes?.[0]?.noteId).toBe(noteId(1));
  });
});

describe('a notes gate in a workflow file', () => {
  it('reads with its default scope and id, and is held to the step results like any exit gate', async () => {
    const files = await seedDefinitionFiles();
    const workflow = files['workflow/task-standard.yaml'] ?? '';
    const purpose =
      '    purpose: The change is confirmed correct, in scope and within repository rules.\n';
    expect(workflow).toContain(purpose);
    const gated = (when: string) =>
      workflow.replace(
        purpose,
        `${purpose}    entryGates:\n      - type: notes\n    exitGates:\n      - type: notes\n        scope: all\n        when: [${when}]\n`,
      );

    const valid = await loadDefinitions(
      new MemoryDefinitionSource({ ...files, 'workflow/task-standard.yaml': gated('pass') }),
      createDefaultDefinitionRegistry(),
    );
    expect([...(valid.invalid.get('workflow') ?? [])]).toEqual([]);
    const review = resolveExecutionCatalogue(valid)
      .workflow('task-standard')
      ?.steps.find((step) => step.id === 'review');
    expect(review?.kind === 'work' ? review.annotations : undefined).toMatchObject({
      entryGates: [{ id: 'entry-1', type: 'notes', scope: 'specification' }],
      exitGates: [{ id: 'exit-1', type: 'notes', scope: 'all', when: ['pass'] }],
    });

    const invalid = await loadDefinitions(
      new MemoryDefinitionSource({ ...files, 'workflow/task-standard.yaml': gated('nope') }),
      createDefaultDefinitionRegistry(),
    );
    expect([...(invalid.invalid.get('workflow') ?? [])]).toEqual(['task-standard']);
  });
});
