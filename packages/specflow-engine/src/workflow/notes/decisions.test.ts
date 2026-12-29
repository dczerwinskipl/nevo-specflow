import {
  DELEGATED_DECISION_INSTRUCTION,
  type AgentNoteChange,
  type AgentNoteEvent,
} from '@nevo/specflow-contracts/documents';
import { beforeAll, describe, expect, it } from 'vitest';

import { memoryAgentDependencies } from '../agent/memory.test-support';
import { startAgentAttempt } from '../agent/start';
import type { ExecutionCatalogue } from '../definitions/catalogue';
import { countsForNotesGates } from '../gates/notes';
import type { SpecificationAttemptCommitWait } from '../../specs/uncommitted/attempts';
import { SpecificationBusyError, WorkflowError } from '../errors';
import { inspectActions } from '../operations/actions';
import type { DecisionTry } from '../operations/decision-carrier';
import { inspectExecution } from '../operations/inspect';
import type { OwnerChangeEvent } from '../operations/post-actions';
import {
  SPEC,
  claude,
  memoryDependencies,
  owner,
  positionOf,
  runToBreakdown,
  seedExecutionCatalogue,
  specification,
  specificationWithTasks,
  startSpecification,
  task,
  work,
} from '../operations/operations.test-support';
import { planFinish } from '../operations/finish';
import { startTaskExecution } from '../operations/start';
import { setTaskStatus } from '../operations/task-status';
import { createTask } from '../operations/task-resource';
import type { AgentActor, WorkflowSubject } from '../state/model';
import type { ExecutionChange } from '../state/store';
import { agentNote, agentNoteEvent } from '../state/store-contract.test-support';
import { addAgentNote, escalationEventId, type AgentNoteOwner } from './add';
import { changeAgentNote, decisionFeedback, type AgentNoteChanger } from './change';
import { assertDecisionInForce } from './decision-in-force';
import { listAgentNotes, readAgentNote } from './read';

let catalogue: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const NOTE = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const writer: AgentActor = {
  class: 'agent',
  details: { archetype: 'spec-writer', provider: 'claude', model: 'opus', sessionId: 's-chat' },
};
const bySession: AgentNoteChanger = {
  kind: 'session',
  specId: SPEC,
  sessionId: 's-chat',
  actor: writer,
};
const byOwner: AgentNoteOwner = { kind: 'owner', specId: SPEC, actor: owner };
const question = {
  kind: 'issue' as const,
  title: 'Scope of the export',
  body: 'The export needs a new Task the approved breakdown does not have.',
};

/** A memory workflow whose owner changes are recorded, with the Specification at `at`. */
async function workflowAt(at: 'requirements' | 'breakdown' | 'implementation' = 'requirements') {
  const workflow = memoryDependencies(catalogue);
  const ownerChanges: OwnerChangeEvent[] = [];
  const dependencies = {
    ...workflow,
    postActions: {
      afterStepFinished: () => Promise.resolve([]),
      afterOwnerChange: (event: OwnerChangeEvent) => {
        ownerChanges.push(event);

        return Promise.resolve([]);
      },
    },
  };
  if (at === 'requirements') {
    await startSpecification(workflow, claude);
  } else if (at === 'breakdown') {
    await runToBreakdown(workflow);
  } else {
    await specificationWithTasks(workflow);
  }

  return { workflow: dependencies, ownerChanges };
}

const change = (
  workflow: Parameters<typeof changeAgentNote>[0],
  eventId: string,
  given: AgentNoteChange,
  by: AgentNoteChanger = byOwner,
  noteId = NOTE,
) => changeAgentNote(workflow, { by, noteId, eventId, change: given });

const decideInPlace: AgentNoteChange = {
  kind: 'decide',
  instruction: '  Add a Task for the export.  ',
  route: { kind: 'in-place' },
};

const ATTEMPT = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const attemptOf = (subject: WorkflowSubject): AgentNoteChanger => ({
  attemptId: ATTEMPT,
  subject,
  sessionId: 's-1',
  actor: writer,
});

const startAttemptOn = (
  dependencies: Parameters<typeof startAgentAttempt>[0],
  subject: WorkflowSubject,
) =>
  startAgentAttempt(dependencies, {
    subject,
    archetype: 'feature',
    actor: writer,
    expected: { step: subject.kind === 'task' ? 'implement' : 'breakdown' },
    workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
    turn: { invocationId: '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03', turnId: 'turn-1' },
  });

const RETURN = { text: 'Return.', reason: 'It changes the design.' };

/** A decision request raised by a Session (`notes add --decision`). */
async function raised(workflow: Parameters<typeof addAgentNote>[0], recommendedReturn?: string) {
  return addAgentNote(workflow, {
    turn: bySession,
    noteId: NOTE,
    input: {
      ...question,
      decision:
        recommendedReturn !== undefined
          ? { recommendation: RETURN, recommendedReturn }
          : { recommendation: 'none' },
    },
  });
}

describe('decision requests (#328 S2)', () => {
  it('allows the owner to decide directly on an open ordinary note, promoting Task scope to Specification', async () => {
    const { workflow } = await workflowAt('implementation');
    await addAgentNote(workflow, {
      turn: bySession,
      noteId: NOTE,
      input: { ...question, targetTaskId: 'api' },
    });

    const result = await change(workflow, id(1), decideInPlace);
    expect(result.entry.state.target).toEqual({});
    expect(result.entry.state.decision).toMatchObject({
      phase: 'awaiting-execution',
      current: { instruction: decideInPlace.instruction.trim(), route: { kind: 'in-place' } },
    });
    // An owner's own decision request carries its escalate, so the owner decides on it at once.
    await addAgentNote(workflow, {
      turn: byOwner,
      noteId: id(2),
      input: { ...question, decision: {} },
    });
    await expect(change(workflow, id(3), decideInPlace, byOwner, id(2))).resolves.toBeDefined();
  });

  it('allows direct decide on a derived-reopened note without retaining prior done status, and supports return route', async () => {
    const { workflow } = await workflowAt('implementation');
    await addAgentNote(workflow, {
      turn: bySession,
      noteId: NOTE,
      input: { ...question, targetTaskId: 'api' },
    });
    // Resolve with task-created for 'api', then test return route on a fresh open note:
    await change(workflow, id(1), {
      kind: 'resolve',
      resolution: 'task-created',
      taskId: 'api',
      reason: 'Created task api.',
    });
    const note2 = id(2);
    await addAgentNote(workflow, { turn: bySession, noteId: note2, input: question });
    const returned = await change(
      workflow,
      id(3),
      {
        kind: 'decide',
        instruction: 'Revisit the design.',
        route: { kind: 'return', step: 'solution' },
      },
      byOwner,
      note2,
    );
    expect(returned.entry.state.status).toBe('open');
    expect(returned.entry.state.decision).toMatchObject({
      phase: 'awaiting-execution',
      current: { instruction: 'Revisit the design.', route: { kind: 'return', step: 'solution' } },
    });
  });

  it('raises a decision request with its escalation in one change, always about the Specification', async () => {
    const { workflow } = await workflowAt('breakdown');
    const applied: ExecutionChange[] = [];
    const spied = {
      ...workflow,
      store: {
        ...workflow.store,
        apply: (specId: string, given: ExecutionChange) => {
          applied.push(given);

          return workflow.store.apply(specId, given);
        },
      },
    };

    const added = await raised(spied, 'solution');
    expect(applied).toHaveLength(1);
    expect(applied[0]).toMatchObject({
      operationId: NOTE,
      notes: [{ id: NOTE, schemaVersion: 1 }],
      noteEvents: [
        {
          id: escalationEventId(NOTE),
          schemaVersion: 2,
          author: { kind: 'session', sessionId: 's-chat' },
          change: {
            kind: 'escalate',
            reason: question.body,
            recommendation: RETURN,
            recommendedReturn: 'solution',
            stepTitle: 'Design the solution',
          },
        },
      ],
    });
    expect(added.escalation?.id).toBe(escalationEventId(NOTE));

    const entry = await readAgentNote(workflow, SPEC, NOTE);
    expect(entry.state).toMatchObject({
      status: 'open',
      target: {},
      decision: {
        phase: 'awaiting-owner',
        escalation: { recommendedReturn: { step: 'solution', title: 'Design the solution' } },
      },
    });
    expect(countsForNotesGates(entry)).toBe(false);
    expect(
      (await listAgentNotes(workflow, SPEC, { decision: 'awaiting-owner' })).notes,
    ).toHaveLength(1);
    expect((await listAgentNotes(workflow, SPEC)).counts.decisions).toEqual({
      awaitingOwner: 1,
      awaitingExecution: 0,
    });

    // The same request again is the same note; with another recommendation it is another one.
    expect((await raised(workflow, 'solution')).kind).toBe('replayed');
    await expect(raised(workflow, 'requirements')).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_EXISTS',
    });
  });

  it('refuses a Task target, and a checkpoint the run has not reached or does not declare', async () => {
    const { workflow } = await workflowAt('requirements');
    const add = (input: Parameters<typeof addAgentNote>[1]['input']) =>
      addAgentNote(workflow, { turn: bySession, noteId: NOTE, input });

    await expect(
      add({ ...question, targetTaskId: 'api', decision: { recommendation: 'none' } }),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
    });
    await expect(
      add({ ...question, decision: { recommendation: RETURN, recommendedReturn: 'breakdown' } }),
    ).rejects.toMatchObject({
      code: 'WORKFLOW_RETURN_NOT_ALLOWED',
      message: expect.stringContaining('requirements') as unknown,
    });
    await expect(
      add({ ...question, decision: { recommendation: RETURN, recommendedReturn: 'acceptance' } }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_RETURN_NOT_ALLOWED' });
    expect((await listAgentNotes(workflow, SPEC)).notes).toEqual([]);
  });

  it('lets the owner add an ordinary note or a decision request, without a recommendation', async () => {
    const { workflow, ownerChanges } = await workflowAt('breakdown');
    const ordinary = await addAgentNote(workflow, {
      turn: byOwner,
      noteId: id(1),
      input: question,
    });
    expect(ordinary.note).toMatchObject({
      schemaVersion: 2,
      source: { kind: 'owner', actorId: 'owner', trust: 'local' },
    });
    expect(ordinary.note.actor).toBeUndefined();
    expect(ordinary.escalation).toBeUndefined();

    const request = await addAgentNote(workflow, {
      turn: byOwner,
      noteId: id(2),
      input: { ...question, decision: {} },
    });
    expect(request.escalation?.author).toEqual({ kind: 'owner', actorId: 'owner', trust: 'local' });
    expect(ownerChanges.map((event) => [event.phrase, event.operationIds])).toEqual([
      ['add a note', [id(1)]],
      ['add a decision request', [id(2)]],
    ]);
    expect(
      (
        await addAgentNote(workflow, {
          turn: byOwner,
          noteId: id(2),
          input: { ...question, decision: {} },
        })
      ).kind,
    ).toBe('replayed');
    expect(ownerChanges).toHaveLength(2);
    await expect(
      addAgentNote(workflow, {
        turn: byOwner,
        noteId: id(3),
        input: { ...question, decision: { recommendedReturn: 'solution' } },
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
  });

  it('escalates an existing open note once, never a closed one, and never moves a decision request', async () => {
    const { workflow } = await workflowAt('breakdown');
    await workflow.store.apply(SPEC, { notes: [agentNote(NOTE, '2026-12-10T08:00:00.000Z')] });

    const escalated = await change(
      workflow,
      id(1),
      {
        kind: 'escalate',
        reason: ' Needs a scope change. ',
        recommendation: RETURN,
        recommendedReturn: 'breakdown',
      },
      bySession,
    );
    expect(escalated.event).toMatchObject({
      schemaVersion: 2,
      change: {
        kind: 'escalate',
        reason: 'Needs a scope change.',
        stepTitle: 'Break the solution down',
      },
    });
    expect(escalated.entry.state.decision?.phase).toBe('awaiting-owner');
    await expect(
      change(
        workflow,
        id(2),
        { kind: 'escalate', reason: 'Again.', recommendation: 'none' },
        bySession,
      ),
    ).rejects.toMatchObject({ code: 'WORKFLOW_OWNER_DECISION_REQUIRED' });
    await expect(
      change(workflow, id(2), { kind: 'retarget', targetTaskId: null }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_STATE_INVALID' });

    const other = '1c0b9d8e-7f6a-4b5c-8d3e-2f1a0b9c8d7e';
    await workflow.store.apply(SPEC, { notes: [agentNote(other, '2026-12-10T08:00:00.000Z')] });
    await change(workflow, id(3), { kind: 'reject', reason: 'Duplicate.' }, byOwner, other);
    await expect(
      change(
        workflow,
        id(4),
        { kind: 'escalate', reason: 'Now.', recommendation: 'none' },
        bySession,
        other,
      ),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_STATE_INVALID' });
  });

  it('keeps every decision with the owner: an agent never decides, rejects or resolves one that waits', async () => {
    const { workflow } = await workflowAt('breakdown');
    await raised(workflow);
    const resolve: AgentNoteChange = {
      kind: 'resolve',
      resolution: 'implemented',
      reason: 'Done.',
    };

    for (const given of [
      decideInPlace,
      resolve,
      { kind: 'reject', reason: 'Not needed.' } as const,
    ]) {
      await expect(change(workflow, id(1), given, bySession)).rejects.toMatchObject({
        code: 'WORKFLOW_OWNER_DECISION_REQUIRED',
      });
    }

    // The owner may settle it in one step, naming no decision.
    const settled = await change(workflow, id(1), { ...resolve, reason: 'Decided and done.' });
    expect(settled.entry.state.status).toBe('done');
    expect(settled.entry.state.decision?.phase).toBeUndefined();
  });

  it('lets an agent carry out the current decision only, and the owner change it', async () => {
    const { workflow, ownerChanges } = await workflowAt('breakdown');
    await raised(workflow);
    const decided = await change(workflow, id(1), decideInPlace);
    expect(decided.event).toMatchObject({
      schemaVersion: 2,
      change: { instruction: 'Add a Task for the export.', route: { kind: 'in-place' } },
    });
    expect(decided.entry.state.decision).toMatchObject({
      phase: 'awaiting-execution',
      current: { eventId: id(1), instruction: 'Add a Task for the export.' },
    });
    expect(ownerChanges.at(-1)?.phrase).toBe('decide on an agent note');

    // The owner changes the decision: the first one is replaced.
    await change(workflow, id(2), { ...decideInPlace, instruction: 'Extend the API Task.' });
    const resolve = (decision?: string): AgentNoteChange => ({
      kind: 'resolve',
      resolution: 'implemented',
      reason: 'Extended the breakdown.',
      ...(decision !== undefined ? { decision } : {}),
    });
    await expect(change(workflow, id(3), resolve(), bySession)).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
      message: expect.stringContaining(id(2)) as unknown,
    });
    await expect(change(workflow, id(3), resolve(id(1)), bySession)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_STATE_INVALID',
      message: expect.stringContaining('replaced') as unknown,
    });

    const carried = await change(workflow, id(3), resolve(id(2)), bySession);
    expect(carried.event.schemaVersion).toBe(2);
    expect(carried.entry.state).toMatchObject({
      status: 'done',
      decision: { current: { eventId: id(2) } },
    });

    // Carried out insufficiently: an agent reopens it, and it waits for execution again.
    const reopened = await change(
      workflow,
      id(4),
      { kind: 'reopen', reason: 'The Task misses the CSV case.' },
      bySession,
    );
    expect(reopened.entry.state.decision?.phase).toBe('awaiting-execution');

    // The owner declines it: the decision is gone, and an agent may not reopen it.
    await change(workflow, id(5), { kind: 'reject', reason: 'Out of scope after all.' });
    await expect(
      change(workflow, id(6), { kind: 'reopen', reason: 'Still needed.' }, bySession),
    ).rejects.toMatchObject({ code: 'WORKFLOW_OWNER_DECISION_REQUIRED' });
    const reopenedByOwner = await change(workflow, id(6), { kind: 'reopen', reason: 'Needed.' });
    expect(reopenedByOwner.entry.state.decision?.phase).toBe('awaiting-owner');
  });

  it('keeps a decided request with the Task the owner gave it to', async () => {
    const { dependencies, workflow } = memoryAgentDependencies(catalogue, ATTEMPT);
    await specificationWithTasks(workflow);
    await startAttemptOn(dependencies, task('api'));
    await raised(workflow);
    await change(workflow, id(1), decideInPlace);
    await change(workflow, id(2), {
      kind: 'resolve',
      resolution: 'task-updated',
      taskId: 'api',
      reason: 'The API Task covers it.',
      decision: id(1),
    });

    const done = { kind: 'resolve', resolution: 'implemented', reason: 'Done.' } as const;
    const others: AgentNoteChange[] = [
      { ...done, decision: id(1) },
      { ...done, resolution: 'task-updated', taskId: 'screen', decision: id(1) },
      { kind: 'reopen', reason: 'Not by that Task.' },
    ];
    for (const given of others) {
      await expect(change(workflow, id(3), given, bySession), given.kind).rejects.toMatchObject({
        code: 'WORKFLOW_OWNER_DECISION_REQUIRED',
      });
    }

    await expect(
      change(
        workflow,
        id(3),
        { kind: 'escalate', reason: 'Which way?', recommendation: 'none' },
        bySession,
      ),
    ).rejects.toMatchObject({ code: 'WORKFLOW_OWNER_DECISION_REQUIRED' });
    expect((await readAgentNote(workflow, SPEC, NOTE)).state.plan?.by).toBe('resolution');

    // Also after the Task's agent answered it: only the owner takes it back then.
    const answered = await change(
      workflow,
      id(3),
      { ...done, decision: id(1) },
      attemptOf(task('api')),
    );
    expect(answered.entry.state).toMatchObject({
      status: 'done',
      decision: { current: { eventId: id(1) } },
    });
    await expect(change(workflow, id(4), others[2]!, bySession)).rejects.toMatchObject({
      code: 'WORKFLOW_OWNER_DECISION_REQUIRED',
    });
    await change(workflow, id(4), { kind: 'reopen', reason: 'The breakdown does it.' });
  });

  it('lets an agent of the Specification give a decided request back to the owner', async () => {
    const { workflow } = await workflowAt('breakdown');
    await raised(workflow);
    const giveBack = {
      kind: 'escalate',
      reason: 'The API Task is merged; extend it or add one?',
      recommendation: 'none',
    } as const;
    // It waits for the owner already.
    await expect(change(workflow, id(1), giveBack, bySession)).rejects.toMatchObject({
      code: 'WORKFLOW_OWNER_DECISION_REQUIRED',
    });
    await change(workflow, id(1), decideInPlace);
    // The owner changes the decision instead of asking themselves.
    const { recommendation: _none, ...byThemselves } = giveBack;
    await expect(change(workflow, id(2), byThemselves)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_STATE_INVALID',
    });
    await expect(
      change(workflow, id(2), { kind: 'escalate', reason: ' ', recommendation: 'none' }, bySession),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });

    // It names the decision it gives back: one the owner made meanwhile is never undone by it.
    await expect(change(workflow, id(2), giveBack, bySession)).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
    });
    await change(workflow, id(5), { ...decideInPlace, instruction: 'Extend the API Task.' });
    await expect(
      change(workflow, id(2), { ...giveBack, decision: id(1) }, bySession),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_STATE_INVALID' });

    const back = await change(workflow, id(2), { ...giveBack, decision: id(5) }, bySession);
    expect(back.entry.state).toMatchObject({
      status: 'open',
      attention: { kind: 'decide', reason: 'decision-requested' },
      decision: {
        phase: 'awaiting-owner',
        escalation: {
          eventId: id(2),
          givenBack: true,
          reason: 'The API Task is merged; extend it or add one?',
        },
      },
    });
    expect(back.entry.state.decision?.current).toBeUndefined();
    expect((await inspectExecution(workflow, SPEC)).attention).toMatchObject([
      { reason: 'decision-required', notes: [{ noteId: NOTE }] },
    ]);
    // The decision stays in the history, and no agent carries it out any more.
    expect(back.entry.events.map((event) => event.change)).toContainEqual(
      expect.objectContaining({ kind: 'decide', instruction: 'Add a Task for the export.' }),
    );
    const carryOut = (decision: string): AgentNoteChange => ({
      kind: 'resolve',
      resolution: 'implemented',
      reason: 'Done.',
      decision,
    });
    await expect(change(workflow, id(3), carryOut(id(5)), bySession)).rejects.toMatchObject({
      code: 'WORKFLOW_OWNER_DECISION_REQUIRED',
    });

    // The next decision is carried out as any other.
    await change(workflow, id(3), { ...decideInPlace, instruction: 'Add one.' });
    await change(workflow, id(4), carryOut(id(3)), bySession);
  });

  it('is in force until the owner decides again, closes the request or a step takes it', async () => {
    const { workflow } = await workflowAt('implementation');
    await raised(workflow);
    const inForce = (decisionId: string) =>
      assertDecisionInForce(workflow, { specId: SPEC, noteId: NOTE, decisionId });
    const refused = { code: 'WORKFLOW_NOTE_STATE_INVALID' };
    await expect(inForce(escalationEventId(NOTE))).rejects.toMatchObject(refused);

    await change(workflow, id(1), decideInPlace);
    await inForce(id(1));
    await change(workflow, id(2), { ...decideInPlace, instruction: 'Extend the API Task.' });
    await expect(inForce(id(1))).rejects.toMatchObject(refused);
    await inForce(id(2));

    // An agent of the Specification gives it back; decided again, the owner withdraws the request.
    await change(
      workflow,
      id(3),
      { kind: 'escalate', reason: 'Merged.', recommendation: 'none', decision: id(2) },
      bySession,
    );
    await expect(inForce(id(2))).rejects.toMatchObject(refused);
    await change(workflow, id(4), decideInPlace);
    await change(workflow, id(5), { kind: 'reject', reason: 'Not needed any more.' });
    await expect(inForce(id(4))).rejects.toMatchObject(refused);

    const { workflow: atStep } = await workflowAt('breakdown');
    await raised(atStep);
    await change(atStep, id(1), decideInPlace);
    await expect(
      assertDecisionInForce(atStep, { specId: SPEC, noteId: NOTE, decisionId: id(1) }),
    ).rejects.toMatchObject(refused);
  });

  it('waits for the owner again when parallel histories hold different decisions', async () => {
    const { workflow } = await workflowAt('breakdown');
    await raised(workflow);
    const escalation = escalationEventId(NOTE);
    const decide = (eventId: string, at: string, instruction: string): AgentNoteEvent => ({
      ...agentNoteEvent(
        eventId,
        NOTE,
        at,
        { kind: 'decide', instruction, route: { kind: 'in-place' } },
        escalation,
      ),
      schemaVersion: 2,
    });
    // Two checkouts each recorded a decision on the same head; a merge brings both.
    await workflow.store.apply(SPEC, {
      noteEvents: [
        decide(id(1), '2026-12-10T09:00:00.000Z', 'Add a Task.'),
        decide(id(2), '2026-12-10T09:05:00.000Z', 'Drop the export.'),
      ],
    });

    const entry = await readAgentNote(workflow, SPEC, NOTE);
    expect(entry.state.decision).toMatchObject({
      phase: 'awaiting-owner',
      conflict: { decisions: [id(1), id(2)] },
    });
    expect(entry.state.decision?.current).toBeUndefined();
    // Never decided by time: neither one is carried out.
    for (const decision of [id(1), id(2)]) {
      await expect(
        change(
          workflow,
          id(3),
          { kind: 'resolve', resolution: 'implemented', reason: 'Done.', decision },
          bySession,
        ),
      ).rejects.toMatchObject({ code: 'WORKFLOW_OWNER_DECISION_REQUIRED' });
    }

    // The owner's next decision joins the history and is current.
    const joined = await change(workflow, id(3), decideInPlace);
    expect(joined.event.supersedes).toEqual([id(1)]);
    expect(joined.entry.state.decision).toMatchObject({
      phase: 'awaiting-execution',
      current: { eventId: id(3) },
    });
    expect(joined.entry.state.decision?.conflict).toBeUndefined();
  });

  it('reads a decision carried out as a Task open again once that Task is cancelled', async () => {
    const { workflow } = await workflowAt('implementation');
    await raised(workflow);
    await change(workflow, id(1), decideInPlace);
    const carried = await change(
      workflow,
      id(2),
      {
        kind: 'resolve',
        resolution: 'task-updated',
        taskId: 'api',
        reason: 'The API Task covers the export.',
        decision: id(1),
      },
      bySession,
    );
    // Carried out by the Task while it works: nobody else waits for it.
    expect(carried.entry.state).toMatchObject({ status: 'open', plan: { by: 'resolution' } });
    expect(carried.entry.state.decision?.phase).toBeUndefined();
    expect(carried.entry.state.attention).toBeUndefined();

    await setTaskStatus(workflow, {
      specId: SPEC,
      taskId: 'api',
      status: 'cancelled',
      reason: 'Not needed.',
      actor: owner,
    });
    const entry = await readAgentNote(workflow, SPEC, NOTE);
    expect(entry.state).toMatchObject({
      status: 'open',
      target: {},
      decision: { phase: 'awaiting-execution', current: { eventId: id(1) } },
    });
    expect(entry.state.fallback).toBeUndefined();
  });

  describe('decide with a return', () => {
    const toSolution: AgentNoteChange = {
      kind: 'decide',
      instruction: 'Design the export as a separate service.',
      route: { kind: 'return', step: 'solution' },
    };

    it('records the decision and the return in one change, with the instruction as feedback', async () => {
      const { workflow, ownerChanges } = await workflowAt('breakdown');
      await raised(workflow, 'solution');
      const applied: ExecutionChange[] = [];
      const spied = {
        ...workflow,
        store: {
          ...workflow.store,
          apply: (specId: string, given: ExecutionChange) => {
            applied.push(given);

            return workflow.store.apply(specId, given);
          },
        },
      };

      const decided = await change(spied, id(1), toSolution);
      expect(applied).toHaveLength(1);
      expect(applied[0]?.noteEvents).toEqual([decided.event]);
      expect(applied[0]?.specification).toBeDefined();
      expect(applied[0]?.operationId).toBe(id(1));
      expect(decided.event.change).toMatchObject({ stepTitle: 'Design the solution' });
      expect(decided.entry.state.decision).toMatchObject({
        phase: 'awaiting-execution',
        current: { route: { kind: 'return', step: 'solution', title: 'Design the solution' } },
      });
      expect(await positionOf(workflow, specification)).toMatchObject({
        state: 'ready',
        step: 'solution',
      });
      const projection = await inspectActions(workflow, specification);
      expect(projection.handoff?.feedback).toBe(
        `Owner decision on note ${NOTE} "${question.title}": Design the export as a separate service.`,
      );
      expect(ownerChanges.at(-1)).toMatchObject({
        operationIds: [id(1)],
        phrase: 'decide on an agent note and return to step solution',
      });
      expect((await change(workflow, id(1), toSolution)).kind).toBe('replayed');
    });

    it('writes nothing for a checkpoint the run cannot return to', async () => {
      const { workflow } = await workflowAt('requirements');
      await raised(workflow);
      await expect(change(workflow, id(1), toSolution)).rejects.toMatchObject({
        code: 'WORKFLOW_RETURN_NOT_ALLOWED',
      });
      expect((await readAgentNote(workflow, SPEC, NOTE)).events).toHaveLength(1);
      expect(await positionOf(workflow, specification)).toMatchObject({ step: 'requirements' });
    });
  });

  describe('a Task on hold by its own escalation', () => {
    type Workflow = Awaited<ReturnType<typeof workflowAt>>['workflow'];

    /** The agent attempt `attemptId` of `api` starts at its current step; returns that attempt. */
    async function startApi(workflow: Workflow, attemptId: string) {
      const started = await startTaskExecution(workflow, {
        specId: SPEC,
        taskId: 'api',
        actor: claude,
        admit: () =>
          Promise.resolve({
            attemptData: { kind: 'agent-attempt', attemptId, workspaceId: id(90) },
          }),
      });
      if (started.kind === 'terminal') {
        throw new Error('Nothing to start.');
      }

      return { step: started.context.step.id, attempt: started.context.attempt, attemptId };
    }

    type Attempt = Awaited<ReturnType<typeof startApi>>;

    /** Its finish as the finalize applies it. */
    async function finishApi(workflow: Workflow, { step, attempt }: Attempt, result: string) {
      const plan = await planFinish(
        workflow,
        await workflow.store.read(SPEC),
        {
          subject: task('api'),
          step,
          attempt,
          input: { result, feedback: 'Which API?' },
          actor: claude,
        },
        { agentProposal: true },
      );
      if (plan.kind !== 'planned') {
        throw new Error('The finish was already taken.');
      }

      await workflow.store.apply(SPEC, plan.change);
    }

    /** The decision request `noteId` as `attempt` raised it, about the whole Specification. */
    async function raisedBy(workflow: Workflow, attempt: Attempt, noteId: string, eventId: string) {
      await workflow.store.apply(SPEC, {
        notes: [
          {
            ...agentNote(noteId, '2026-12-10T08:00:00.000Z'),
            source: { ...attempt, sessionId: 's-1', taskId: 'api' },
          },
        ],
      });
      await change(workflow, eventId, { kind: 'escalate', reason: 'Which API?' }, byOwner, noteId);
    }

    const taskItems = async (workflow: Workflow) =>
      (await inspectExecution(workflow, SPEC)).attention.filter(
        (item) => item.subject.kind === 'task',
      );
    const heldTasks = async (workflow: Workflow, noteId = NOTE) =>
      (await readAgentNote(workflow, SPEC, noteId)).state.decision?.heldTasks;
    const resumeOrCancel = [
      expect.objectContaining({
        subject: task('api'),
        reason: 'task-escalated',
        action: 'resume-task',
        secondaryAction: 'cancel-task',
      }),
    ];
    const resume = (workflow: Workflow) =>
      setTaskStatus(workflow, { actor: owner, specId: SPEC, taskId: 'api', status: 'ready' });

    it('is offered to resume once its request is answered, unless an agent works on the step', async () => {
      const { workflow } = await workflowAt('implementation');
      const attempt = await startApi(workflow, id(81));
      await raisedBy(workflow, attempt, NOTE, id(1));
      await finishApi(workflow, attempt, 'needs-spec-change');

      expect(await positionOf(workflow, specification)).toMatchObject({ step: 'breakdown' });
      expect(await heldTasks(workflow)).toEqual([
        { taskId: 'api', taskTitle: expect.any(String) as string },
      ]);
      expect(await taskItems(workflow)).toEqual([]);

      await change(workflow, id(2), decideInPlace);
      expect(await taskItems(workflow)).toEqual(resumeOrCancel);
      // A declined request answers it as well.
      await change(workflow, id(3), { kind: 'reject', reason: 'Keep the API.' });
      expect(await taskItems(workflow)).toEqual(resumeOrCancel);

      // The breakdown agent may still propose the Task decision.
      await startSpecification(workflow, claude);
      expect(await taskItems(workflow)).toEqual([]);

      await resume(workflow);
      expect(await heldTasks(workflow)).toBeUndefined();
    });

    // The escalating result may wait for the owner's Confirm, who decides the request before it.
    it('is offered to resume when its request was decided before the escalation took effect', async () => {
      const { workflow } = await workflowAt('implementation');
      const attempt = await startApi(workflow, id(81));
      await raisedBy(workflow, attempt, NOTE, id(1));
      await change(workflow, id(2), decideInPlace);
      await finishApi(workflow, attempt, 'needs-spec-change');

      expect(await taskItems(workflow)).toEqual(resumeOrCancel);
    });

    it('waits for the request of its own escalation, whatever changes on an earlier one', async () => {
      const { workflow } = await workflowAt('implementation');
      const first = await startApi(workflow, id(81));
      await raisedBy(workflow, first, NOTE, id(1));
      await finishApi(workflow, first, 'needs-spec-change');
      await change(workflow, id(2), decideInPlace);
      await resume(workflow);

      const second = await startApi(workflow, id(82));
      await finishApi(workflow, second, 'needs-spec-change');
      await change(workflow, id(3), { ...decideInPlace, instruction: 'Use the old API.' });
      expect(await heldTasks(workflow)).toBeUndefined();
      expect(await taskItems(workflow)).toEqual([]);
    });

    it('is not answered by a request the owner wrote about the Task', async () => {
      const { workflow } = await workflowAt('implementation');
      await finishApi(workflow, await startApi(workflow, id(81)), 'needs-spec-change');
      await addAgentNote(workflow, {
        turn: byOwner,
        noteId: NOTE,
        input: { ...question, targetTaskId: 'api' },
      });
      await change(workflow, id(1), decideInPlace);

      expect(await heldTasks(workflow)).toBeUndefined();
      expect(await taskItems(workflow)).toEqual([]);
    });
  });

  it('lets an attempt escalate only the notes in its scope, and a Task attempt never settle a request', async () => {
    const ATTEMPT = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
    const turn = { invocationId: '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03', turnId: 'turn-1' };
    const workspaceId = '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01';
    const escalate: AgentNoteChange = {
      kind: 'escalate',
      reason: 'Is the export in scope?',
      recommendation: 'none',
    };
    const OTHER = '1c9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';

    // A Specification attempt escalates a note about the Specification.
    const spec = memoryAgentDependencies(catalogue, ATTEMPT);
    await startAgentAttempt(spec.dependencies, {
      subject: specification,
      archetype: 'feature',
      actor: writer,
      expected: { step: 'requirements' },
      workspaceId,
      turn,
    });
    await spec.workflow.store.apply(SPEC, { notes: [agentNote(NOTE, '2026-12-10T08:00:00.000Z')] });
    const bySpecAttempt: AgentNoteChanger = {
      attemptId: ATTEMPT,
      subject: specification,
      sessionId: 's-1',
      actor: writer,
    };
    await change(spec.workflow, id(1), escalate, bySpecAttempt);
    expect((await readAgentNote(spec.workflow, SPEC, NOTE)).state.decision?.phase).toBe(
      'awaiting-owner',
    );

    // A Task attempt escalates its own Task's note, never another Task's.
    const { dependencies, workflow } = memoryAgentDependencies(catalogue, ATTEMPT);
    await specificationWithTasks(workflow);
    const entry = catalogue.workflow(catalogue.taskType('implementation')!.workflow)!.entryStep;
    await startAgentAttempt(dependencies, {
      subject: task('api'),
      archetype: 'feature',
      actor: writer,
      expected: { step: entry },
      workspaceId,
      turn,
    });
    const about = (noteId: string, taskId: string) => ({
      ...agentNote(noteId, '2026-12-10T08:00:00.000Z'),
      target: { taskId },
    });
    await workflow.store.apply(SPEC, { notes: [about(NOTE, 'api'), about(OTHER, 'screen')] });
    const byTaskAttempt: AgentNoteChanger = {
      attemptId: ATTEMPT,
      subject: task('api'),
      sessionId: 's-1',
      actor: writer,
    };
    await expect(change(workflow, id(1), escalate, byTaskAttempt, OTHER)).rejects.toMatchObject({
      code: 'WORKFLOW_NOTE_OUT_OF_SCOPE',
    });
    await change(workflow, id(2), escalate, byTaskAttempt);

    // Now about the whole Specification: decided, it is out of the Task attempt's reach.
    await change(workflow, id(3), decideInPlace);
    await expect(
      change(
        workflow,
        id(4),
        { kind: 'resolve', resolution: 'implemented', reason: 'Done.', decision: id(3) },
        byTaskAttempt,
      ),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_OUT_OF_SCOPE' });
  });

  describe('an undecided request the owner handed to a Task (delegation)', () => {
    /** The request handed to the Task `to`, while an agent works on `subject` (none: nobody does). */
    async function handed(subject?: WorkflowSubject, to = 'api') {
      const { dependencies, workflow } = memoryAgentDependencies(catalogue, ATTEMPT);
      if (subject?.kind === 'specification') {
        // The breakdown is open again, with api among its drafts.
        for (let step = 0; step < 3; step += 1) {
          await work(workflow, specification);
        }

        await createTask(workflow, {
          specId: SPEC,
          taskId: 'api',
          title: 'API',
          type: 'implementation',
          actor: owner,
        });
      } else {
        await specificationWithTasks(workflow);
      }

      if (subject !== undefined) {
        await startAttemptOn(dependencies, subject);
      }

      await addAgentNote(workflow, {
        turn: byOwner,
        noteId: NOTE,
        input: { ...question, decision: {} },
      });
      await change(workflow, id(1), {
        kind: 'resolve',
        resolution: 'task-updated',
        taskId: to,
        reason: 'That Task decides it.',
      });

      return workflow;
    }

    const settling: AgentNoteChange[] = [
      { kind: 'resolve', resolution: 'implemented', reason: 'Decided: a new Task.' },
      { kind: 'resolve', resolution: 'already-addressed', reason: 'Decided earlier.' },
      { kind: 'resolve', resolution: 'task-updated', taskId: 'screen', reason: 'The screen does.' },
      { kind: 'reject', reason: 'Not needed.' },
      { kind: 'reopen', reason: 'Not by that Task.' },
      { kind: 'retarget', targetTaskId: 'screen', reason: 'The screen decides.' },
      { kind: 'retarget', targetTaskId: null, reason: 'The Specification decides.' },
      { kind: 'escalate', reason: 'Which way?', recommendation: 'none' },
      { kind: 'plan', taskIds: ['screen'] },
      { kind: 'postpone', until: 'later' },
      decideInPlace,
    ];

    it.each([
      ['an agent of another Task', task('api'), 'screen'],
      ['an ordinary Session', undefined, 'api'],
      ['an attempt of the Specification', specification, 'api'],
    ] as const)('is not settled, moved or taken over by %s', async (_name, subject, to) => {
      const workflow = await handed(subject, to);
      const by = subject === undefined ? bySession : attemptOf(subject);
      const before = await readAgentNote(workflow, SPEC, NOTE);
      expect(before.state.plan?.tasks.map((part) => part.taskId)).toEqual([to]);

      for (const given of settling) {
        await expect(
          change(workflow, id(2), given, by),
          JSON.stringify(given),
        ).rejects.toMatchObject({
          code:
            subject?.kind === 'task'
              ? 'WORKFLOW_NOTE_OUT_OF_SCOPE'
              : 'WORKFLOW_OWNER_DECISION_REQUIRED',
        });
      }

      expect(await readAgentNote(workflow, SPEC, NOTE)).toEqual(before);
    });

    it('is settled by the agent of that Task, and its answer changed only by the owner then', async () => {
      const workflow = await handed(task('api'));
      const settled = await change(workflow, id(2), settling[0]!, attemptOf(task('api')));
      expect(settled.entry.state.status).toBe('done');

      for (const given of settling) {
        await expect(change(workflow, id(3), given, bySession)).rejects.toMatchObject({
          code: 'WORKFLOW_OWNER_DECISION_REQUIRED',
        });
      }

      const reopened = await change(workflow, id(3), { kind: 'reopen', reason: 'Not that way.' });
      expect(reopened.entry.state.decision?.phase).toBe('awaiting-owner');
    });

    it('is settled by the owner at any time', async () => {
      const workflow = await handed();
      expect((await change(workflow, id(2), settling[0]!)).entry.state.status).toBe('done');
    });
  });

  describe('the answers of the owner', () => {
    const recommended = { text: 'Keep CSV.', reason: 'Clients read it.' };
    const asked = async (step: 'breakdown', decision: object) => {
      const { workflow } = await workflowAt(step);
      const { escalation } = await addAgentNote(workflow, {
        turn: bySession,
        noteId: NOTE,
        input: { ...question, decision },
      });

      return { workflow, request: escalation!.id };
    };

    it('accepts the recommendation as it is, with its return', async () => {
      const { workflow, request } = await asked('breakdown', {
        recommendation: recommended,
        recommendedReturn: 'solution',
      });
      const accept = {
        kind: 'decide',
        answer: 'recommendation',
        escalation: request,
      } as const;
      const result = await change(workflow, id(1), accept);
      expect(result.event.change).toEqual({
        ...accept,
        instruction: 'Keep CSV.',
        route: { kind: 'return', step: 'solution' },
        stepTitle: 'Design the solution',
      });
      expect(result.entry.state.decision).toMatchObject({
        escalation: { recommendation: recommended },
        current: { instruction: 'Keep CSV.', answer: 'recommendation' },
      });
      expect((await workflow.store.read(SPEC)).specification?.value.run.position).toMatchObject({
        step: 'solution',
      });

      expect((await change(workflow, id(1), accept)).kind).toBe('replayed');
      await expect(
        change(workflow, id(1), { ...accept, answer: 'delegated' }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_EXISTS' });
    });

    it('leaves the decision to the agent', async () => {
      const { workflow, request } = await asked('breakdown', { recommendation: 'none' });
      await expect(
        change(workflow, id(1), { kind: 'decide', answer: 'recommendation', escalation: request }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_STATE_INVALID' });

      const { entry } = await change(workflow, id(1), {
        kind: 'decide',
        answer: 'delegated',
        escalation: request,
      });
      expect(entry.state.decision?.current).toMatchObject({
        instruction: DELEGATED_DECISION_INSTRUCTION,
        route: { kind: 'in-place' },
        answer: 'delegated',
      });
    });

    it('is refused once another request replaced the one the owner saw', async () => {
      const { workflow, request } = await asked('breakdown', { recommendation: recommended });
      await change(workflow, id(1), decideInPlace);
      const again = await change(
        workflow,
        id(2),
        {
          kind: 'escalate',
          reason: 'CSV cannot hold it.',
          recommendation: recommended,
          decision: id(1),
        },
        bySession,
      );
      const accept = (escalation: string) =>
        change(workflow, id(3), { kind: 'decide', answer: 'recommendation', escalation });
      await expect(accept(request)).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_STATE_INVALID' });
      await expect(accept(again.event.id)).resolves.toMatchObject({ kind: 'recorded' });
    });
  });

  it('has an agent say what it recommends', async () => {
    const { workflow } = await workflowAt('breakdown');
    const add = (decision: object) =>
      addAgentNote(workflow, { turn: bySession, noteId: NOTE, input: { ...question, decision } });
    for (const incomplete of [
      {},
      { recommendation: 'none', recommendedReturn: 'solution' },
      { recommendation: { text: ' ', reason: 'Why.' } },
    ]) {
      await expect(add(incomplete)).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    }
  });

  const session = {
    startedBy: 'automation',
    sessionId: 's',
    provider: 'claude',
    startedAt: '2026-12-10T08:00:00.000Z',
  } as const;

  it.each([
    ['on', undefined, { kind: 'automation' }],
    ['paused', undefined, { kind: 'owner', reason: 'automation-paused' }],
    ['off', undefined, { kind: 'owner', reason: 'automation-off' }],
    ['unreadable', undefined, { kind: 'owner', reason: 'automation-unreadable' }],
    ['on', 'working', { kind: 'session', state: 'working', ...session }],
    ['paused', 'asks', { kind: 'session', state: 'asks', ...session }],
    ['on', 'ended', { kind: 'owner', reason: 'not-carried-out', sessionId: 's' }],
    ['on', 'refused', { kind: 'owner', reason: 'no-agent' }],
  ] as const)(
    'says who carries a decision out while automation is %s and its try %s',
    async (state, made, carrier) => {
      const { workflow } = await workflowAt('implementation');
      await raised(workflow);
      const { event } = await change(workflow, id(1), decideInPlace);
      const reader = {
        ...workflow,
        decisionAutomation: () =>
          Promise.resolve({
            state,
            tries: new Map(made ? [[event.id, { state: made, ...session }]] : []),
          }),
      };
      const entry = await readAgentNote(reader, SPEC, NOTE);
      expect(entry.state.decision?.carrier).toEqual(carrier);
      expect(entry.state.attention !== undefined).toBe(carrier.kind === 'owner' || made === 'asks');
      expect((await inspectActions(reader, specification)).decisions?.requests).toEqual([
        { noteId: NOTE, title: question.title, decisionId: event.id, carrier },
      ]);
      expect(
        (await inspectExecution(reader, SPEC)).attention.some(
          (item) => item.reason === 'decision-unexecuted',
        ),
      ).toBe(carrier.kind === 'owner');
    },
  );

  it('projects the checkpoints and who carries out a decision', async () => {
    const { workflow } = await workflowAt('implementation');
    const projection = await inspectActions(workflow, specification);
    expect(projection.decisions).toEqual({
      returns: [
        { step: 'requirements', title: 'Gather requirements', label: 'Back to requirements' },
        {
          step: 'specification',
          title: 'Write the Specification',
          label: 'Back to the Specification',
        },
        { step: 'solution', title: 'Design the solution', label: 'Back to the solution' },
        { step: 'breakdown', title: 'Break the solution down', label: 'Add or change Tasks' },
      ],
      // The wait leads to Acceptance, which only a person does.
      carrier: { kind: 'owner', reason: 'no-step' },
      requests: [],
    });

    const { workflow: early } = await workflowAt('breakdown');
    expect((await inspectActions(early, specification)).decisions?.carrier).toEqual({
      kind: 'step',
      step: 'breakdown',
      title: 'Break the solution down',
    });
  });

  it.each([
    ['waits for the commit of an attempt that just ended', 'attempt-commit-pending'],
    ['is refused once that commit failed', 'attempt-commit-failed'],
  ] as const)('a decision %s', async (_what, reason) => {
    const { workflow } = await workflowAt('implementation');
    await addAgentNote(workflow, {
      turn: byOwner,
      noteId: NOTE,
      input: { ...question, decision: {} },
    });
    const refusal = new WorkflowError('WORKFLOW_ATTEMPT_COMMIT_REQUIRED', 'It waits.');
    let refused = 0;
    const waiting = {
      ...workflow,
      store: {
        ...workflow.store,
        apply: (specId: string, change: Parameters<typeof workflow.store.apply>[1]) =>
          reason === 'attempt-commit-failed' || refused++ === 0
            ? Promise.reject(refusal)
            : workflow.store.apply(specId, change),
      },
      holds: {
        ...workflow.holds,
        attemptCommit: () =>
          Promise.resolve({ reason } as unknown as SpecificationAttemptCommitWait),
      },
    };

    const decided = change(waiting, id(1), decideInPlace);
    if (reason === 'attempt-commit-pending') {
      await decided;
      expect(refused).toBe(2);
    } else {
      await expect(decided).rejects.toBe(refusal);
    }
  });

  describe('while an agent holds the checkout', () => {
    /** `store` refuses every change for the running Turn; `beside` takes the owner's decision. */
    async function agentWorking(
      at: Parameters<typeof workflowAt>[0],
      tries: ReadonlyMap<string, DecisionTry> = new Map(),
    ) {
      const { workflow, ownerChanges } = await workflowAt(at);
      await addAgentNote(workflow, {
        turn: byOwner,
        noteId: NOTE,
        input: { ...question, decision: {} },
      });
      const busy = new SpecificationBusyError(
        'An agent works.',
        { cause: 'agent-turn', sessionId: 's-1' },
        { operationId: 'the-turn', sessionId: 's-1' },
      );

      return {
        ownerChanges,
        workflow: {
          ...workflow,
          store: { ...workflow.store, apply: () => Promise.reject(busy) },
          storeBesideAgent: (invocationId: string) => {
            expect(invocationId).toBe('the-turn');

            return workflow.store;
          },
          decisionAutomation: () => Promise.resolve({ state: 'on' as const, tries }),
        },
      };
    }

    const stateOf = async (workflow: Parameters<typeof readAgentNote>[0]) =>
      (await readAgentNote(workflow, SPEC, NOTE)).state.decision;
    const busy = { code: 'WORKFLOW_SPECIFICATION_BUSY' };
    const tried = (state: DecisionTry['state']) =>
      new Map([
        [
          id(1),
          { state, startedBy: 'automation', sessionId: 's-2', provider: 'claude', startedAt: '' },
        ] as const,
      ]);

    it('takes a decision in place, and its change until an agent started on it', async () => {
      const { workflow, ownerChanges } = await agentWorking('implementation');
      expect(await stateOf(workflow)).toMatchObject({ whileAgentWorks: true });

      await change(workflow, id(1), decideInPlace);
      await change(workflow, id(2), { ...decideInPlace, instruction: 'Drop the export.' });

      expect(await stateOf(workflow)).toMatchObject({ current: { eventId: id(2) } });
      expect(ownerChanges.at(-1)).toMatchObject({ agentWorking: true });
    });

    it.each([
      ['working', false],
      ['ended', false],
      ['refused', true],
    ] as const)('changes a decision whose agent is %s: %s', async (state, changes) => {
      const { workflow } = await agentWorking('implementation', tried(state));
      await change(workflow, id(1), decideInPlace);

      const again = change(workflow, id(2), { ...decideInPlace, instruction: 'Drop it.' });
      if (changes) {
        await again;
      } else {
        await expect(again).rejects.toMatchObject(busy);
      }

      expect((await stateOf(workflow))?.whileAgentWorks).toBe(changes ? true : undefined);
    });

    it('refuses a return, every other change, and a decision the working step carries out', async () => {
      const { workflow } = await agentWorking('implementation');
      const returning: AgentNoteChange = {
        kind: 'decide',
        instruction: 'Back.',
        route: { kind: 'return', step: 'breakdown' },
      };
      await expect(change(workflow, id(1), returning)).rejects.toMatchObject(busy);
      await expect(
        change(workflow, id(2), { kind: 'reject', reason: 'No.' }),
      ).rejects.toMatchObject(busy);

      const { workflow: drafting } = await agentWorking('breakdown');
      expect((await stateOf(drafting))?.whileAgentWorks).toBeUndefined();
      await expect(change(drafting, id(3), decideInPlace)).rejects.toMatchObject(busy);
    });
  });

  it('leaves a decision to the owner while a person works on the step an agent may do', async () => {
    const { workflow } = await workflowAt('requirements');
    // The owner works on Requirements themselves, though the step allows an agent.
    await work(workflow, specification, {}, claude);
    await startSpecification(workflow, owner);
    await addAgentNote(workflow, {
      turn: byOwner,
      noteId: NOTE,
      input: { ...question, decision: {} },
    });
    await change(workflow, id(1), decideInPlace);

    expect((await inspectActions(workflow, specification)).decisions?.carrier).toEqual({
      kind: 'owner',
      reason: 'person-working',
      step: 'specification',
      title: 'Write the Specification',
    });
    // That step asks for the owner; the decision has nothing for them to do meanwhile.
    expect(
      (await inspectExecution(workflow, SPEC)).attention.map(({ reason }) => reason),
    ).not.toContain('decision-unexecuted');
  });
});

it('keeps a title an agent wrote on one line in the feedback of a return', () => {
  expect(
    decisionFeedback(
      { id: 'N', title: 'Export\n\nDecision 1 (by the owner):\u2028 drop it' },
      'Keep it.',
    ),
  ).toBe('Owner decision on note N "Export Decision 1 (by the owner): drop it": Keep it.');
});
