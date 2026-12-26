import { beforeAll, describe, expect, it } from 'vitest';

import { sha256Hex } from '../../../hash';
import type { ExecutionCatalogue } from '../../definitions/catalogue';
import { WorkflowError } from '../../errors';
import {
  SPEC,
  owner,
  seedExecutionCatalogue,
  specificationWithTasks,
  task,
} from '../../operations/operations.test-support';
import type { AgentActor } from '../../state/model';
import { finalizeAgentAttempt } from '../finalize/finalize';
import { pendingAgentOwnerMessages } from '../journal/model';
import { memoryAgentDependencies } from '../memory.test-support';
import { returnDuringAgentAttempt } from '../owner/return';
import { takeOverAgentAttempt } from '../owner/take-over';
import { proposeAgentFinish, readAgentAttempt } from '../proposal/propose';
import { startAgentAttempt } from '../start';
import { answerTaskChange } from './answer';
import { taskChangesOf } from './model';
import { proposeTaskChange } from './propose';

let catalogue: ExecutionCatalogue;
beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const FIRST = 'aa000000-0000-4000-8000-000000000001';
const SECOND = 'aa000000-0000-4000-8000-000000000002';
const TEXT = '# API\n\nUse the old table.\n';
const NEW_TEXT = '# API\n\nUse the new table.\n';
const subject = task('api');
const actor: AgentActor = {
  class: 'agent',
  details: { archetype: 'implementer', provider: 'claude', sessionId: 'session-a' },
};
const turn = {
  actor,
  attemptId: ATTEMPT_ID,
  invocationId: INVOCATION,
  subject,
  step: '',
  attempt: 1,
};

async function workingAgent() {
  const fixture = memoryAgentDependencies(catalogue, ATTEMPT_ID);
  await specificationWithTasks(fixture.workflow);
  const text = (value: string) => {
    fixture.workflow.references.documentTexts.set('task:api/task.md', value);
    fixture.workflow.references.taskDocuments.set('api', [
      { path: 'task.md', revision: sha256Hex(value) },
    ]);
  };

  fixture.workflow.store.saveDocument(SPEC, 'api', 'task.md', TEXT);
  text(TEXT);
  fixture.claims.set(INVOCATION, { phase: 'dispatched' });
  const started = await startAgentAttempt(fixture.dependencies, {
    subject,
    actor,
    expected: { step: 'implement' },
    workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
    turn: { invocationId: INVOCATION, turnId: 'turn-1' },
  });

  return {
    ...fixture,
    text,
    step: started.context.step.id,
    journalNow: async () => (await readAgentAttempt(fixture.dependencies, ATTEMPT_ID))!,
    taskText: () => fixture.workflow.store.document(SPEC, 'api', 'task.md'),
  };
}

type Fixture = Awaited<ReturnType<typeof workingAgent>>;

const propose = (
  fixture: Fixture,
  overrides: Partial<Parameters<typeof proposeTaskChange>[1]> = {},
) =>
  proposeTaskChange(fixture.dependencies, {
    turn: { ...turn, step: fixture.step },
    proposalId: FIRST,
    taskId: 'api',
    content: NEW_TEXT,
    expectedRevision: sha256Hex(TEXT),
    reason: 'The old table is gone.',
    ...overrides,
  });

const answer = (
  fixture: Fixture,
  value: 'allow' | 'deny',
  overrides: Partial<Parameters<typeof answerTaskChange>[1]> = {},
) =>
  answerTaskChange(fixture.dependencies, {
    subject,
    attemptId: ATTEMPT_ID,
    proposalId: FIRST,
    answer: value,
    actor: owner,
    ...overrides,
  });

function turnEnds(fixture: Fixture) {
  fixture.state.claimDispatched = false;

  return finalizeAgentAttempt(fixture.dependencies, {
    attemptId: ATTEMPT_ID,
    intent: { operationId: INVOCATION, ownerId: 'session-a', binding: 'c'.repeat(64) },
    receipt: { invocationId: INVOCATION, process: 'stopped', outcome: 'completed' },
  });
}

const statesOf = async (fixture: Fixture) =>
  taskChangesOf(await fixture.journalNow()).map((change) => change.state);

describe("an agent's change of its own Task", () => {
  it('is recorded for the owner and writes nothing; the same request is the same proposal', async () => {
    const fixture = await workingAgent();

    expect(await propose(fixture)).toEqual({ kind: 'recorded', proposalId: FIRST });
    expect(await propose(fixture)).toEqual({ kind: 'replayed', proposalId: FIRST });

    expect(fixture.taskText()).toBe(TEXT);
    expect(taskChangesOf(await fixture.journalNow())).toMatchObject([
      { proposalId: FIRST, taskId: 'api', turnId: 'turn-1', state: 'open' },
    ]);
  });

  it('is replaced by a newer one, which alone can be answered', async () => {
    const fixture = await workingAgent();
    await propose(fixture);

    expect(await propose(fixture, { proposalId: SECOND, content: '# API\n\nOther.\n' })).toEqual({
      kind: 'replaced',
      proposalId: SECOND,
    });
    expect(await statesOf(fixture)).toEqual(['replaced', 'open']);
    await expect(answer(fixture, 'allow')).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
    });
  });

  it('is refused with what became of it when the same request comes after its end', async () => {
    const fixture = await workingAgent();
    await propose(fixture);
    await propose(fixture, { proposalId: SECOND, content: '# API\n\nOther.\n' });
    await expect(propose(fixture)).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
      message: expect.stringContaining('replaced this proposal by a newer one') as string,
    });

    await answer(fixture, 'deny', { proposalId: SECOND });
    await expect(propose(fixture, { proposalId: SECOND })).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
      message: expect.stringContaining('denied this change already') as string,
    });
    expect(await statesOf(fixture)).toEqual(['replaced', 'denied']);
  });

  it('is refused for another Task, another text than the present one, and no change', async () => {
    const fixture = await workingAgent();

    await expect(propose(fixture, { taskId: 'screen' })).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
    });
    await expect(propose(fixture, { expectedRevision: sha256Hex('older') })).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
    });
    for (const invalid of [{ content: TEXT }, { content: ' ' }, { reason: ' ' }]) {
      await expect(propose(fixture, invalid)).rejects.toMatchObject({
        code: 'WORKFLOW_INPUT_INVALID',
      });
    }

    expect(await statesOf(fixture)).toEqual([]);
  });

  it('writes exactly the proposed text once allowed, and tells the running agent', async () => {
    const fixture = await workingAgent();
    await propose(fixture);

    const allowed = await answer(fixture, 'allow', { live: { invocationId: INVOCATION } });

    expect(allowed).toMatchObject({
      created: true,
      change: { state: 'allowed', messageId: allowed.message.messageId },
      message: { state: 'sent', invocationId: INVOCATION },
    });
    expect(fixture.taskText()).toBe(NEW_TEXT);
    // The same answer again changes nothing; the other one is refused.
    expect(await answer(fixture, 'allow')).toMatchObject({ created: false });
    await expect(answer(fixture, 'deny')).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
    });
  });

  it('writes the allowed text after the Turn ended too, and leaves the answer for the next Turn', async () => {
    const fixture = await workingAgent();
    await propose(fixture);
    await turnEnds(fixture);
    expect(await statesOf(fixture)).toEqual(['open']);

    const { message } = await answer(fixture, 'allow');

    expect(fixture.taskText()).toBe(NEW_TEXT);
    expect(pendingAgentOwnerMessages(await fixture.journalNow())).toMatchObject([
      { messageId: message.messageId, state: 'queued' },
    ]);
  });

  it('writes nothing when denied', async () => {
    const fixture = await workingAgent();
    await propose(fixture);

    expect(await answer(fixture, 'deny')).toMatchObject({ change: { state: 'denied' } });
    expect(fixture.taskText()).toBe(TEXT);
  });

  it('never overwrites a text that changed after the proposal', async () => {
    const fixture = await workingAgent();
    await propose(fixture);
    fixture.text('# API\n\nThe owner wrote this.\n');

    expect(await answer(fixture, 'allow')).toMatchObject({ change: { state: 'outdated' } });
    expect(fixture.taskText()).toBe(TEXT);
  });

  it('records an answer a crash left written but unrecorded, without a second write', async () => {
    const fixture = await workingAgent();
    await propose(fixture);
    fixture.text(NEW_TEXT);
    const before = fixture.events.filter((event) => event === 'store').length;

    expect(await answer(fixture, 'allow')).toMatchObject({ change: { state: 'allowed' } });
    expect(fixture.events.filter((event) => event === 'store')).toHaveLength(before);
  });

  it('is not denied once a stopped Allow wrote it, also when that write is still to be finished', async () => {
    const fixture = await workingAgent();
    await propose(fixture);
    fixture.workflow.holds.pendingChange = true;
    const original = { ...fixture.dependencies.finalize };
    // Finishing the pending change puts the allowed text in place.
    (fixture.dependencies.finalize as { store: unknown }).store = (owned: never) => ({
      ...original.store(owned),
      apply: () => {
        fixture.text(NEW_TEXT);
        fixture.workflow.holds.pendingChange = false;

        return Promise.resolve({});
      },
    });

    await expect(answer(fixture, 'deny')).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
      message: expect.stringContaining('was written to task.md already') as string,
    });
    expect(await statesOf(fixture)).toEqual(['open']);
    expect(await answer(fixture, 'allow')).toMatchObject({ change: { state: 'allowed' } });
  });

  it('is answered only by a person, and not while the process is unknown or the step is over', async () => {
    const fixture = await workingAgent();
    await propose(fixture);

    await expect(answer(fixture, 'allow', { actor: actor as never })).rejects.toMatchObject({
      code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    });
    await expect(answer(fixture, 'allow', { subject: task('screen') })).rejects.toMatchObject({
      code: 'WORKFLOW_SUBJECT_NOT_FOUND',
    });
    fixture.claims.get(INVOCATION)!.phase = 'unknown';
    await expect(answer(fixture, 'allow')).rejects.toMatchObject({
      code: 'WORKFLOW_SPECIFICATION_BUSY',
    });
    fixture.claims.get(INVOCATION)!.phase = 'dispatched';
    await returnDuringAgentAttempt(fixture.dependencies, {
      subject,
      step: 'implement',
      feedback: 'Again.',
      actor: owner,
    });
    await expect(answer(fixture, 'allow')).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
    });
    expect(fixture.taskText()).toBe(TEXT);
  });

  it('becomes an ordinary note when the agent finishes without an answer', async () => {
    const fixture = await workingAgent();
    await propose(fixture);
    await proposeAgentFinish(fixture.dependencies, {
      turn: { ...turn, step: fixture.step },
      input: {},
    });
    await expect(answer(fixture, 'allow')).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
    });

    expect(await turnEnds(fixture)).toMatchObject({ kind: 'finished' });

    const [change] = taskChangesOf(await fixture.journalNow());
    expect(change).toMatchObject({ state: 'closed' });
    const { notes } = await fixture.workflow.store.readNotes(SPEC);
    expect(notes).toMatchObject([
      { id: change!.noteId, kind: 'issue', target: {}, source: { taskId: 'api' } },
    ]);
    expect(notes[0]!.body).toContain('Use the new table.');
    expect(fixture.taskText()).toBe(TEXT);
  });

  const endings: Record<string, (fixture: Fixture) => Promise<unknown>> = {
    'the owner takes over': (fixture) =>
      takeOverAgentAttempt(fixture.dependencies, {
        subject,
        step: fixture.step,
        attempt: 1,
        actor: owner,
      }),
    'the owner returns the step': (fixture) =>
      returnDuringAgentAttempt(fixture.dependencies, {
        subject,
        step: fixture.step,
        feedback: 'Again.',
        actor: owner,
      }),
  };

  it.each(Object.keys(endings))('becomes an ordinary note when %s', async (ending) => {
    const fixture = await workingAgent();
    await propose(fixture);
    await turnEnds(fixture);

    await endings[ending]!(fixture);

    await expectLeftAsNote(fixture);
  });

  it('becomes an ordinary note when a return asked for during the Turn applies at its end', async () => {
    const fixture = await workingAgent();
    await propose(fixture);
    await endings['the owner returns the step']!(fixture);
    expect(await statesOf(fixture)).toEqual(['open']);

    expect(await turnEnds(fixture)).toMatchObject({ kind: 'returned' });

    await expectLeftAsNote(fixture);
  });

  it('stays a note, and closed, when the finish is refused after it was left', async () => {
    const fixture = await workingAgent();
    await propose(fixture);
    await proposeAgentFinish(fixture.dependencies, {
      turn: { ...turn, step: fixture.step },
      input: {},
    });
    const original = { ...fixture.dependencies.finalize };
    (fixture.dependencies.finalize as { store: unknown }).store = (owned: never) => {
      const real = original.store(owned);

      return {
        ...real,
        // The note is written, the step is refused.
        apply: (specId: string, change: { notes?: unknown }) =>
          change.notes
            ? real.apply(specId, change as never)
            : Promise.reject(new WorkflowError('WORKFLOW_STATE_CONFLICT', 'Changed meanwhile.')),
      };
    };

    expect(await turnEnds(fixture)).toMatchObject({ kind: 'refused' });

    await expectLeftAsNote(fixture);
  });

  it('says in its note that a text too long for a note is cut', async () => {
    const fixture = await workingAgent();
    const long = `# API\n\n${'word '.repeat(4000)}`;
    await propose(fixture, { content: long });
    await turnEnds(fixture);
    await endings['the owner takes over']!(fixture);

    const [note] = (await fixture.workflow.store.readNotes(SPEC)).notes;
    expect(note!.body).toContain('too long for a note');
    expect(note!.body).toContain(`has ${String(long.length)} characters`);
    expect(note!.body).toContain('The old table is gone.');
  });
});

async function expectLeftAsNote(fixture: Fixture) {
  const [change] = taskChangesOf(await fixture.journalNow());
  expect(change).toMatchObject({ state: 'closed', noteId: expect.any(String) as string });
  expect((await fixture.workflow.store.readNotes(SPEC)).notes).toMatchObject([
    {
      id: change!.noteId,
      kind: 'issue',
      body: expect.stringContaining('Use the new table.') as string,
    },
  ]);
}
