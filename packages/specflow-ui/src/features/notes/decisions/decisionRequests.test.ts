import { describe, expect, it } from 'vitest';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import {
  awaitingDecisionNote,
  decidedDecisionNote,
  givenBackDecisionNote,
  replacedDecisionNote,
  implementedNote,
  openNote,
  ownerDecisionNote,
  withAttention,
} from '../page/noteEntries.stories-support';
import { orderNotes } from '../page/noteEntries';
import {
  checkoutBusyOf,
  decisionEvents,
  decisionPhaseOf,
  isGiveBack,
  returnBlockOf,
} from './decisionRequests';

const step = { id: 'implement', title: 'Implement' };

describe('decision requests', () => {
  it('reads the phase from the folded state; an ended run left an open one open', () => {
    expect(decisionPhaseOf(openNote)).toBeUndefined();
    expect(decisionPhaseOf(awaitingDecisionNote)).toBe('awaiting-owner');
    expect(decisionPhaseOf(decidedDecisionNote)).toBe('awaiting-execution');
    expect(decisionPhaseOf(awaitingDecisionNote, true)).toBe('left-open');
  });

  it('lists a request waiting for the owner first, a decided one after the notes to review', () => {
    const ordered = orderNotes(
      [implementedNote, openNote, decidedDecisionNote, ownerDecisionNote].map(withAttention),
      { specEnded: false, held: false },
    );

    expect(ordered.map((entry) => entry.note.id)).toEqual([
      ownerDecisionNote.note.id,
      openNote.note.id,
      decidedDecisionNote.note.id,
      implementedNote.note.id,
    ]);
  });

  it('marks the decision in force', () => {
    expect([...decisionEvents(decidedDecisionNote).values()]).toEqual(['current']);
    expect([...decisionEvents(replacedDecisionNote).values()]).toEqual(['superseded', 'current']);
    expect([...decisionEvents(givenBackDecisionNote).values()]).toEqual(['given-back']);
  });

  it('marks the decision an agent gave back, not a later one merged from another clone', () => {
    const [, first, giveBack] = givenBackDecisionNote.events;
    const [, , second] = replacedDecisionNote.events;
    // The owner changed the decision in one clone before the agent gave the first one back in another.
    expect(second!.at < giveBack!.at).toBe(true);
    const merged = {
      ...givenBackDecisionNote,
      events: [givenBackDecisionNote.events[0]!, first!, second!, giveBack!],
    };

    expect(isGiveBack(merged, giveBack!)).toBe(true);
    expect(decisionEvents(merged).get(first!.id)).toBe('given-back');
    expect(decisionEvents(merged).get(second!.id)).not.toBe('given-back');
  });

  it('takes BUSY and a refused return from the projection, never guessing', () => {
    const working = {
      position: { kind: 'active', step },
      agentAttempt: { step: 'implement', sessionId: 's-1', turn: { state: 'working' } },
    } as unknown as WorkflowActionProjection;
    const ended = {
      position: { kind: 'active', step },
      agentAttempt: { step: 'implement', sessionId: 's-1', turn: { state: 'ended' } },
    } as unknown as WorkflowActionProjection;
    const held = {
      position: { kind: 'ready' },
      checkoutHold: { sessionId: 's-2', subject: { specId: 'sso', taskId: 'T-02', title: 'API' } },
    } as unknown as WorkflowActionProjection;
    const confirming = {
      position: { kind: 'awaiting-confirmation', step },
    } as unknown as WorkflowActionProjection;

    expect(checkoutBusyOf(working)).toEqual({ sessionId: 's-1', work: 'Implement' });
    expect(checkoutBusyOf(ended)).toBeUndefined();
    expect(checkoutBusyOf(held)).toEqual({ sessionId: 's-2', work: 'API' });
    // A Session's own Turn: its claim never says which Specification it works on, so no work.
    const turn = {
      position: { kind: 'ready' },
      checkoutHold: {
        sessionId: 's-3',
        subject: { specId: 'sso', title: 'Single sign-on' },
        sessionTurn: true,
      },
    } as unknown as WorkflowActionProjection;
    expect(checkoutBusyOf(turn)).toEqual({ sessionId: 's-3' });
    const redactedHold = {
      position: { kind: 'ready' },
      checkoutHold: { kind: 'agent-working', redacted: true },
    } as unknown as WorkflowActionProjection;
    expect(checkoutBusyOf(redactedHold)).toEqual({});
    expect(returnBlockOf(ended)).toEqual({ kind: 'agent-attempt', step: 'Implement' });
    expect(returnBlockOf(confirming)).toEqual({
      kind: 'confirmation',
      step: 'Implement',
      answered: false,
    });
    // The owner answered it already (ADR 0049): nothing to confirm or reject first.
    expect(
      returnBlockOf({
        ...confirming,
        position: { ...confirming.position, answer: { state: 'saved' } },
      } as WorkflowActionProjection),
    ).toEqual({ kind: 'confirmation', step: 'Implement', answered: true });
    expect(returnBlockOf(held)).toEqual({ kind: 'agent-working' });
  });
});
