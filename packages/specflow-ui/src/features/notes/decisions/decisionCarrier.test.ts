import { describe, expect, it } from 'vitest';
import type { DecisionCarrier } from '@nevo/specflow-contracts/documents';
import { createSpecFlowI18n } from '../../../i18n';
import {
  awaitingDecisionNote,
  carriedBy,
  decidedDecisionNote,
  ownerDecisionNote,
} from '../page/noteEntries.stories-support';
import { briefReason, carrierNoteText, carrierRowText, startsAskingAgent } from './decisionCarrier';

const { t } = createSpecFlowI18n('en');
const session = (state: 'working' | 'asks'): DecisionCarrier => ({
  kind: 'session',
  state,
  startedBy: 'automation',
  sessionId: 'session-1',
  provider: 'codex',
  startedAt: '2026-12-25T10:00:00.000Z',
});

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
  ] satisfies [DecisionCarrier, string][])('is one line of a row: %o', (carrier, text) => {
    expect(carrierRowText(t, { carrier })).toBe(text);
  });

  it('says when the owner can start an agent while another one works', () => {
    const carrier = { kind: 'owner', reason: 'automation-off' } as const;

    expect(carrierNoteText(t, { carrier })).toBeUndefined();
    expect(carrierNoteText(t, { carrier, held: true })).toContain('when the current one finishes');
    // Automation waits by itself.
    expect(carrierNoteText(t, { carrier: { kind: 'automation' }, held: true })).toBe(
      'An agent carries out the decision before the next task.',
    );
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
