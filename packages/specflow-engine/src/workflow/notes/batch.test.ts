import { beforeAll, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { abandonSpecification } from '../operations/abandon';
import {
  SPEC,
  memoryDependencies,
  owner,
  seedExecutionCatalogue,
  specificationWithTasks,
} from '../operations/operations.test-support';
import type { OwnerChangeEvent } from '../operations/post-actions';
import { agentNote } from '../state/store-contract.test-support';
import { changeAgentNotes, type SharedNoteChange } from './batch';
import { changeAgentNote } from './change';
import { listAgentNotes } from './read';

let catalogue: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const noteId = (n: number) => `0b9a8c7d-6e5f-4a3b-9c2d-${String(n).padStart(12, '0')}`;
const by = { kind: 'owner', specId: SPEC, actor: owner } as const;
const toApi: SharedNoteChange = { kind: 'plan', taskIds: ['api'] };

/** A workflow with Tasks and three open notes; `commits` collects the owner's post actions. */
async function withNotes() {
  const workflow = memoryDependencies(catalogue);
  const commits: OwnerChangeEvent[] = [];
  await specificationWithTasks(workflow);
  await workflow.store.apply(SPEC, {
    notes: [1, 2, 3].map((n) => agentNote(noteId(n), `2026-12-10T08:0${String(n)}:00.000Z`)),
  });

  return {
    commits,
    workflow: {
      ...workflow,
      postActions: {
        afterStepFinished: () => Promise.resolve([]),
        afterOwnerChange: (event: OwnerChangeEvent) => {
          commits.push(event);

          return Promise.resolve([]);
        },
      },
    },
  };
}

const seen = (...numbers: number[]) =>
  numbers.map((n) => ({ noteId: noteId(n), revision: noteId(n) }));

describe('changeAgentNotes', () => {
  it('changes the notes with one event each and one commit, and refuses only the one that changed since', async () => {
    const { workflow, commits } = await withNotes();
    await changeAgentNote(workflow, {
      by,
      noteId: noteId(2),
      eventId: '00000000-0000-4000-8000-000000000001',
      change: { kind: 'reject', reason: 'No.' },
    });
    commits.length = 0;

    const request = { by, requestId: 'request-1', notes: seen(1, 2, 3), change: toApi };
    const result = await changeAgentNotes(workflow, request);

    expect(result.notes).toMatchObject([
      { noteId: noteId(1), kind: 'recorded', entry: { state: { plan: { by: 'plan' } } } },
      { noteId: noteId(2), kind: 'refused', code: 'WORKFLOW_NOTE_CHANGED' },
      { noteId: noteId(3), kind: 'recorded' },
    ]);
    expect(commits).toHaveLength(1);
    const listed = await listAgentNotes(workflow, SPEC, { view: 'planned' });
    expect(listed.notes.map((entry) => [entry.note.id, entry.events.length])).toEqual([
      [noteId(1), 1],
      [noteId(3), 1],
    ]);
    expect(listed.counts).toMatchObject({ planned: 2, attention: 0, rejected: 1 });

    // The same request again writes nothing more.
    const again = await changeAgentNotes(workflow, request);
    expect(again.operationId).toBe(result.operationId);
    expect(again.notes.map((note) => note.kind)).toEqual(['replayed', 'refused', 'replayed']);
    expect(commits).toHaveLength(1);
    await expect(
      changeAgentNotes(workflow, { ...request, change: { kind: 'reject', reason: 'No.' } }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_EXISTS' });
  });

  it('refuses a decision request alone: a batch never answers it', async () => {
    const { workflow } = await withNotes();
    const escalated = await changeAgentNote(workflow, {
      by,
      noteId: noteId(1),
      eventId: '00000000-0000-4000-8000-000000000001',
      change: { kind: 'escalate', reason: 'Which way?' },
    });
    const result = await changeAgentNotes(workflow, {
      by,
      requestId: 'request-1',
      notes: [{ noteId: noteId(1), revision: escalated.event.id }, ...seen(2)],
      change: { kind: 'postpone', until: 'later' },
    });

    expect(result.notes).toMatchObject([
      { kind: 'refused', code: 'WORKFLOW_NOTE_STATE_INVALID' },
      { kind: 'recorded' },
    ]);
  });

  it('writes nothing for a Task that takes no notes, a note named twice, or an ended Specification', async () => {
    const { workflow } = await withNotes();
    const request = { by, requestId: 'request-1', notes: seen(1, 2), change: toApi };
    for (const invalid of [
      { ...request, change: { kind: 'plan' as const, taskIds: ['api', 'nope'] } },
      { ...request, notes: seen(1, 1) },
    ]) {
      await expect(changeAgentNotes(workflow, invalid)).rejects.toMatchObject({
        code: 'WORKFLOW_INPUT_INVALID',
      });
    }

    expect((await listAgentNotes(workflow, SPEC)).counts.attention).toBe(3);

    await abandonSpecification(workflow, { specId: SPEC, reason: 'Dropped.', actor: owner });
    await expect(changeAgentNotes(workflow, request)).rejects.toMatchObject({
      code: 'WORKFLOW_SPECIFICATION_ENDED',
    });
    // Nothing needs the owner's attention in an ended Specification,
    // and what it left open is not planned either.
    const left = await listAgentNotes(workflow, SPEC, { view: 'planned' });
    expect(left.notes).toEqual([]);
    expect(left.counts).toMatchObject({ open: 3, attention: 0, planned: 0 });
  });
});
