import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../../i18n';
import { confirmAppliesText, type Confirmation } from './ConfirmationParts';

const confirmation = (
  drafts: number,
  decisions: number,
  target: Confirmation['proposal']['transition']['target'] = { kind: 'step', step: 'review' },
) =>
  ({
    proposal: { transition: { target, targetTitle: 'Review' } },
    confirms: {
      approvesDrafts: Array.from({ length: drafts }, (_, index) => `t-${String(index)}`),
      taskDecisions: Array.from({ length: decisions }, (_, index) => ({
        taskId: `d-${String(index)}`,
        status: 'cancelled',
      })),
    },
  }) as unknown as Confirmation;

describe('what Confirm applies, as one sentence', () => {
  describe('in Polish', () => {
    const said = (value: Confirmation) =>
      confirmAppliesText(createSpecFlowI18n('pl').t, 'pl', value);

    it.each([
      [0, 0, 'Po potwierdzeniu przejdziesz do kroku Review.'],
      [1, 0, 'Zatwierdzisz 1 zadanie i przejdziesz do kroku Review.'],
      [2, 0, 'Zatwierdzisz 2 zadania i przejdziesz do kroku Review.'],
      [5, 0, 'Zatwierdzisz 5 zadań i przejdziesz do kroku Review.'],
      [22, 0, 'Zatwierdzisz 22 zadania i przejdziesz do kroku Review.'],
      [0, 1, 'Zapiszesz decyzję agenta o 1 zadaniu i przejdziesz do kroku Review.'],
      [
        2,
        3,
        'Zatwierdzisz 2 zadania, zapiszesz decyzje agenta o 3 zadaniach i przejdziesz do kroku Review.',
      ],
    ])('%i drafts and %i decisions', (drafts, decisions, text) => {
      expect(said(confirmation(drafts, decisions))).toBe(text);
    });

    it('the end of the workflow', () => {
      expect(said(confirmation(0, 0, { kind: 'terminal', outcome: 'completed' }))).toBe(
        'Po potwierdzeniu zakończysz przepływ pracy.',
      );
      expect(said(confirmation(1, 0, { kind: 'terminal', outcome: 'abandoned' }))).toBe(
        'Zatwierdzisz 1 zadanie i zakończysz przepływ pracy jako porzucony.',
      );
    });
  });

  it('in English', () => {
    const said = (value: Confirmation) =>
      confirmAppliesText(createSpecFlowI18n('en').t, 'en', value);

    expect(said(confirmation(0, 0))).toBe('After confirming, you will move on to Review.');
    expect(said(confirmation(1, 0))).toBe('You will approve 1 task and move on to Review.');
    expect(said(confirmation(2, 0, { kind: 'terminal', outcome: 'completed' }))).toBe(
      'You will approve 2 tasks and complete the workflow.',
    );
  });
});
