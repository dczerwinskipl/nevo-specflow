import { describe, expect, it } from 'vitest';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import {
  awaitingDecisionNote,
  decidedDecisionNote,
  implementedNote,
  openNote,
  ownerDecisionNote,
} from '../page/noteEntries.stories-support';
import { orderNotes } from '../page/noteEntries';
import {
  checkoutBusyOf,
  decisionEvents,
  decisionPhaseOf,
  isOwnerCreation,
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

  it('lists open decision requests first: waiting for the owner, then decided, oldest first', () => {
    const ordered = orderNotes([implementedNote, openNote, decidedDecisionNote, ownerDecisionNote]);

    expect(ordered.map((entry) => entry.note.id)).toEqual([
      ownerDecisionNote.note.id,
      decidedDecisionNote.note.id,
      openNote.note.id,
      implementedNote.note.id,
    ]);
  });

  it('marks the decision in force and reads the owner creation as one entry', () => {
    expect([...decisionEvents(decidedDecisionNote).values()]).toEqual(['current']);
    expect(isOwnerCreation(ownerDecisionNote, ownerDecisionNote.events[0]!)).toBe(true);
    expect(isOwnerCreation(awaitingDecisionNote, awaitingDecisionNote.events[0]!)).toBe(false);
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
    expect(returnBlockOf(ended)).toEqual({ kind: 'agent-attempt', step: 'Implement' });
    expect(returnBlockOf(confirming)).toEqual({ kind: 'confirmation', step: 'Implement' });
    expect(returnBlockOf(held)).toBeUndefined();
  });
});
