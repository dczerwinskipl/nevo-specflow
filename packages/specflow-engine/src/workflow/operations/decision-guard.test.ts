import type { AgentNoteChange } from '@nevo/specflow-contracts/documents';
import { beforeAll, describe, expect, it } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../definitions/shipped-registry';
import { loadDefinitions } from '../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../specs/definitions/test-support';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../definitions/catalogue';
import { addAgentNote } from '../notes/add';
import { changeAgentNote } from '../notes/change';
import { listAgentNotes, readAgentNoteEntries } from '../notes/read';
import { NotesOpenError, NotesUnreadableError } from '../state/completion-notes';
import { DecisionsOpenError } from '../state/decision-requests';
import { abandonSpecification } from './abandon';
import { inspectActions } from './actions';
import { completionHold, type AdvanceContext } from './advance';
import { finishStep } from './finish';
import { inspectExecution } from './inspect';
import {
  SEED_BREAKDOWN_WORKFLOW,
  SPEC,
  claude,
  memoryDependencies,
  owner,
  positionOf,
  seedDefinitionFiles,
  seedExecutionCatalogue,
  specification,
  specificationWithTasks,
  startSpecification,
  task,
  work,
  type Dependencies,
} from './operations.test-support';
import { reevaluateWait } from './reevaluate-wait';
import { returnToStep } from './return';
import { setTaskStatus } from './task-status';
import { ExecutionWorkingSet } from './working-set';

let catalogue: ExecutionCatalogue;
/** The seed, with the wait for Tasks ending the run `completed` (no Acceptance step after it). */
let waitCompletes: ExecutionCatalogue;
/** The seed without its wait: the reviewed breakdown goes straight to Acceptance (Tasks open). */
let withoutWait: ExecutionCatalogue;
/** The seed with a first step that can end the run `completed`, before there is any Task. */
let completesAtOnce: ExecutionCatalogue;
/** `waitCompletes` in a workflow that lets the run complete with open notes. */
let openNotesAllowed: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
  const files = await seedDefinitionFiles();
  files[SEED_BREAKDOWN_WORKFLOW] = (files[SEED_BREAKDOWN_WORKFLOW] ?? '').replace(
    '        to: { step: acceptance }',
    '        to: { terminal: completed }',
  );
  waitCompletes = resolveExecutionCatalogue(
    await loadDefinitions(new MemoryDefinitionSource(files), createDefaultDefinitionRegistry()),
  );
  const allowing = {
    ...files,
    [SEED_BREAKDOWN_WORKFLOW]: `${(files[SEED_BREAKDOWN_WORKFLOW] ?? '').trimEnd()}\nopenNotesAtCompletion: allow\n`,
  };
  openNotesAllowed = resolveExecutionCatalogue(
    await loadDefinitions(new MemoryDefinitionSource(allowing), createDefaultDefinitionRegistry()),
  );
  const skipped = await seedDefinitionFiles();
  skipped[SEED_BREAKDOWN_WORKFLOW] = (skipped[SEED_BREAKDOWN_WORKFLOW] ?? '').replace(
    'to: { step: implementation }',
    'to: { step: acceptance }',
  );
  withoutWait = resolveExecutionCatalogue(
    await loadDefinitions(new MemoryDefinitionSource(skipped), createDefaultDefinitionRegistry()),
  );
  const direct = await seedDefinitionFiles();
  direct[SEED_BREAKDOWN_WORKFLOW] = (direct[SEED_BREAKDOWN_WORKFLOW] ?? '').replace(
    '        label: Requirements agreed\n',
    `        label: Requirements agreed
        result: agreed
        to: { step: specification }
        continuation: auto
      - id: enough
        label: Nothing to build
        result: enough
        to: { terminal: completed }
      - id: again
        label: Agreed again
        result: again
`,
  );
  completesAtOnce = resolveExecutionCatalogue(
    await loadDefinitions(new MemoryDefinitionSource(direct), createDefaultDefinitionRegistry()),
  );
});

const NOTE = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const byOwner = { kind: 'owner', specId: SPEC, actor: owner } as const;

/** A decision request the owner raised about the Specification. */
const raise = (dependencies: Dependencies) =>
  addAgentNote(dependencies, {
    turn: byOwner,
    noteId: NOTE,
    input: { kind: 'issue', title: 'Export scope', body: 'Is the export in scope?', decision: {} },
  });

const settle = (dependencies: Dependencies, eventId: string, given: AgentNoteChange) =>
  changeAgentNote(dependencies, { by: byOwner, noteId: NOTE, eventId, change: given });

const cancel = (dependencies: Dependencies, taskId: string) =>
  setTaskStatus(dependencies, {
    specId: SPEC,
    taskId,
    status: 'cancelled',
    reason: 'Not needed.',
    actor: owner,
  });

describe('the completion guard of decision requests (#328 S2)', () => {
  it('refuses the owner’s Acceptance while a request is open, in either phase, and passes once settled', async () => {
    const dependencies = memoryDependencies(catalogue);
    await specificationWithTasks(dependencies);
    await raise(dependencies);
    await cancel(dependencies, 'screen');
    await cancel(dependencies, 'api');
    expect(await positionOf(dependencies, specification)).toMatchObject({
      state: 'ready',
      step: 'acceptance',
    });

    await startSpecification(dependencies, owner);
    const accept = () =>
      finishStep(dependencies, {
        subject: specification,
        step: 'acceptance',
        attempt: 1,
        input: {},
        actor: owner,
      });
    const finish = async () => (await inspectActions(dependencies, specification)).actions?.finish;

    await expect(accept()).rejects.toMatchObject({
      code: 'WORKFLOW_DECISIONS_OPEN',
      openDecisions: [{ noteId: NOTE, title: 'Export scope', phase: 'awaiting-owner' }],
    });
    expect((await finish())?.transitions[0]).toMatchObject({
      unavailable: 'decisions-open',
      openDecisions: [{ noteId: NOTE, phase: 'awaiting-owner' }],
    });

    await settle(dependencies, id(1), {
      kind: 'decide',
      instruction: 'Keep it out.',
      route: { kind: 'in-place' },
    });
    await expect(accept()).rejects.toMatchObject({
      code: 'WORKFLOW_DECISIONS_OPEN',
      openDecisions: [{ phase: 'awaiting-execution' }],
    });

    await settle(dependencies, id(2), {
      kind: 'resolve',
      resolution: 'already-addressed',
      reason: 'Nothing to change: the export stays out.',
      decision: id(1),
    });
    expect((await finish())?.transitions[0]?.unavailable).toBeUndefined();
    expect((await accept()).position).toEqual({ state: 'terminal', outcome: 'completed' });
  });

  it('keeps a wait that would complete in place, lets the Task operation succeed, and settles it once decided', async () => {
    const dependencies = memoryDependencies(waitCompletes);
    await specificationWithTasks(dependencies);
    await raise(dependencies);
    await cancel(dependencies, 'screen');
    // The last Task's change succeeds; the Specification stays on its wait.
    await cancel(dependencies, 'api');
    const position = await positionOf(dependencies, specification);
    expect(position).toEqual({ state: 'active', step: 'implementation', attempt: 1 });

    const attention = (await inspectExecution(dependencies, SPEC)).attention;
    expect(attention.map((item) => item.reason)).toEqual(['decision-required']);
    expect(attention[0]).toMatchObject({
      subject: specification,
      action: 'open-decision',
      secondaryAction: 'return-to-step',
      notes: [{ noteId: NOTE, title: 'Export scope' }],
    });

    const reevaluate = () =>
      reevaluateWait(dependencies, {
        specId: SPEC,
        step: 'implementation',
        attempt: 1,
        actor: owner,
      });
    await expect(reevaluate()).rejects.toMatchObject({ code: 'WORKFLOW_DECISIONS_OPEN' });

    // Decided in place: nothing in the workflow comes to carry it out (the run would end).
    await settle(dependencies, id(1), {
      kind: 'decide',
      instruction: 'Drop it.',
      route: { kind: 'in-place' },
    });
    expect((await inspectExecution(dependencies, SPEC)).attention).toEqual([
      expect.objectContaining({ reason: 'decision-unexecuted', action: 'carry-out-decision' }),
    ]);
    expect((await inspectActions(dependencies, specification)).decisions?.carrier).toEqual({
      kind: 'owner',
      reason: 'no-step',
    });

    await settle(dependencies, id(2), {
      kind: 'resolve',
      resolution: 'implemented',
      reason: 'Dropped, as decided.',
    });
    expect(await reevaluate()).toMatchObject({ status: 'settled' });
    expect(await positionOf(dependencies, specification)).toEqual({
      state: 'terminal',
      outcome: 'completed',
    });
  });

  it('lets a Task step finish close the last Task and keeps the wait that would complete', async () => {
    const dependencies = memoryDependencies(waitCompletes);
    await specificationWithTasks(dependencies);
    await raise(dependencies);
    await cancel(dependencies, 'screen');
    await work(dependencies, task('api'));
    await work(dependencies, task('api'), { result: 'pass' });

    expect(await positionOf(dependencies, task('api'))).toMatchObject({ state: 'terminal' });
    expect(await positionOf(dependencies, specification)).toEqual({
      state: 'active',
      step: 'implementation',
      attempt: 1,
    });
  });

  it('judges the Tasks as a completing finish leaves them: its own cancel reopens a request', async () => {
    const dependencies = memoryDependencies(withoutWait);
    await specificationWithTasks(dependencies);
    await raise(dependencies);
    await settle(dependencies, id(1), {
      kind: 'decide',
      instruction: 'Add the export to the API Task.',
      route: { kind: 'in-place' },
    });
    await settle(dependencies, id(2), {
      kind: 'resolve',
      resolution: 'task-updated',
      taskId: 'api',
      reason: 'The API Task covers the export.',
      decision: id(1),
    });
    await startSpecification(dependencies, owner);
    const accept = (taskDecisions: { taskId: string; status: 'cancelled' }[]) =>
      finishStep(dependencies, {
        subject: specification,
        step: 'acceptance',
        attempt: 1,
        input: { taskDecisions },
        actor: owner,
      });

    // Cancelling the Task the decision was carried out as reads the request open again.
    await expect(
      accept([
        { taskId: 'api', status: 'cancelled' },
        { taskId: 'screen', status: 'cancelled' },
      ]),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_DECISIONS_OPEN',
      openDecisions: [{ noteId: NOTE, phase: 'awaiting-execution' }],
    });
    expect(await positionOf(dependencies, specification)).toMatchObject({ step: 'acceptance' });
  });

  it('never holds a Return or an abandonment', async () => {
    const dependencies = memoryDependencies(waitCompletes);
    await specificationWithTasks(dependencies);
    await raise(dependencies);
    await returnToStep(dependencies, {
      subject: specification,
      step: 'breakdown',
      feedback: 'Rework.',
      actor: owner,
    });
    expect(await positionOf(dependencies, specification)).toMatchObject({ step: 'breakdown' });

    // The decision item stays beside the workflow item of a ready step.
    expect(
      (await inspectExecution(dependencies, SPEC)).attention.map((item) => item.reason),
    ).toEqual(['owner-action', 'decision-required']);
    // The Specification projection carries its workflow item only.
    expect((await inspectActions(dependencies, specification)).attention?.reason).toBe(
      'owner-action',
    );

    await abandonSpecification(dependencies, { specId: SPEC, reason: 'Stopped.', actor: owner });
    expect(await positionOf(dependencies, specification)).toEqual({
      state: 'terminal',
      outcome: 'abandoned',
    });
    expect((await inspectExecution(dependencies, SPEC)).attention).toEqual([]);
  });

  it('gives no decision item when a Specification agent step will carry the decision out', async () => {
    const dependencies = memoryDependencies(catalogue);
    await startSpecification(dependencies, claude);
    await raise(dependencies);
    await settle(dependencies, id(1), {
      kind: 'decide',
      instruction: 'Narrow the scope.',
      route: { kind: 'in-place' },
    });
    expect(
      (await inspectExecution(dependencies, SPEC)).attention.filter((item) =>
        item.reason.startsWith('decision'),
      ),
    ).toEqual([]);
  });

  it('fails closed when a completion was planned without reading the decision requests', async () => {
    const dependencies = memoryDependencies(catalogue);
    await startSpecification(dependencies, claude);
    const context: AdvanceContext = {
      set: new ExecutionWorkingSet(await dependencies.store.read(SPEC), catalogue),
      catalogue,
      at: '2026-12-14T10:00:00.000Z',
    };

    expect(() => completionHold(context)).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }) as Error,
    );
  });
});

describe('the completion guard of open notes', () => {
  const postpone = (dependencies: Dependencies, until: 'later' | 'outside') =>
    settle(dependencies, id(until === 'later' ? 1 : 2), {
      kind: 'postpone',
      until,
      reason: 'After the release.',
    });
  const note = (dependencies: Dependencies) =>
    addAgentNote(dependencies, {
      turn: {
        kind: 'session',
        specId: SPEC,
        sessionId: 'session-a',
        actor: { class: 'agent', details: { provider: 'claude', sessionId: 'session-a' } },
      },
      noteId: NOTE,
      input: { kind: 'issue', title: 'Empty export', body: 'An empty list exports a header.' },
    });

  it('refuses the completion of a workflow without a notes gate until each one is handled', async () => {
    const dependencies = memoryDependencies(catalogue);
    await specificationWithTasks(dependencies);
    // Nobody postponed it or said anything about it: it is just open.
    await note(dependencies);
    await cancel(dependencies, 'screen');
    await cancel(dependencies, 'api');
    await startSpecification(dependencies, owner);
    const accept = () =>
      finishStep(dependencies, {
        subject: specification,
        step: 'acceptance',
        attempt: 1,
        input: {},
        actor: owner,
      });
    const finish = async () => (await inspectActions(dependencies, specification)).actions?.finish;

    await expect(accept()).rejects.toMatchObject({
      code: 'WORKFLOW_NOTES_OPEN',
      message:
        'The Specification cannot complete while notes are open and unaccounted for: "Empty export". Resolve or reject each one; the owner can also give it to a Task or postpone it outside the Specification.',
      openNotes: [{ noteId: NOTE, title: 'Empty export' }],
    });
    expect((await finish())?.transitions[0]).toMatchObject({
      unavailable: 'notes-open',
      openNotes: [{ noteId: NOTE, title: 'Empty export' }],
    });
    expect((await inspectExecution(dependencies, SPEC)).attention).toContainEqual(
      expect.objectContaining({
        reason: 'notes-open',
        action: 'review-notes',
        notes: [{ noteId: NOTE, title: 'Empty export' }],
      }),
    );

    await postpone(dependencies, 'outside');
    expect((await finish())?.transitions[0]?.unavailable).toBeUndefined();
    expect((await accept()).position).toEqual({ state: 'terminal', outcome: 'completed' });
  });

  it('keeps a wait that would complete, refuses to settle it and never holds an abandonment', async () => {
    const dependencies = memoryDependencies(waitCompletes);
    await specificationWithTasks(dependencies);
    await note(dependencies);
    await postpone(dependencies, 'later');
    await cancel(dependencies, 'screen');
    // The last Task's change succeeds; the Specification stays on its wait and says why.
    await cancel(dependencies, 'api');
    expect((await inspectExecution(dependencies, SPEC)).attention).toMatchObject([
      {
        reason: 'notes-open',
        action: 'review-notes',
        notes: [{ noteId: NOTE, title: 'Empty export' }],
      },
    ]);
    await expect(
      reevaluateWait(dependencies, {
        specId: SPEC,
        step: 'implementation',
        attempt: 1,
        actor: owner,
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOTES_OPEN' });

    await abandonSpecification(dependencies, { specId: SPEC, reason: 'Dropped.', actor: owner });
    expect(await positionOf(dependencies, specification)).toMatchObject({ outcome: 'abandoned' });
  });

  it('keeps a wait that would complete while a note file does not read back, whatever the workflow allows', async () => {
    const dependencies = memoryDependencies(openNotesAllowed);
    const readNotes = dependencies.store.readNotes.bind(dependencies.store);
    dependencies.store.readNotes = async (specId) => ({
      ...(await readNotes(specId)),
      unreadable: [{ noteId: NOTE, path: 'notes/n.yaml', reason: 'It is not YAML.' }],
    });
    await specificationWithTasks(dependencies);
    await cancel(dependencies, 'screen');
    // The last Task's change succeeds; the Specification stays on its wait and says why.
    await cancel(dependencies, 'api');

    expect(await positionOf(dependencies, specification)).toMatchObject({ step: 'implementation' });
    expect(
      (await inspectExecution(dependencies, SPEC)).attention.map((entry) => entry.reason),
    ).toEqual(['notes-unreadable']);
    await expect(
      reevaluateWait(dependencies, {
        specId: SPEC,
        step: 'implementation',
        attempt: 1,
        actor: owner,
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CORRUPT' });
  });

  /** The notes the `notes-open` item counts, and the ones the attention view lists. */
  const counted = async (dependencies: Dependencies) => ({
    item: (await inspectExecution(dependencies, SPEC)).attention
      .filter((item) => item.reason === 'notes-open')
      .flatMap((item) => item.notes?.map((entry) => entry.noteId) ?? []),
    view: (await listAgentNotes(dependencies, SPEC, { view: 'attention' })).notes.map(
      (entry) => entry.note.id,
    ),
  });

  it('counts only notes the attention view lists, also postponed ones at a completing step without Tasks', async () => {
    const dependencies = memoryDependencies(completesAtOnce);
    // Postponed before the step that may complete starts.
    await note(dependencies);
    const postponed = await postpone(dependencies, 'later');
    expect(postponed.entry.state.postponed?.due).toBeUndefined();
    await startSpecification(dependencies, claude);

    expect(await counted(dependencies)).toEqual({ item: [NOTE], view: [NOTE] });
  });

  it('takes no postponement for later while the note holds the completion, and one outside always', async () => {
    const dependencies = memoryDependencies(completesAtOnce);
    await startSpecification(dependencies, claude);
    await note(dependencies);

    await expect(postpone(dependencies, 'later')).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_STATE_INVALID',
      message: expect.stringContaining('would come back at once') as string,
    });
    await postpone(dependencies, 'outside');
    expect(await counted(dependencies)).toEqual({ item: [], view: [] });
  });

  it('does not raise the item at a completing work step while a Task is open', async () => {
    const dependencies = memoryDependencies(withoutWait);
    await specificationWithTasks(dependencies);
    await note(dependencies);
    await postpone(dependencies, 'later');
    await startSpecification(dependencies, owner);
    expect(await counted(dependencies)).toEqual({ item: [], view: [] });

    await cancel(dependencies, 'screen');
    await cancel(dependencies, 'api');
    expect(await counted(dependencies)).toEqual({ item: [NOTE], view: [NOTE] });
  });

  it('keeps a note postponed before the breakdown put off while the Specification has no Tasks', async () => {
    const dependencies = memoryDependencies(catalogue);
    await startSpecification(dependencies, claude);
    await note(dependencies);
    await postpone(dependencies, 'later');

    expect(await counted(dependencies)).toEqual({ item: [], view: [] });
  });

  it('completes with open notes when the workflow allows it, says how many and closes none', async () => {
    const dependencies = memoryDependencies(openNotesAllowed);
    await specificationWithTasks(dependencies);
    await note(dependencies);
    await cancel(dependencies, 'screen');
    await work(dependencies, task('api'));

    const result = await work(dependencies, task('api'), { result: 'pass' }, owner);
    expect(result.openNotesLeft).toBe(1);
    expect(await positionOf(dependencies, specification)).toMatchObject({ outcome: 'completed' });
    expect(await readAgentNoteEntries(dependencies.store, SPEC)).toMatchObject([
      { note: { id: NOTE }, state: { status: 'open' } },
    ]);
    expect((await inspectExecution(dependencies, SPEC)).attention).toEqual([]);
  });

  it.each([
    ['allows open notes', true],
    ['waits for open notes', false],
  ])(
    'completes by the workflow the run started with, which %s, after the loaded one changed',
    async (_name, allowed) => {
      const [started, changed] = allowed
        ? [openNotesAllowed, waitCompletes]
        : [waitCompletes, openNotesAllowed];
      const dependencies = memoryDependencies(started);
      await specificationWithTasks(dependencies);
      await note(dependencies);
      await cancel(dependencies, 'screen');
      Object.assign(dependencies, { catalogue: changed });

      await cancel(dependencies, 'api');

      expect(await positionOf(dependencies, specification)).toMatchObject(
        allowed ? { outcome: 'completed' } : { step: 'implementation' },
      );
      expect(
        (await inspectExecution(dependencies, SPEC)).attention.map((item) => item.reason),
      ).toEqual(allowed ? [] : ['notes-open']);
    },
  );

  it('holds an undecided decision request also when the workflow allows open notes', async () => {
    const dependencies = memoryDependencies(openNotesAllowed);
    await specificationWithTasks(dependencies);
    await raise(dependencies);
    await cancel(dependencies, 'screen');
    await cancel(dependencies, 'api');
    await expect(
      reevaluateWait(dependencies, {
        specId: SPEC,
        step: 'implementation',
        attempt: 1,
        actor: owner,
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_DECISIONS_OPEN' });
  });

  it.each([
    ['is cancelled', (dependencies: Dependencies) => cancel(dependencies, 'api')],
    [
      'is completed by a person',
      async (dependencies: Dependencies) => {
        await work(dependencies, task('api'), {}, owner);
        await work(dependencies, task('api'), { result: 'pass' }, owner);
      },
    ],
  ])(
    'returns an undecided request to the owner by itself when the Task it was handed to %s',
    async (_name, end) => {
      const dependencies = memoryDependencies(waitCompletes);
      await specificationWithTasks(dependencies);
      await raise(dependencies);
      await settle(dependencies, id(1), {
        kind: 'resolve',
        resolution: 'task-updated',
        taskId: 'api',
        reason: 'The API Task decides it.',
      });
      await cancel(dependencies, 'screen');
      const view = async () =>
        (await listAgentNotes(dependencies, SPEC, { view: 'attention' })).notes.map(
          ({ note: { id: noteId }, state }) => [
            noteId,
            state.attention?.kind,
            state.decision?.phase,
          ],
        );
      expect(await view()).toEqual([]);
      expect((await inspectExecution(dependencies, SPEC)).attention).toEqual([]);
      await end(dependencies);

      expect(await view()).toEqual([[NOTE, 'decide', 'awaiting-owner']]);
      expect((await inspectExecution(dependencies, SPEC)).attention).toMatchObject([
        { reason: 'decision-required', notes: [{ noteId: NOTE }] },
      ]);
      expect(await positionOf(dependencies, specification)).toMatchObject({ state: 'active' });
      await expect(
        reevaluateWait(dependencies, {
          specId: SPEC,
          step: 'implementation',
          attempt: 1,
          actor: owner,
        }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_DECISIONS_OPEN' });

      // The owner decides and settles it: nothing holds the completion any more.
      await settle(dependencies, id(2), {
        kind: 'resolve',
        resolution: 'implemented',
        reason: 'Decided: not in scope.',
      });
      await reevaluateWait(dependencies, {
        specId: SPEC,
        step: 'implementation',
        attempt: 1,
        actor: owner,
      });
      expect(await positionOf(dependencies, specification)).toMatchObject({ outcome: 'completed' });
    },
  );
});

/**
 * One rule behind three places: the "Needs you" entries, the attention view of the notes list and
 * the refusal of the completion. Each case asserts how they relate, never a number of its own.
 */
describe('what needs the owner, what the notes list says and what holds the completion', () => {
  const positions = {
    'a step before the breakdown, without Tasks': {
      definitions: () => catalogue,
      tasks: false,
      enter: (dependencies: Dependencies) => startSpecification(dependencies, claude),
    },
    'a first step that may complete, without Tasks': {
      definitions: () => completesAtOnce,
      tasks: false,
      enter: (dependencies: Dependencies) => startSpecification(dependencies, claude),
      complete: { step: 'requirements', input: { result: 'enough' }, actor: claude },
    },
    'a waiting step with an open Task': {
      definitions: () => waitCompletes,
      tasks: true,
      enter: (dependencies: Dependencies) => cancel(dependencies, 'screen'),
    },
    'a waiting step that would complete': {
      definitions: () => waitCompletes,
      tasks: true,
      enter: async (dependencies: Dependencies) => {
        await cancel(dependencies, 'screen');
        await cancel(dependencies, 'api');
      },
      complete: 'settle',
    },
    'a waiting step that would complete and allows open notes': {
      definitions: () => openNotesAllowed,
      tasks: true,
      allowsOpenNotes: true,
      enter: async (dependencies: Dependencies) => {
        await cancel(dependencies, 'screen');
        await cancel(dependencies, 'api');
      },
      complete: 'settle',
    },
    'a completing step after the Tasks': {
      definitions: () => catalogue,
      tasks: true,
      enter: async (dependencies: Dependencies) => {
        await cancel(dependencies, 'screen');
        await cancel(dependencies, 'api');
        await startSpecification(dependencies, owner);
      },
      complete: { step: 'acceptance', input: {}, actor: owner },
    },
  } satisfies Record<
    string,
    {
      readonly definitions: () => ExecutionCatalogue;
      readonly tasks: boolean;
      readonly allowsOpenNotes?: true;
      readonly enter: (dependencies: Dependencies) => Promise<unknown>;
      readonly complete?:
        'settle' | Pick<Parameters<typeof finishStep>[1], 'step' | 'input' | 'actor'>;
    }
  >;
  // The changes that bring the note to each state; a Task is planned while it is open, and it is an
  // ended Task's once the position ended it.
  const into = (taskId: string): AgentNoteChange => ({
    kind: 'resolve',
    resolution: 'task-updated',
    taskId,
    reason: 'It covers it.',
  });
  const decide: AgentNoteChange = {
    kind: 'decide',
    instruction: 'Export it.',
    route: { kind: 'in-place' },
  };
  const states: Record<string, { changes: AgentNoteChange[]; tasks?: true; unreadable?: true }> = {
    'an open note': { changes: [] },
    'a postponed note': { changes: [{ kind: 'postpone', until: 'later' }] },
    'a note outside the Specification': {
      changes: [{ kind: 'postpone', until: 'outside', reason: 'Another team.' }],
    },
    'a note planned in the open Task, or the one that ended': {
      changes: [{ kind: 'plan', taskIds: ['api'] }],
      tasks: true,
    },
    'a note planned in an ended Task': {
      changes: [{ kind: 'plan', taskIds: ['screen'] }],
      tasks: true,
    },
    'a note resolved into the Task': { changes: [into('api')], tasks: true },
    'an undecided request': { changes: [{ kind: 'escalate', reason: 'Which way?' }] },
    'an undecided request handed to the Task': {
      changes: [{ kind: 'escalate', reason: 'Which way?' }, into('api')],
      tasks: true,
    },
    'a decided request': { changes: [{ kind: 'escalate', reason: 'Which way?' }, decide] },
    'a closed note': { changes: [{ kind: 'reject', reason: 'Not worth it.' }] },
    'a note file that does not read back': { changes: [], unreadable: true },
  };
  const file = { noteId: NOTE, path: 'notes/n.yaml', reason: 'It is not YAML.' };

  /** What a completion is refused over; `[]` when it goes through. */
  async function refusedOver(
    dependencies: Dependencies,
    how: 'settle' | Pick<Parameters<typeof finishStep>[1], 'step' | 'input' | 'actor'>,
  ): Promise<readonly string[]> {
    if (
      (await dependencies.store.read(SPEC)).specification?.value.run.position.state === 'terminal'
    ) {
      return [];
    }

    try {
      await (how === 'settle'
        ? reevaluateWait(dependencies, {
            specId: SPEC,
            step: 'implementation',
            attempt: 1,
            actor: owner,
          })
        : finishStep(dependencies, { subject: specification, attempt: 1, ...how }));
    } catch (error) {
      if (error instanceof NotesOpenError) {
        return error.openNotes.map((entry) => entry.noteId);
      }

      if (error instanceof DecisionsOpenError) {
        return error.openDecisions.map((entry) => entry.noteId);
      }

      if (error instanceof NotesUnreadableError) {
        return [file.path];
      }

      throw error;
    }

    return [];
  }

  const cases = Object.entries(positions).flatMap(([at, position]) =>
    Object.entries(states).flatMap(([name, state]) =>
      state.tasks && !position.tasks ? [] : [[name, at, state, position] as const],
    ),
  );

  it.each(cases)('agree for %s at %s', async (_name, _at, state, position) => {
    const dependencies = memoryDependencies(position.definitions());
    if (position.tasks) {
      await specificationWithTasks(dependencies);
    }

    await addAgentNote(dependencies, {
      turn: byOwner,
      noteId: NOTE,
      input: { kind: 'issue', title: 'Export', body: 'An empty list exports a header.' },
    });
    for (const [index, change] of state.changes.entries()) {
      await settle(dependencies, id(index + 1), change);
    }

    if (state.unreadable) {
      dependencies.store.readNotes = () =>
        Promise.resolve({ notes: [], events: [], unreadable: [file] });
    }

    await position.enter(dependencies);

    const items = (await inspectExecution(dependencies, SPEC)).attention;
    const needsYou = items.flatMap((item) => [
      ...(item.notes ?? []).map((entry) => entry.noteId),
      ...(item.noteFiles ?? []).map((entry) => entry.path),
    ]);
    const list = await listAgentNotes(dependencies, SPEC, { view: 'attention' });
    const ended =
      (await dependencies.store.read(SPEC)).specification?.value.run.position.state === 'terminal';
    const listed = [
      ...list.notes.map((entry) => entry.note.id),
      ...(ended ? [] : list.unreadable.map((entry) => entry.path)),
    ];
    const all = await listAgentNotes(dependencies, SPEC);
    // The numbers are the lists'.
    expect(list.counts.attention).toBe(list.notes.length);
    // Everything in "Needs you" is in the list; the rest of the list are ordinary open notes.
    expect(listed).toEqual(expect.arrayContaining(needsYou));
    const onlyListed = list.notes.filter((entry) => !needsYou.includes(entry.note.id));
    expect(onlyListed.filter((entry) => entry.state.decision !== undefined)).toEqual([]);
    if (!('complete' in position)) {
      return;
    }

    // At the completion the three name the same notes. Two deliberate differences: a decision that
    // an agent's step carries out holds it without needing the owner, and a workflow that allows
    // open notes lists them without holding anything.
    const forAgent = all.notes
      .filter((entry) => entry.state.decision?.phase === 'awaiting-execution')
      .map((entry) => entry.note.id)
      .filter((noteId) => !listed.includes(noteId));
    expect(await refusedOver(dependencies, position.complete)).toEqual([...needsYou, ...forAgent]);
    if (!('allowsOpenNotes' in position)) {
      expect(needsYou).toEqual(listed);
    }
  });
});
