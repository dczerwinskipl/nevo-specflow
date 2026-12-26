import type { AgentNoteChange, AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import { beforeAll, describe, expect, it } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../definitions/shipped-registry';
import { loadDefinitions } from '../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../specs/definitions/test-support';
import { confirmAgentResult } from '../agent/confirmation/confirmation';
import { finalizeAgentAttempt } from '../agent/finalize/finalize';
import { memoryAgentDependencies } from '../agent/memory.test-support';
import { proposeAgentFinish } from '../agent/proposal/propose';
import { startAgentAttempt } from '../agent/start';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../definitions/catalogue';
import { abandonSpecification } from '../operations/abandon';
import { inspectActions } from '../operations/actions';
import {
  SPEC,
  owner,
  positionOf,
  seedDefinitionFiles,
  specificationWithTasks,
  task,
  work,
} from '../operations/operations.test-support';
import type { AgentActor } from '../state/model';
import { agentNote, agentNoteEvent } from '../state/store-contract.test-support';
import { changeAgentNotes } from './batch';
import { changeAgentNote, type AgentNoteChanger } from './change';
import { listAgentNotes } from './read';
import { selectStepNotes } from './step-notes';

/** The seed definitions; `confirmed`: the owner confirms the review that completes a Task. */
let catalogue: ExecutionCatalogue;
let confirmed: ExecutionCatalogue;

beforeAll(async () => {
  const load = async (files: Record<string, string>) =>
    resolveExecutionCatalogue(
      await loadDefinitions(new MemoryDefinitionSource(files), createDefaultDefinitionRegistry()),
    );
  const files = await seedDefinitionFiles();
  catalogue = await load(files);
  confirmed = await load({
    ...files,
    'workflow/task-standard.yaml': (files['workflow/task-standard.yaml'] ?? '').replace(
      '        to: { terminal: completed }\n',
      '        to: { terminal: completed }\n        confirmation: owner\n',
    ),
  });
});

const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const reviewer: AgentActor = {
  class: 'agent',
  details: { archetype: 'reviewer', provider: 'codex', sessionId: 'session-r' },
};
const byOwner: AgentNoteChanger = { kind: 'owner', specId: SPEC, actor: owner };

/** Both Tasks approved; `api` implemented, unless `step` says its first agent attempt is `implement`. */
async function withTasks(definitions = catalogue, step: 'implement' | 'review' = 'review') {
  const fixture = memoryAgentDependencies(definitions, ATTEMPT_ID);
  const { dependencies, workflow, claims, state } = fixture;
  await specificationWithTasks(workflow);
  if (step === 'review') {
    await work(workflow, task('api'));
  }

  const turn = {
    attemptId: ATTEMPT_ID,
    invocationId: INVOCATION,
    actor: reviewer,
    subject: task('api'),
    step,
    attempt: 1,
  } as const;
  let event = 100;
  const change = (by: AgentNoteChanger, note: number, given: AgentNoteChange) =>
    changeAgentNote(workflow, { by, noteId: id(note), eventId: id((event += 1)), change: given });

  return {
    ...fixture,
    /** An agent starts the current step of `api`. */
    start: async () => {
      claims.set(INVOCATION, { phase: 'dispatched' });
      await startAgentAttempt(dependencies, {
        subject: turn.subject,
        archetype: 'feature',
        actor: reviewer,
        expected: { step },
        workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
        turn: { invocationId: INVOCATION, turnId: 'turn-1' },
      });
    },
    /** A note about `target` recorded now. */
    note: (n: number, target?: string) =>
      workflow.store.apply(SPEC, {
        notes: [
          {
            ...agentNote(id(n), workflow.now().toISOString()),
            title: `Note ${String(n)}`,
            target: target !== undefined ? { taskId: target } : {},
          },
        ],
      }),
    byOwner: (note: number, given: AgentNoteChange) => change(byOwner, note, given),
    byAgent: (note: number, given: AgentNoteChange) =>
      change({ ...turn, sessionId: 'session-r' }, note, given),
    /** The change as an earlier attempt of `taskId` recorded it. */
    byEarlier: async (note: number, taskId: string, given: AgentNoteChange) => {
      const { events } = (await listAgentNotes(workflow, SPEC)).notes.find(
        (entry) => entry.note.id === id(note),
      )!;

      return workflow.store.apply(SPEC, {
        noteEvents: [
          {
            ...agentNoteEvent(
              id((event += 1)),
              id(note),
              workflow.now().toISOString(),
              given as AgentNoteEvent['change'],
              events.at(-1)?.id ?? null,
            ),
            author: {
              kind: 'attempt',
              step: 'implement',
              attempt: 1,
              attemptId: `earlier-${taskId}`,
              sessionId: 'session-i',
              taskId,
            },
          },
        ],
      });
    },
    submit: (result = 'pass') => proposeAgentFinish(dependencies, { turn, input: { result } }),
    finalize: () => {
      state.claimDispatched = false;

      return finalizeAgentAttempt(dependencies, {
        attemptId: ATTEMPT_ID,
        intent: { operationId: INVOCATION, ownerId: 'session-r', binding: 'c'.repeat(64) },
        receipt: { invocationId: INVOCATION, process: 'stopped', outcome: 'completed' },
      });
    },
    /** Each note's status, and why it needs the owner. */
    states: async () => {
      const { notes } = await listAgentNotes(workflow, SPEC);

      return Object.fromEntries(
        notes.map(({ note, state: { status, attention } }) => [
          note.title,
          [status, attention?.reason],
        ]),
      );
    },
    noteState: async (n: number) =>
      (await listAgentNotes(workflow, SPEC)).notes.find(({ note }) => note.id === id(n))!.state,
  };
}

const done: AgentNoteChange = { kind: 'resolve', resolution: 'implemented', reason: 'Fixed.' };
const notDone: AgentNoteChange = {
  kind: 'retarget',
  targetTaskId: null,
  reason: 'It needs a schema change.',
};
const intoApi: AgentNoteChange = {
  kind: 'resolve',
  resolution: 'task-updated',
  taskId: 'api',
  reason: 'The API Task covers it.',
};

describe('the notes of a Task an agent completes', () => {
  it('brings back every note recorded while the attempt runs, and closes none', async () => {
    const f = await withTasks();
    await f.start();
    // Three ways to give a note to the Task: about it, planned in it, resolved into it.
    await f.note(1, 'api');
    await f.note(2);
    await f.byOwner(2, { kind: 'plan', taskIds: ['api'] });
    await f.note(3);
    await f.byOwner(3, intoApi);
    expect((await f.noteState(1)).plan?.tasks).toEqual([
      { taskId: 'api', taskTitle: 'API', progress: 'in-progress' },
    ]);

    const submitted = await f.submit();
    expect(submitted.notices).toEqual([
      {
        code: 'notes-unaccounted',
        paths: [],
        message: expect.stringContaining('after this attempt started') as string,
      },
    ]);
    for (const n of [1, 2, 3]) {
      expect(submitted.notices[0]?.message).toContain(`${id(n)} "Note ${String(n)}"`);
    }

    await f.finalize();
    expect(await positionOf(f.workflow, task('api'))).toMatchObject({ state: 'terminal' });
    expect(await f.states()).toEqual({
      'Note 1': ['open', 'task-finished'],
      'Note 2': ['open', 'task-finished'],
      'Note 3': ['open', 'task-finished'],
    });
  });

  it('refuses the finish while a note given before it has no statement, with both answers for each', async () => {
    const f = await withTasks();
    await f.note(1, 'api');
    await f.note(2);
    await f.byOwner(2, intoApi);
    await f.start();
    expect((await f.noteState(1)).plan?.tasks[0]).toMatchObject({ inWork: true });

    const message = await f.submit().then(
      () => 'accepted',
      (error: Error & { code: string }) => `${error.code}: ${error.message}`,
    );
    expect(message.split('\n')).toEqual([
      'WORKFLOW_NOTES_UNACCOUNTED: This result completes Task api, and nothing says what happened to 2 notes given to it. Say for each one whether it is done, then finish again:',
      `- ${id(1)} "Note 1"`,
      `  done: nevo-specflow notes resolve ${SPEC} ${id(1)} --as implemented --reason "<what you did>" (or --as already-addressed)`,
      `  not done: nevo-specflow notes edit ${SPEC} ${id(1)} --specification --reason "<why>"`,
      `- ${id(2)} "Note 2"`,
      `  done: nevo-specflow notes resolve ${SPEC} ${id(2)} --as implemented --reason "<what you did>" (or --as already-addressed)`,
      `  not done: nevo-specflow notes reopen ${SPEC} ${id(2)} --reason "<why>"`,
    ]);

    // One done, one not done with the reason: the finish goes through, and the owner reads why.
    await f.byAgent(1, done);
    await expect(f.submit()).rejects.toMatchObject({ code: 'WORKFLOW_NOTES_UNACCOUNTED' });
    await f.byAgent(2, { kind: 'reopen', reason: 'It needs a schema change.' });
    expect((await f.submit()).notices).toEqual([]);
    await f.finalize();
    expect(await f.states()).toEqual({
      'Note 1': ['done', undefined],
      'Note 2': ['open', 'task-declined'],
    });
    expect((await f.noteState(2)).declined).toMatchObject({
      taskId: 'api',
      taskTitle: 'API',
      reason: 'It needs a schema change.',
    });
  });

  it('takes no statement without its text: done, rejected or not done', async () => {
    const f = await withTasks();
    await f.note(1, 'api');
    await f.start();
    const empty: AgentNoteChange[] = [
      { ...done, reason: ' ' },
      { kind: 'reject', reason: ' ' },
      { kind: 'retarget', targetTaskId: null, reason: ' ' },
      { kind: 'retarget', targetTaskId: null },
    ];
    for (const change of empty) {
      await expect(f.byAgent(1, change)).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    }
  });

  it('asks each of several Tasks for its part, and one that does not do it brings the whole note back', async () => {
    const f = await withTasks();
    const inBoth: AgentNoteChange = { kind: 'plan', taskIds: ['api', 'screen'] };
    await f.note(1);
    await f.byOwner(1, inBoth);
    await f.note(2);
    await f.byOwner(2, inBoth);
    await f.start();
    await expect(f.submit()).rejects.toMatchObject({ code: 'WORKFLOW_NOTES_UNACCOUNTED' });

    await f.byAgent(1, done);
    await expect(f.byAgent(2, { kind: 'retarget', targetTaskId: null })).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
    });
    await expect(
      f.byAgent(2, { kind: 'retarget', targetTaskId: 'screen', reason: 'Theirs.' }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_OWNER_DECISION_REQUIRED' });
    await f.byAgent(2, notDone);
    await f.submit();
    await f.finalize();

    // The first waits for the other Task's part; the second is the owner's again, for both Tasks.
    expect(await f.states()).toEqual({
      'Note 1': ['open', undefined],
      'Note 2': ['open', 'task-declined'],
    });
    const given = await listAgentNotes(f.workflow, SPEC, { targetTaskId: 'screen' });
    expect(given.notes.map(({ note }) => note.title)).toEqual(['Note 1']);
  });

  it('lists a note of several Tasks for each one that still has a part of it', async () => {
    const f = await withTasks();
    await f.note(1);
    await f.byOwner(1, { kind: 'plan', taskIds: ['api', 'screen'] });
    for (const targetTaskId of ['api', 'screen']) {
      expect((await listAgentNotes(f.workflow, SPEC, { targetTaskId })).notes).toHaveLength(1);
    }
  });

  it('never refuses a person, and brings back what they did not say', async () => {
    const f = await withTasks();
    await f.note(1, 'api');
    await f.note(2);
    await f.byOwner(2, intoApi);
    await work(f.workflow, task('api'), { result: 'pass' }, owner);
    expect(await f.states()).toEqual({
      'Note 1': ['open', 'task-finished'],
      'Note 2': ['open', 'task-finished'],
    });
  });

  it('judges only the submission: a replay, the finalize and the owner’s confirmation ask nothing', async () => {
    const f = await withTasks(confirmed);
    await f.start();
    expect((await f.submit()).kind).toBe('recorded');
    await f.note(1, 'api');
    expect(await f.submit()).toMatchObject({ kind: 'replayed', notices: [] });
    await f.finalize();
    expect(await positionOf(f.workflow, task('api'))).toMatchObject({
      state: 'awaiting-confirmation',
    });

    await f.note(2, 'api');
    const { position } = await inspectActions(f.workflow, task('api'));
    if (position.kind !== 'awaiting-confirmation') {
      throw new Error(`Nothing awaits a confirmation (${position.kind}).`);
    }

    await confirmAgentResult(f.dependencies, {
      subject: task('api'),
      step: 'review',
      attempt: 1,
      actor: owner,
      requestId: '5d4fae96-ae87-4a99-9b7c-5fbec16dc005',
      confirmsDigest: position.confirmsDigest,
    });
    expect(await positionOf(f.workflow, task('api'))).toMatchObject({ state: 'terminal' });
    expect(await f.states()).toEqual({
      'Note 1': ['open', 'task-finished'],
      'Note 2': ['open', 'task-finished'],
    });
  });

  it('refuses the submission also when the owner confirms the result later', async () => {
    const f = await withTasks(confirmed);
    await f.note(1, 'api');
    await f.start();
    await expect(f.submit()).rejects.toMatchObject({ code: 'WORKFLOW_NOTES_UNACCOUNTED' });
  });

  it('tells an earlier step about them without refusing it', async () => {
    const f = await withTasks(catalogue, 'implement');
    await f.note(1, 'api');
    await f.start();
    const { notices } = await f.submit('done');
    expect(notices).toMatchObject([{ code: 'notes-unaccounted' }]);
    expect(notices[0]?.message).toContain('The finish that completes the Task has to say');
  });

  describe('a resolution an earlier version stored', () => {
    /** Notes 1 and 2 resolved into `api` by version 1 of the event. */
    const older = async () => {
      const f = await withTasks();
      for (const n of [1, 2]) {
        await f.note(n);
        await f.workflow.store.apply(SPEC, {
          noteEvents: [
            {
              ...agentNoteEvent(id(50 + n), id(n), f.workflow.now().toISOString(), intoApi),
              schemaVersion: 1,
            },
          ],
        });
      }

      return f;
    };

    it('is asked about like any other', async () => {
      const f = await older();
      await f.start();
      await expect(f.submit()).rejects.toMatchObject({ code: 'WORKFLOW_NOTES_UNACCOUNTED' });
    });

    it('comes back when its Task ended, and several are closed in one step', async () => {
      const f = await older();
      await work(f.workflow, task('api'), { result: 'pass' }, owner);
      expect(await f.states()).toEqual({
        'Note 1': ['open', 'task-finished'],
        'Note 2': ['open', 'task-finished'],
      });

      const { notes } = await listAgentNotes(f.workflow, SPEC, { view: 'attention' });
      await changeAgentNotes(f.workflow, {
        by: { kind: 'owner', specId: SPEC, actor: owner },
        requestId: id(90),
        notes: notes.map(({ note, state }) => ({ noteId: note.id, revision: state.revision })),
        change: { kind: 'resolve', resolution: 'already-addressed', reason: 'Checked.' },
      });
      expect(await f.states()).toEqual({
        'Note 1': ['done', undefined],
        'Note 2': ['done', undefined],
      });
    });

    it('asks nothing of the owner once the Specification has ended', async () => {
      const f = await older();
      await work(f.workflow, task('api'), { result: 'pass' }, owner);
      await abandonSpecification(f.workflow, {
        specId: SPEC,
        reason: 'Dropped.',
        actor: owner,
      });
      expect(await f.states()).toEqual({
        'Note 1': ['open', undefined],
        'Note 2': ['open', undefined],
      });
      const { counts } = await listAgentNotes(f.workflow, SPEC);
      expect(counts).toMatchObject({ attention: 0, planned: 0 });
    });
  });

  it('lets the Task’s agent answer for a decision request resolved into it undecided', async () => {
    const f = await withTasks();
    for (const n of [1, 2]) {
      await f.note(n);
      await f.byOwner(n, { kind: 'escalate', reason: 'Which way?' });
      await f.byOwner(n, intoApi);
    }

    await f.start();
    // The agent decides here, so its text has to say what it decided and why.
    await expect(f.submit()).rejects.toMatchObject({
      code: 'WORKFLOW_NOTES_UNACCOUNTED',
      message: expect.stringContaining(
        '--as implemented --reason "<what you decided, and why>"',
      ) as string,
    });
    await expect(f.byAgent(1, { ...done, reason: ' ' })).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
    });
    await f.byAgent(1, done);
    await f.byAgent(2, { kind: 'reopen', reason: 'It needs a schema change.' });
    await f.submit();
    await f.finalize();
    expect(await f.states()).toEqual({
      'Note 1': ['done', undefined],
      'Note 2': ['open', 'decision-requested'],
    });
  });

  it.each([
    ['undecided', []],
    ['decided', [{ kind: 'decide', instruction: 'Cover it.', route: { kind: 'in-place' } }]],
  ] satisfies [string, AgentNoteChange[]][])(
    'lets the Task’s agent do a delegated decision or give it back to the owner, never pass it on (%s)',
    async (_phase, decided) => {
      const f = await withTasks();
      await f.note(1);
      await f.byOwner(1, { kind: 'escalate', reason: 'Which way?' });
      for (const change of decided) {
        await f.byOwner(1, change);
      }

      await f.byOwner(1, intoApi);
      await f.start();
      const decision = (await listAgentNotes(f.workflow, SPEC)).notes[0]!.state.decision?.current;
      const named = decision !== undefined ? { decision: decision.eventId } : {};
      const passingOn: AgentNoteChange[] = [
        { ...intoApi, resolution: 'task-updated', taskId: 'screen', ...named },
        { ...intoApi, resolution: 'task-created', taskId: 'screen', ...named },
        { kind: 'reject', reason: 'Not ours.' },
        { kind: 'plan', taskIds: ['screen'] },
        { kind: 'postpone', until: 'later' },
        { kind: 'decide', instruction: 'The screen does it.', route: { kind: 'in-place' } },
      ];
      for (const change of passingOn) {
        await expect(f.byAgent(1, change), change.kind).rejects.toMatchObject({
          code: 'WORKFLOW_OWNER_DECISION_REQUIRED',
        });
      }

      for (const change of [
        { kind: 'retarget', targetTaskId: 'screen', reason: 'The screen does it.' },
        { kind: 'escalate', reason: 'Which way, again?', recommendation: 'none' },
      ] satisfies AgentNoteChange[]) {
        await expect(f.byAgent(1, change), change.kind).rejects.toMatchObject({
          code: 'WORKFLOW_NOTE_STATE_INVALID',
        });
      }

      // Given back, it waits for the owner, not for another agent.
      await f.byAgent(1, { kind: 'reopen', reason: 'It needs a schema change.' });
      expect(await f.states()).toEqual({ 'Note 1': ['open', 'decision-requested'] });
      await f.submit();
    },
  );

  it('leaves a note escalated after it was given to a Task to the owner', async () => {
    const f = await withTasks();
    await f.note(1);
    await f.byOwner(1, intoApi);
    await f.start();
    await f.byAgent(1, { kind: 'escalate', reason: 'Which way?', recommendation: 'none' });

    expect(await f.states()).toEqual({ 'Note 1': ['open', 'decision-requested'] });
    await expect(f.byAgent(1, done)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_OUT_OF_SCOPE',
    });
    await expect(f.byAgent(1, { kind: 'reopen', reason: 'Not here.' })).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_OUT_OF_SCOPE',
    });
    // The question is the owner's now, so the Task owes no statement about it.
    await f.submit();
  });

  it('refuses a Task’s agent that names its own Task instead of saying what happened', async () => {
    const f = await withTasks();
    await f.note(1);
    await f.byOwner(1, intoApi);
    await f.note(2, 'api');
    await f.start();
    for (const n of [1, 2]) {
      await expect(f.byAgent(n, intoApi)).rejects.toMatchObject({
        code: 'WORKFLOW_INPUT_INVALID',
        message: expect.stringContaining('implemented or already-addressed') as string,
      });
    }

    await expect(f.submit()).rejects.toMatchObject({ code: 'WORKFLOW_NOTES_UNACCOUNTED' });
  });

  it('stops no result of a Task while a note file does not read back, and names the file', async () => {
    const unreadable = async (step: 'implement' | 'review') => {
      const f = await withTasks(catalogue, step);
      await f.start();
      const readNotes = f.workflow.store.readNotes.bind(f.workflow.store);
      f.workflow.store.readNotes = async (specId) => ({
        ...(await readNotes(specId)),
        unreadable: [
          { noteId: 'n', path: 'spec/.execution/notes/n.yaml', reason: 'It is not YAML.' },
        ],
      });

      return f;
    };

    for (const [step, result] of [
      ['implement', 'done'],
      ['review', undefined],
    ] as const) {
      expect(await (await unreadable(step)).submit(result)).toMatchObject({
        kind: 'recorded',
        notices: [{ message: expect.stringContaining('notes/n.yaml (It is not YAML.)') as string }],
      });
    }
  });
});

describe('a statement a later attempt of the Task takes back', () => {
  const takeBack: AgentNoteChange = { kind: 'reopen', reason: 'The fix is not there.' };
  /** The two ways the owner gives a note about the whole Specification to `api`. */
  const given: [string, AgentNoteChange][] = [
    ['planned in it', { kind: 'plan', taskIds: ['api'] }],
    ['resolved into it', intoApi],
  ];

  /** Note 1 given to `api`, stated `implemented` by the implementing attempt; its review runs. */
  async function stated(change: AgentNoteChange, statement: AgentNoteChange = done) {
    const f = await withTasks();
    await f.note(1);
    await f.byOwner(1, change);
    await f.byEarlier(1, 'api', statement);
    await f.start();

    return f;
  }

  it.each(given)('gives a note %s back to the Task', async (_how, change) => {
    const f = await stated(change);
    expect(await f.states()).toEqual({ 'Note 1': ['done', undefined] });

    await f.byAgent(1, takeBack);
    const state = await f.noteState(1);
    expect(state).toMatchObject({
      status: 'open',
      target: { taskId: 'api' },
      plan: { tasks: [{ taskId: 'api', inWork: true }] },
    });
    expect(state.attention).toBeUndefined();
    expect(state.declined).toBeUndefined();
    // The next attempt of the Task reads it as open, with the reason.
    const { notes } = await listAgentNotes(f.workflow, SPEC);
    expect(
      selectStepNotes({
        entries: notes,
        subject: task('api'),
        run: (await f.workflow.store.read(SPEC)).runs.find(({ value }) => value.taskId === 'api')!
          .value.run,
        step: 'review',
        attempt: 1,
      }),
    ).toMatchObject({
      open: [{ openAgain: { kind: 'reopened', reason: 'The fix is not there.', by: 'agent' } }],
      toAccount: 1,
    });
    // Its agents are asked about it again.
    await expect(f.submit()).rejects.toMatchObject({ code: 'WORKFLOW_NOTES_UNACCOUNTED' });
    await f.byAgent(1, done);
    await f.submit();
  });

  it('keeps the other Tasks’ parts, whether the note was done or waited for them', async () => {
    const f = await withTasks();
    for (const n of [1, 2]) {
      await f.note(n);
      await f.byOwner(n, { kind: 'plan', taskIds: ['api', 'screen'] });
      await f.byEarlier(n, 'api', done);
    }

    await f.byEarlier(2, 'screen', done);
    await f.start();
    expect(await f.states()).toEqual({
      'Note 1': ['open', undefined],
      'Note 2': ['done', undefined],
    });

    for (const n of [1, 2]) {
      await f.byAgent(n, takeBack);
    }

    expect((await f.noteState(1)).plan?.tasks.map((part) => part.handled)).toEqual([
      undefined,
      undefined,
    ]);
    expect((await f.noteState(2)).plan?.tasks.map((part) => part.handled)).toEqual([
      undefined,
      true,
    ]);
  });

  it('refuses an agent of another Task', async () => {
    const f = await withTasks();
    await f.note(1);
    await f.byOwner(1, { kind: 'plan', taskIds: ['screen'] });
    await f.note(2);
    await f.byOwner(2, { ...intoApi, taskId: 'screen' });
    await f.start();
    for (const n of [1, 2]) {
      await f.byEarlier(n, 'screen', done);
      await expect(f.byAgent(n, takeBack)).rejects.toMatchObject({
        code: 'WORKFLOW_NOTE_OUT_OF_SCOPE',
      });
    }
  });

  it.each(given)(
    'leaves what the owner decided on a note %s to the owner',
    async (_how, change) => {
      const rejected: AgentNoteChange = { kind: 'reject', reason: 'Not worth it.' };
      for (const decision of [done, rejected]) {
        const f = await stated(change);
        await f.byOwner(1, { kind: 'reopen', reason: 'Let me look.' });
        await f.byOwner(1, change);
        await f.byOwner(1, decision);
        await expect(f.byAgent(1, takeBack)).rejects.toMatchObject({
          code: 'WORKFLOW_NOTE_OUT_OF_SCOPE',
        });
      }
    },
  );
});
