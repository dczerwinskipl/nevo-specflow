import { describe, expect, it } from 'vitest';

import { ATTENTION_ITEM_REASONS } from '../../workflow/projection';
import { attentionPlacementOf, type AttentionPlacement } from './attention-placement';

/** One case per workspace attention kind (implementation spec §5.4a). */
const cases: readonly (readonly [code: string, placement: AttentionPlacement])[] = [
  ['awaiting-confirmation', 'needs-you'],
  ['attempt-interrupted', 'needs-you'],
  ['attempt-outcome-unknown', 'needs-you'],
  ['session-input', 'needs-you'],
  ['on-hold-blocking', 'needs-you'],
  ['task-escalated', 'needs-you'],
  ['tasks-stuck', 'needs-you'],
  ['task-broken', 'needs-you'],
  ['definition-changed', 'needs-you'],
  ['context-unresolved', 'needs-you'],
  ['dependency-unsatisfiable', 'needs-you'],
  ['entry-gate-unsatisfied', 'needs-you'],
  ['type-not-allowed', 'needs-you'],
  ['definition-missing', 'needs-you'],
  ['wait-ready-to-settle', 'needs-you'],
  ['wait-transition-missing', 'needs-you'],
  ['decision-required', 'needs-you'],
  ['decision-unexecuted', 'needs-you'],
  ['notes-open', 'needs-you'],
  ['notes-unreadable', 'needs-you'],
  ['findings-repeat', 'needs-you'],
  ['owner-action', 'next-row'],
  ['human-step', 'next-row'],
  ['provider-not-chosen', 'launch-dialog'],
  ['model-missing', 'launch-dialog'],
  ['session-unavailable', 'launch-dialog'],
  ['archetype-missing', 'launch-dialog'],
];

describe('attentionPlacementOf', () => {
  it('decides every workflow reason and the Runtime-added codes explicitly', () => {
    const decided = new Set(cases.map(([code]) => code));
    const codes = [
      ...ATTENTION_ITEM_REASONS,
      'session-input',
      'attempt-interrupted',
      'attempt-outcome-unknown',
    ];
    expect(codes.filter((code) => !decided.has(code))).toEqual([]);
  });

  it.each(cases)('places %s as %s', (code, placement) => {
    expect(attentionPlacementOf({ code })).toBe(placement);
  });

  it('never hides an item it does not know: no code, or a new one, needs a person', () => {
    expect(attentionPlacementOf({})).toBe('needs-you');
    expect(attentionPlacementOf({ code: 'something-new' })).toBe('needs-you');
  });
});
