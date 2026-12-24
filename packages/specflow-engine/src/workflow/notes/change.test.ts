import type { AgentNoteChange } from '@nevo/specflow-contracts/documents';
import { beforeAll, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { TASK_MAIN_DOCUMENT, type TaskManifest } from '../../tasks/resource/model';
import { memoryAgentDependencies } from '../agent/memory.test-support';
import { startAgentAttempt } from '../agent/start';
import { abandonSpecification } from '../operations/abandon';
import {
  SPEC,
  memoryDependencies,
  owner,
  seedExecutionCatalogue,
  specification,
  specificationWithTasks,
  startSpecification,
  task,
  work,
} from '../operations/operations.test-support';
import type { OwnerChangeEvent } from '../operations/post-actions';
import { setTaskStatus } from '../operations/task-status';
import type { AgentActor } from '../state/model';
import type { ExecutionChange } from '../state/store';
import { agentNote, agentNoteEvent } from '../state/store-contract.test-support';
import { changeAgentNote, type AgentNoteChanger } from './change';
import { listAgentNotes, readAgentNote } from './read';

let catalogue: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const NOTE = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const byOwner: AgentNoteChanger = { kind: 'owner', specId: SPEC, actor: owner };
const implemented: AgentNoteChange = {
  kind: 'resolve',
  resolution: 'implemented',
  reason: '  Fixed the locale in the login form.  ',
};
const reopen: AgentNoteChange = { kind: 'reopen', reason: 'The fix is not there.' };

/** A memory workflow (Specification started, or with Tasks) holding one note about `target`. */
async function withNote(options: { tasks?: boolean; target?: string } = {}) {
  const workflow = memoryDependencies(catalogue);
  const ownerChanges: OwnerChangeEvent[] = [];
  const dependencies = {
    ...workflow,
    postActions: {
      afterStepFinished: () => Promise.resolve([]),
      afterOwnerChange: (event: OwnerChangeEvent) => {
        ownerChanges.push(event);

        return Promise.resolve([
          { action: 'commit-execution-state' as const, status: 'skipped' as const, reason: 'x' },
        ]);
      },
    },
  };
  if (options.tasks) {
    await specificationWithTasks(workflow);
  } else {
    await startSpecification(workflow, owner);
  }

  const note = agentNote(NOTE, '2026-12-10T08:00:00.000Z');
  await workflow.store.apply(SPEC, {
    notes: [options.target !== undefined ? { ...note, target: { taskId: options.target } } : note],
  });

  return { workflow: dependencies, ownerChanges };
}

const draftOf = (taskId: string): TaskManifest => ({
  id: taskId,
  title: taskId,
  type: 'implementation',
  status: 'draft',
  dependsOn: [],
  origin: { kind: 'produced', step: 'breakdown', attempt: 1 },
  documents: [{ ...TASK_MAIN_DOCUMENT }],
});

const change = (
  workflow: Parameters<typeof changeAgentNote>[0],
  eventId: string,
  given: AgentNoteChange,
  by: AgentNoteChanger = byOwner,
) => changeAgentNote(workflow, { by, noteId: NOTE, eventId, change: given });

describe('changeAgentNote', () => {
  it('records the owner’s resolution as an event, replays it, commits it as an owner change and refuses a second close', async () => {
    const { workflow, ownerChanges } = await withNote();
    const resolved = await change(workflow, id(1), implemented);

    expect(resolved).toMatchObject({
      kind: 'recorded',
      event: {
        schemaVersion: 1,
        id: id(1),
        noteId: NOTE,
        previous: null,
        author: { kind: 'owner', actorId: 'owner', trust: 'local' },
        change: {
          kind: 'resolve',
          resolution: 'implemented',
          reason: 'Fixed the locale in the login form.',
        },
      },
      entry: { state: { status: 'done', storedStatus: 'done', statusEventId: id(1) } },
      postActions: [{ action: 'commit-execution-state' }],
    });
    expect(resolved.event.actor).toBeUndefined();
    expect(ownerChanges).toEqual([
      { subject: specification, operationIds: [id(1)], phrase: 'resolve an agent note' },
    ]);

    // The same request again: replayed, nothing written or committed again.
    expect(await change(workflow, id(1), implemented)).toMatchObject({
      kind: 'replayed',
      event: resolved.event,
    });
    expect(ownerChanges).toHaveLength(1);
    await expect(change(workflow, id(1), reopen)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_EXISTS',
    });
    await expect(change(workflow, NOTE, reopen)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_EXISTS',
    });
    await expect(change(workflow, id(2), implemented)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_STATE_INVALID',
    });
    await expect(change(workflow, id(2), { kind: 'reject', reason: 'No.' })).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_STATE_INVALID',
    });

    const reopened = await change(workflow, id(2), reopen);
    expect(reopened.event.previous).toBe(id(1));
    expect(reopened.entry.state).toMatchObject({ status: 'open', statusEventId: id(2) });
    await expect(change(workflow, id(3), reopen)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_STATE_INVALID',
    });
    expect((await readAgentNote(workflow, SPEC, NOTE)).events.map((event) => event.id)).toEqual([
      id(1),
      id(2),
    ]);
  });

  it.each<[string, AgentNoteChange]>([
    ['a resolve without a reason', { ...implemented, reason: '   ' }],
    ['a reopen without a reason', { kind: 'reopen', reason: ' ' }],
    [
      'a task resolution without its Task',
      { kind: 'resolve', resolution: 'task-created', reason: 'x' },
    ],
    ['a Task on another resolution', { ...implemented, taskId: 'api' }],
    [
      'a Task that is not registered',
      { kind: 'resolve', resolution: 'task-updated', reason: 'x', taskId: 'nope' },
    ],
    ['a ref outside the checkout', { kind: 'reject', reason: 'x', refs: [{ path: '../a' }] }],
    ['a target Task that is not registered', { kind: 'retarget', targetTaskId: 'nope' }],
    ['a field the change has not', { ...implemented, source: 'forged' } as never],
  ])('refuses %s', async (_case, given) => {
    const { workflow } = await withNote({ tasks: true });

    await expect(change(workflow, id(1), given)).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
    });
    expect((await readAgentNote(workflow, SPEC, NOTE)).events).toEqual([]);
  });

  it('refuses an unknown note and an ended Specification', async () => {
    const { workflow } = await withNote();
    await expect(
      changeAgentNote(workflow, { by: byOwner, noteId: id(99), eventId: id(1), change: reopen }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_SUBJECT_NOT_FOUND' });

    const ended = await withNote();
    await abandonSpecification(ended.workflow, { specId: SPEC, reason: 'Dropped.', actor: owner });
    await expect(change(ended.workflow, id(1), implemented)).rejects.toMatchObject({
      code: 'WORKFLOW_SPECIFICATION_ENDED',
    });
  });

  it('changes a note that changed over 50 times, and lists its whole history', async () => {
    const { workflow } = await withNote();
    const events = Array.from({ length: 60 }, (_, index) =>
      agentNoteEvent(
        id(100 + index),
        NOTE,
        new Date(Date.UTC(2026, 11, 10, 9, index)).toISOString(),
        index % 2 === 0 ? { kind: 'reject', reason: 'No.' } : reopen,
        index === 0 ? null : id(99 + index),
      ),
    );
    await workflow.store.apply(SPEC, { noteEvents: events });

    await change(workflow, id(1), implemented);

    const { notes } = await listAgentNotes(workflow, SPEC);
    expect(notes[0]?.events).toHaveLength(61);
    expect(notes[0]?.state).toMatchObject({ status: 'done', statusEventId: id(1) });
  });

  it('reads a Task resolution open again once its Task is cancelled, and resolves it again without a reopen', async () => {
    const { workflow } = await withNote({ tasks: true });
    const createdApi = {
      kind: 'resolve',
      resolution: 'task-created',
      reason: 'Task api covers it.',
      taskId: 'api',
    } as const;
    const first = await change(workflow, id(1), createdApi);
    // The Task's title is stored with the resolution (a snapshot), and is not part of the request.
    expect(first.event.change).toEqual({ ...createdApi, taskTitle: expect.any(String) as string });
    expect((await change(workflow, id(1), createdApi)).kind).toBe('replayed');
    expect((await listAgentNotes(workflow, SPEC)).counts).toEqual({
      open: 1,
      done: 0,
      rejected: 0,
      outside: 0,
      attention: 0,
      planned: 1,
      decisions: { awaitingOwner: 0, awaitingExecution: 0 },
    });

    await setTaskStatus(workflow, {
      specId: SPEC,
      taskId: 'api',
      status: 'cancelled',
      reason: 'Not needed.',
      actor: owner,
    });
    const listed = await listAgentNotes(workflow, SPEC, { status: 'open' });
    expect(listed.counts).toEqual({
      open: 1,
      done: 0,
      rejected: 0,
      outside: 0,
      attention: 1,
      planned: 0,
      decisions: { awaitingOwner: 0, awaitingExecution: 0 },
    });
    expect(listed.notes[0]?.state).toMatchObject({
      status: 'open',
      storedStatus: 'done',
      reopened: { reason: 'task-cancelled', taskId: 'api' },
      attention: { kind: 'review', reason: 'task-cancelled' },
    });
    // A cancelled Task cannot be the resolution's Task; a reopen is not needed (it is open).
    await expect(
      change(workflow, id(2), {
        kind: 'resolve',
        resolution: 'task-updated',
        reason: 'x',
        taskId: 'api',
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    await expect(change(workflow, id(2), reopen)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_STATE_INVALID',
    });
    // Nor can an open note be parked on a cancelled Task, where no agent would handle it.
    await expect(
      change(workflow, id(2), { kind: 'retarget', targetTaskId: 'api' }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    const again = await change(workflow, id(2), {
      kind: 'resolve',
      resolution: 'task-updated',
      reason: 'Task screen now covers it.',
      taskId: 'screen',
    });
    expect(again.event.previous).toBe(id(1));
    expect(again.entry.state).toMatchObject({
      status: 'open',
      storedStatus: 'done',
      statusEventId: id(2),
      plan: { by: 'resolution', tasks: [{ taskId: 'screen' }] },
    });
    expect(again.entry.state.reopened).toBeUndefined();
  });

  it('retargets a note without closing it, refuses a change to the same target, and filters by the new target', async () => {
    const { workflow } = await withNote({ tasks: true });
    await expect(
      change(workflow, id(1), { kind: 'retarget', targetTaskId: null }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_STATE_INVALID' });

    const moved = await change(workflow, id(1), {
      kind: 'retarget',
      targetTaskId: 'api',
      reason: '  ',
    });
    expect(moved.event.change).toEqual({ kind: 'retarget', targetTaskId: 'api' });
    expect(moved.entry.state).toMatchObject({ status: 'open', target: { taskId: 'api' } });
    expect((await listAgentNotes(workflow, SPEC, { targetTaskId: 'api' })).notes).toHaveLength(1);
    expect((await listAgentNotes(workflow, SPEC, { scope: 'specification' })).notes).toEqual([]);
    expect(() =>
      listAgentNotes(workflow, SPEC, { targetTaskId: 'api', scope: 'specification' }),
    ).toThrow(expect.objectContaining({ code: 'WORKFLOW_INPUT_INVALID' }) as Error);
  });

  it('reads an open note about a cancelled Task as about the Specification, and moves it explicitly', async () => {
    const { workflow } = await withNote({ tasks: true, target: 'api' });
    await setTaskStatus(workflow, {
      specId: SPEC,
      taskId: 'api',
      status: 'cancelled',
      reason: 'Not needed.',
      actor: owner,
    });

    const listed = await listAgentNotes(workflow, SPEC, { scope: 'specification' });
    expect(listed.notes.map((entry) => entry.state)).toEqual([
      expect.objectContaining({
        status: 'open',
        target: {},
        fallback: {
          reason: 'task-cancelled',
          taskId: 'api',
          taskTitle: expect.any(String) as unknown,
        },
      }),
    ]);
    expect((await listAgentNotes(workflow, SPEC, { targetTaskId: 'api' })).notes).toEqual([]);

    // The recorded target is api: moving it back there is refused (no agent of api will handle
    // it), to the Specification is not.
    await expect(
      change(workflow, id(1), { kind: 'retarget', targetTaskId: 'api' }),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
      message: expect.stringContaining(
        'was recorded about Task api, which was cancelled',
      ) as unknown,
    });
    const moved = await change(workflow, id(2), { kind: 'retarget', targetTaskId: null });
    expect(moved.entry.state.target).toEqual({});
    expect(moved.entry.state.fallback).toBeUndefined();
  });

  it('joins a forked history with the next change', async () => {
    const { workflow } = await withNote();
    await workflow.store.apply(SPEC, {
      noteEvents: [
        agentNoteEvent(id(1), NOTE, '2026-12-10T09:00:00.000Z'),
        agentNoteEvent(id(2), NOTE, '2026-12-10T09:01:00.000Z', { kind: 'reject', reason: 'No.' }),
      ],
    });
    expect((await readAgentNote(workflow, SPEC, NOTE)).state).toMatchObject({
      status: 'open',
      diverged: { heads: [{ eventId: id(1) }, { eventId: id(2) }] },
    });

    const joined = await change(workflow, id(3), implemented);
    expect(joined.event).toMatchObject({ previous: id(2), supersedes: [id(1)] });
    expect(joined.entry.state).toMatchObject({ status: 'done', revision: id(3) });
    expect(joined.entry.state.diverged).toBeUndefined();
  });

  it('finishes a pending change on a replay', async () => {
    const { workflow } = await withNote();
    await change(workflow, id(1), implemented);
    const applied: ExecutionChange[] = [];
    const spied = {
      ...workflow,
      holds: { ...workflow.holds, pendingExecutionChange: () => Promise.resolve(true) },
      store: {
        ...workflow.store,
        apply: (specId: string, given: ExecutionChange) => {
          applied.push(given);

          return workflow.store.apply(specId, given);
        },
      },
    };

    expect((await change(spied, id(1), implemented)).kind).toBe('replayed');
    expect(applied).toEqual([{}]);
  });

  it('plans and postpones only for the owner, and only an open note', async () => {
    const { workflow } = await withNote({ tasks: true });
    const plan: AgentNoteChange = { kind: 'plan', taskIds: ['api', 'screen'] };
    const later: AgentNoteChange = { kind: 'postpone', until: 'later' };
    const bySession: AgentNoteChanger = {
      kind: 'session',
      specId: SPEC,
      sessionId: 's-1',
      actor: { class: 'agent', details: { provider: 'claude', sessionId: 's-1' } },
    };
    for (const given of [plan, later]) {
      await expect(change(workflow, id(1), given, bySession)).rejects.toMatchObject({
        code: 'WORKFLOW_OWNER_DECISION_REQUIRED',
      });
    }

    const invalid: AgentNoteChange[] = [
      { kind: 'plan', taskIds: ['api', 'nope'] },
      { kind: 'postpone', until: 'outside', reason: '  ' },
    ];
    for (const given of invalid) {
      await expect(change(workflow, id(1), given)).rejects.toMatchObject({
        code: 'WORKFLOW_INPUT_INVALID',
      });
    }

    const planned = await change(workflow, id(1), plan);
    expect(planned.event.schemaVersion).toBe(3);
    expect(planned.entry.state).toMatchObject({ status: 'open', plan: { by: 'plan' } });
    expect(planned.entry.state.attention).toBeUndefined();
    expect((await change(workflow, id(1), plan)).kind).toBe('replayed');
    await expect(change(workflow, id(2), plan)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_STATE_INVALID',
    });

    const postponed = await change(workflow, id(2), later);
    expect(postponed.entry.state.plan).toBeUndefined();
    expect(postponed.entry.state.attention).toBeUndefined();
    await expect(
      change(workflow, id(3), { kind: 'retarget', targetTaskId: null }, bySession),
    ).rejects.toMatchObject({ code: 'WORKFLOW_OWNER_DECISION_REQUIRED' });
    const agentsTry: AgentNoteChange[] = [
      { kind: 'resolve', resolution: 'task-created', taskId: 'api', reason: 'In api.' },
      { kind: 'escalate', reason: 'Which way?' },
    ];
    for (const given of agentsTry) {
      await expect(change(workflow, id(3), given, bySession)).rejects.toMatchObject({
        code: 'WORKFLOW_OWNER_DECISION_REQUIRED',
      });
    }

    const back = await change(workflow, id(3), { kind: 'retarget', targetTaskId: null });
    expect(back.entry.state.attention).toEqual({ kind: 'review', reason: 'new' });

    await change(workflow, id(4), { kind: 'postpone', until: 'outside', reason: 'Next one.' });
    expect((await listAgentNotes(workflow, SPEC)).counts).toMatchObject({ open: 0, outside: 1 });
    await expect(change(workflow, id(5), plan)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_STATE_INVALID',
    });
    await expect(change(workflow, id(5), reopen, bySession)).rejects.toMatchObject({
      code: 'WORKFLOW_OWNER_DECISION_REQUIRED',
    });
    expect((await change(workflow, id(5), reopen)).entry.state.attention).toEqual({
      kind: 'review',
      reason: 'reopened',
    });
  });

  it('refuses to resolve a note into a Task that finished, naming what closes it', async () => {
    const { workflow } = await withNote({ tasks: true });
    for (let run = 0; run < 2; run += 1) {
      await work(workflow, task('api'), run === 0 ? {} : { result: 'pass' }, owner);
    }

    await expect(
      change(workflow, id(1), {
        kind: 'resolve',
        resolution: 'task-updated',
        taskId: 'api',
        reason: 'In api.',
      }),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
      message: expect.stringMatching(/has finished.*implemented or already-addressed/) as string,
    });
  });

  it('moves a note out of the Task it was resolved into, and says why when an agent of it does', async () => {
    const intoApi: AgentNoteChange = {
      kind: 'resolve',
      resolution: 'task-created',
      taskId: 'api',
      reason: 'In api.',
    };
    const { workflow } = await withNote({ tasks: true });
    await change(workflow, id(1), intoApi);
    const moved = await change(workflow, id(2), { kind: 'retarget', targetTaskId: 'screen' });
    expect(moved.entry.state).toMatchObject({
      storedStatus: 'open',
      target: { taskId: 'screen' },
      plan: { by: 'target', tasks: [{ taskId: 'screen' }] },
    });

    // One stored before the end of a Task stopped closing notes keeps its reading: reopen it.
    const older = await withNote({ tasks: true });
    await older.workflow.store.apply(SPEC, {
      noteEvents: [
        { ...agentNoteEvent(id(1), NOTE, '2026-12-10T09:00:00.000Z', intoApi), schemaVersion: 1 },
      ],
    });
    await expect(
      change(older.workflow, id(2), { kind: 'retarget', targetTaskId: 'screen' }),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_STATE_INVALID',
      message: expect.stringContaining('reopen it first') as string,
    });
  });

  it('lets the owner give a postponed note to a Task, or ask for their own decision on it', async () => {
    const owners: AgentNoteChange[] = [
      { kind: 'resolve', resolution: 'task-created', taskId: 'api', reason: 'In api.' },
      { kind: 'escalate', reason: 'Which way?' },
    ];
    for (const given of owners) {
      const { workflow } = await withNote({ tasks: true });
      await change(workflow, id(1), { kind: 'postpone', until: 'later' });
      expect((await change(workflow, id(2), given)).entry.state.postponed).toBeUndefined();
    }
  });

  it('lets an agent resolve a postponed note that came back into the Task it drafts for it', async () => {
    const { workflow } = await withNote({ tasks: true });
    await change(workflow, id(1), { kind: 'postpone', until: 'later' });
    const { index } = await workflow.store.read(SPEC);
    for (const { id: taskId } of index!.value.tasks) {
      await setTaskStatus(workflow, {
        specId: SPEC,
        taskId,
        status: 'cancelled',
        reason: 'Not needed.',
        actor: owner,
      });
    }

    await workflow.store.apply(SPEC, {
      index: { expected: index!.revision, next: { tasks: [...index!.value.tasks, { id: 'new' }] } },
      manifests: [{ taskId: 'new', expected: null, next: draftOf('new') }],
      documents: [{ taskId: 'new', path: 'task.md', text: '# new\n' }],
    });
    const byAgent: AgentNoteChanger = {
      kind: 'session',
      specId: SPEC,
      sessionId: 's-1',
      actor: { class: 'agent', details: { provider: 'claude', sessionId: 's-1' } },
    };
    const resolved = await change(
      workflow,
      id(2),
      { kind: 'resolve', resolution: 'task-created', taskId: 'new', reason: 'In the new Task.' },
      byAgent,
    );
    expect(resolved.entry.state).toMatchObject({
      plan: { by: 'resolution', tasks: [{ taskId: 'new' }] },
    });
  });

  it('refuses to postpone for later when no Task has work left', async () => {
    const { workflow } = await withNote({ tasks: true });
    for (const taskId of (await workflow.store.read(SPEC)).index!.value.tasks.map((t) => t.id)) {
      await setTaskStatus(workflow, {
        specId: SPEC,
        taskId,
        status: 'cancelled',
        reason: 'Not needed.',
        actor: owner,
      });
    }

    await expect(
      change(workflow, id(1), { kind: 'postpone', until: 'later' }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_STATE_INVALID' });
  });

  describe('by an agent', () => {
    const writer: AgentActor = {
      class: 'agent',
      details: { archetype: 'implementer', provider: 'claude', model: 'opus', sessionId: 's-1' },
    };

    it('records a Session’s change with its Session as the author and its agent', async () => {
      const { workflow, ownerChanges } = await withNote();
      const bySession: AgentNoteChanger = {
        kind: 'session',
        specId: SPEC,
        sessionId: 's-chat',
        actor: writer,
      };
      const rejected = await change(
        workflow,
        id(1),
        { kind: 'reject', reason: 'Duplicate.' },
        bySession,
      );

      expect(rejected.event).toMatchObject({
        author: { kind: 'session', sessionId: 's-chat' },
        actor: { archetype: 'implementer', provider: 'claude', model: 'opus' },
      });
      expect(rejected.postActions).toBeUndefined();
      expect(ownerChanges).toEqual([]);
      // The same id from someone else is another change.
      await expect(
        change(workflow, id(1), { kind: 'reject', reason: 'Duplicate.' }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_EXISTS' });
    });

    it('lets a Task attempt change only the notes about its Task, and move them away', async () => {
      const { dependencies, workflow } = memoryAgentDependencies(catalogue, ATTEMPT_ID);
      await specificationWithTasks(workflow);
      const entry = catalogue.workflow(catalogue.taskType('implementation')!.workflow)!.entryStep;
      await startAgentAttempt(dependencies, {
        subject: task('api'),
        archetype: 'feature',
        actor: writer,
        expected: { step: entry },
        workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
        turn: { invocationId: '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03', turnId: 'turn-1' },
      });
      const byAttempt: AgentNoteChanger = {
        attemptId: ATTEMPT_ID,
        subject: task('api'),
        sessionId: 's-1',
        actor: writer,
      };
      const note = agentNote(NOTE, '2026-12-10T08:00:00.000Z');
      await workflow.store.apply(SPEC, { notes: [note] });

      await expect(change(workflow, id(1), implemented, byAttempt)).rejects.toMatchObject({
        code: 'WORKFLOW_NOTE_OUT_OF_SCOPE',
      });
      await change(workflow, id(1), { kind: 'retarget', targetTaskId: 'api' });
      await expect(
        change(workflow, id(2), implemented, { ...byAttempt, attemptId: 'other' }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_MISMATCH' });

      const resolved = await change(workflow, id(2), implemented, byAttempt);
      expect(resolved.event.author).toEqual({
        kind: 'attempt',
        step: entry,
        stepTitle: expect.any(String) as unknown,
        attempt: 1,
        attemptId: ATTEMPT_ID,
        sessionId: 's-1',
        taskId: 'api',
      });
      await change(workflow, id(3), reopen, byAttempt);
      await change(workflow, id(4), { kind: 'retarget', targetTaskId: 'screen' }, byAttempt);
      await expect(change(workflow, id(5), implemented, byAttempt)).rejects.toMatchObject({
        code: 'WORKFLOW_NOTE_OUT_OF_SCOPE',
      });
      expect((await readAgentNote(workflow, SPEC, NOTE)).state).toMatchObject({
        status: 'open',
        target: { taskId: 'screen' },
      });
    });
  });
});
