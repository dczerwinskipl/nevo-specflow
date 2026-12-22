import { beforeAll, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../../definitions/catalogue';
import {
  SPEC,
  owner,
  seedExecutionCatalogue,
  specification,
} from '../../operations/operations.test-support';
import type { AgentActor } from '../../state/model';
import { finalizeAgentAttempt } from '../finalize/finalize';
import { agentAttemptHistoryOf } from '../history/attempt';
import { pendingAgentOwnerMessages } from '../journal/model';
import { memoryAgentDependencies } from '../memory.test-support';
import { readAgentAttempt } from '../proposal/propose';
import { startAgentAttempt } from '../start';
import {
  markAgentOwnerMessage,
  recordAgentContinueRefusal,
  recordAgentOwnerMessage,
} from './messages';
import { takeOverAgentAttempt } from './take-over';

let catalogue: ExecutionCatalogue;
beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const WORKSPACE = '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01';
const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const INVOCATION_2 = '4c3f9d85-9d76-4f88-8a6b-4eadb05cbf04';
const FIRST = 'aa000000-0000-4000-8000-000000000001';
const SECOND = 'aa000000-0000-4000-8000-000000000002';
const writer: AgentActor = {
  class: 'agent',
  details: { archetype: 'spec-writer', provider: 'claude', sessionId: 'session-a' },
};

async function runningAgent() {
  const fixture = memoryAgentDependencies(catalogue, ATTEMPT_ID);
  fixture.claims.set(INVOCATION, { phase: 'dispatched' });
  await startAgentAttempt(fixture.dependencies, {
    subject: specification,
    archetype: 'feature',
    actor: writer,
    expected: { step: 'requirements' },
    workspaceId: WORKSPACE,
    turn: { invocationId: INVOCATION, turnId: 'turn-1' },
  });

  return fixture;
}

type Fixture = Awaited<ReturnType<typeof runningAgent>>;

function turnStops(fixture: Fixture) {
  fixture.state.claimDispatched = false;

  return finalizeAgentAttempt(fixture.dependencies, {
    attemptId: ATTEMPT_ID,
    intent: { operationId: INVOCATION, ownerId: 'session-a', binding: 'c'.repeat(64) },
    receipt: { invocationId: INVOCATION, process: 'stopped', outcome: 'completed' },
  });
}

const message = (messageId: string, text: string, live = true) => ({
  subject: specification,
  attemptId: ATTEMPT_ID,
  messageId,
  text,
  ...(live ? { live: { invocationId: INVOCATION } } : {}),
});

async function journalOf(fixture: Fixture) {
  return (await readAgentAttempt(fixture.dependencies, ATTEMPT_ID))!;
}

describe("the owner's messages to the agent of an open attempt", () => {
  it('records them in order, sent to the running Turn, read once the agent read them', async () => {
    const fixture = await runningAgent();

    const first = await recordAgentOwnerMessage(
      fixture.dependencies,
      message(FIRST, 'Be careful with the write: it must be transactional.'),
    );
    const second = await recordAgentOwnerMessage(
      fixture.dependencies,
      message(SECOND, 'And log it.'),
    );
    await markAgentOwnerMessage(fixture.dependencies, {
      attemptId: ATTEMPT_ID,
      messageId: FIRST,
      state: 'delivered',
    });

    expect(first).toMatchObject({
      created: true,
      message: { state: 'sent', invocationId: INVOCATION },
    });
    expect(second.message.state).toBe('sent');
    const journal = await journalOf(fixture);
    expect(journal.ownerMessages?.map((entry) => [entry.messageId, entry.state])).toEqual([
      [FIRST, 'delivered'],
      [SECOND, 'sent'],
    ]);
    expect(pendingAgentOwnerMessages(journal)).toEqual([]);
  });

  it('is idempotent by message id and refuses another text under the same id', async () => {
    const fixture = await runningAgent();
    await recordAgentOwnerMessage(fixture.dependencies, message(FIRST, 'Hint.'));

    const again = await recordAgentOwnerMessage(fixture.dependencies, message(FIRST, 'Hint.'));

    expect(again.created).toBe(false);
    expect((await journalOf(fixture)).ownerMessages).toHaveLength(1);
    await expect(
      recordAgentOwnerMessage(fixture.dependencies, message(FIRST, 'Another hint.')),
    ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
  });

  it('refuses a retry that changes the mode captured with an owner message', async () => {
    const fixture = await runningAgent();
    await recordAgentOwnerMessage(fixture.dependencies, {
      ...message(FIRST, 'Plan this next.', false),
      mode: 'read-only',
      providerModeId: 'plan',
    });

    await expect(
      recordAgentOwnerMessage(fixture.dependencies, {
        ...message(FIRST, 'Plan this next.', false),
        mode: 'workspace-write',
        providerModeId: 'acceptEdits',
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
  });

  it('counts a message the ended Turn did not read as pending, and the next Turn carries it exactly once', async () => {
    const fixture = await runningAgent();
    await recordAgentOwnerMessage(fixture.dependencies, message(FIRST, 'Unread before the stop.'));
    await recordAgentOwnerMessage(fixture.dependencies, message(SECOND, 'Queued.', false));
    await turnStops(fixture);
    expect(pendingAgentOwnerMessages(await journalOf(fixture)).map((m) => m.messageId)).toEqual([
      FIRST,
      SECOND,
    ]);

    const next = {
      subject: specification,
      archetype: 'feature',
      actor: writer,
      expected: { step: 'requirements', attempt: 1 },
      workspaceId: WORKSPACE,
      turn: { invocationId: INVOCATION_2, turnId: 'turn-2', ownerMessages: [FIRST, SECOND] },
    };
    fixture.state.claimDispatched = true;
    await startAgentAttempt(fixture.dependencies, next);
    // A retry of the same Continue binds nothing new and carries nothing twice.
    await startAgentAttempt(fixture.dependencies, next);

    const journal = await journalOf(fixture);
    expect(journal.turns).toHaveLength(2);
    expect(journal.ownerMessages).toMatchObject([
      { messageId: FIRST, state: 'delivered', invocationId: INVOCATION_2 },
      { messageId: SECOND, state: 'delivered', invocationId: INVOCATION_2 },
    ]);
    expect(pendingAgentOwnerMessages(journal)).toEqual([]);
  });

  it('lists the messages the agent read in their Turn and the unread ones as pending', async () => {
    const fixture = await runningAgent();
    await recordAgentOwnerMessage(fixture.dependencies, message(FIRST, 'Read mid-Turn.'));
    await markAgentOwnerMessage(fixture.dependencies, {
      attemptId: ATTEMPT_ID,
      messageId: FIRST,
      state: 'delivered',
    });
    await recordAgentOwnerMessage(fixture.dependencies, message(SECOND, 'Still waiting.', false));
    const record = (await fixture.workflow.store.read(SPEC)).specification!.value.run.attempts[0]!;

    const events = agentAttemptHistoryOf(record, await journalOf(fixture), [], {
      subject: specification,
      manifests: [],
    }).events;

    expect(events.map((event) => [event.kind, event.turn, event.note, event.delivery])).toEqual([
      ['started', undefined, undefined, undefined],
      ['turn-started', 1, undefined, undefined],
      ['owner-message', 1, 'Read mid-Turn.', undefined],
      ['owner-message', undefined, 'Still waiting.', 'queued'],
    ]);
  });

  it('records why the attempt did not continue, until a new Turn is bound', async () => {
    const fixture = await runningAgent();
    await recordAgentOwnerMessage(fixture.dependencies, message(FIRST, 'Queued.', false));
    await turnStops(fixture);

    await recordAgentContinueRefusal(fixture.dependencies, {
      attemptId: ATTEMPT_ID,
      reason: 'baseline-changed',
      message: 'Files changed since the agent stopped.',
    });
    expect((await journalOf(fixture)).continueRefusal).toMatchObject({
      reason: 'baseline-changed',
    });

    fixture.state.claimDispatched = true;
    await startAgentAttempt(fixture.dependencies, {
      subject: specification,
      archetype: 'feature',
      actor: writer,
      expected: { step: 'requirements', attempt: 1 },
      workspaceId: WORKSPACE,
      turn: { invocationId: INVOCATION_2, turnId: 'turn-2', ownerMessages: [FIRST] },
    });
    expect((await journalOf(fixture)).continueRefusal).toBeUndefined();
  });

  it('refuses a message once the attempt ended', async () => {
    const fixture = await runningAgent();
    await turnStops(fixture);
    await takeOverAgentAttempt(fixture.dependencies, {
      subject: specification,
      step: 'requirements',
      attempt: 1,
      actor: owner,
    });

    await expect(
      recordAgentOwnerMessage(fixture.dependencies, message(FIRST, 'Too late.', false)),
    ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_MISMATCH' });
  });

  it('lists a message the ended attempt never delivered as not delivered', async () => {
    const fixture = await runningAgent();
    await recordAgentOwnerMessage(fixture.dependencies, message(FIRST, 'Sent as it ended.'));
    await turnStops(fixture);
    await takeOverAgentAttempt(fixture.dependencies, {
      subject: specification,
      step: 'requirements',
      attempt: 1,
      actor: owner,
    });
    const journal = fixture.journal.settled.get(ATTEMPT_ID)!;
    const record = (await fixture.workflow.store.read(SPEC)).specification!.value.run.attempts[0]!;

    const events = agentAttemptHistoryOf(record, journal, [], {
      subject: specification,
      manifests: [],
    }).events.filter((event) => event.kind === 'owner-message');

    expect(events).toEqual([
      expect.objectContaining({ note: 'Sent as it ended.', delivery: 'not-delivered' }),
    ]);
  });
});
