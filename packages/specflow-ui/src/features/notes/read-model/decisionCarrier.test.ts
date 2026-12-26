import { describe, expect, it } from 'vitest';
import type { DecisionCarrier } from '@nevo/specflow-contracts/documents';
import { createSpecFlowI18n } from '../../../i18n';
import {
  awaitingDecisionNote,
  carriedBy,
  decidedDecisionNote,
  ownerDecisionNote,
} from '../page/noteEntries.stories-support';
import {
  briefReason,
  carrierNoteText,
  carrierRowText,
  ownerMoveOf,
  startsAskingAgent,
} from './decisionCarrier';

const { t } = createSpecFlowI18n('en');
const session = (state: 'working' | 'asks'): DecisionCarrier => ({
  kind: 'session',
  state,
  startedBy: 'automation',
  sessionId: 'session-1',
  provider: 'codex',
  startedAt: '2026-12-25T10:00:00.000Z',
});

const confirmation: DecisionCarrier = {
  kind: 'owner',
  reason: 'awaiting-confirmation',
  step: 'design',
  title: 'Design',
};

describe('who carries a decision out', () => {
  it.each([
    [{ kind: 'automation' }, 'Decided · an agent carries it out before the next task'],
    [
      { kind: 'step', step: 'design', title: 'Design' },
      'Decided · an agent carries it out in Design',
    ],
    [session('working'), 'Agent is carrying out your decision'],
    [session('asks'), 'Agent waits for your answer'],
    [{ kind: 'owner', reason: 'automation-off' }, 'Decided · waiting for an agent'],
    [{ kind: 'owner', reason: 'not-carried-out' }, 'Decided · the agent did not carry it out'],
    [{ kind: 'owner', reason: 'no-agent' }, 'Decided · choose an agent'],
    [confirmation, 'Decided · after you confirm the result of Design'],
    [
      { kind: 'owner', reason: 'person-working', step: 'design', title: 'Design' },
      'Decided · after Design is finished',
    ],
    [{ kind: 'owner', reason: 'no-step' }, 'Decided · no agent can carry it out'],
  ] satisfies [DecisionCarrier, string][])('is one line of a row: %o', (carrier, text) => {
    expect(carrierRowText(t, { carrier })).toBe(text);
  });

  it('says when the owner can start an agent while another one works', () => {
    const carrier = { kind: 'owner', reason: 'automation-off' } as const;

    expect(carrierNoteText(t, { carrier })).toBeUndefined();
    expect(carrierNoteText(t, { carrier: { kind: 'owner', reason: 'no-agent' } })).toBe(
      'Choose an agent to carry out the decision.',
    );
    expect(carrierNoteText(t, { carrier, held: true })).toContain('when the current one finishes');
    // Automation waits by itself.
    expect(carrierNoteText(t, { carrier: { kind: 'automation' }, held: true })).toBe(
      'An agent carries out the decision before the next task.',
    );
  });

  it('says what a decision waits for, whoever works in the checkout', () => {
    const text = 'Decided · after you confirm the result of Design';

    expect(carrierNoteText(t, { carrier: confirmation })).toBe(text);
    expect(carrierRowText(t, { carrier: confirmation, held: true })).toBe(text);
  });

  it('leaves the owner only what the Runtime accepts from them now', () => {
    expect(ownerMoveOf({ kind: 'owner', reason: 'not-carried-out' }, false)).toBe('start');
    expect(ownerMoveOf({ kind: 'owner', reason: 'not-carried-out' }, true)).toBe('wait');
    expect(ownerMoveOf(confirmation, false)).toBe('wait');
    expect(ownerMoveOf({ kind: 'owner', reason: 'person-working' }, false)).toBe('wait');
    expect(ownerMoveOf({ kind: 'owner', reason: 'no-step' }, false)).toBe('change');
    // While an agent works, the Runtime may allow deciding again, never another start.
    expect(ownerMoveOf({ kind: 'owner', reason: 'no-step' }, true)).toBe('wait');
    expect(ownerMoveOf({ kind: 'owner', reason: 'no-step' }, true, false)).toBe('change');
    expect(ownerMoveOf({ kind: 'owner', reason: 'automation-off' }, true, false)).toBe('wait');
    expect(ownerMoveOf({ kind: 'automation' }, false)).toBeUndefined();
  });
});

describe('startsAskingAgent', () => {
  it('knows the agent that asked, or that wrote the note', () => {
    expect(startsAskingAgent(decidedDecisionNote)).toBe(true);
    expect(startsAskingAgent(awaitingDecisionNote)).toBe(true);
  });

  it('knows none for the owner’s own request, or once it could not be started', () => {
    expect(startsAskingAgent(ownerDecisionNote)).toBe(false);
    expect(
      startsAskingAgent(carriedBy(decidedDecisionNote, { kind: 'owner', reason: 'no-agent' })),
    ).toBe(false);
  });
});

describe('briefReason', () => {
  it('is the first sentence, without its full stop', () => {
    expect(briefReason('The design has no text. It describes only the code.')).toBe(
      'The design has no text',
    );
    expect(briefReason('Accept the risk?\n\nThe rest.')).toBe('Accept the risk?');
  });

  it('cuts a long one between words', () => {
    const brief = briefReason('word '.repeat(800));

    expect(brief.length).toBeLessThanOrEqual(121);
    expect(brief).toMatch(/word…$/);
  });
});
