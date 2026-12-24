import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '../../specs/read-model';
import { createSpecFlowI18n } from '../../../i18n';
import { translateMessage } from '../../../i18n/message';
import { attentionReason } from './attentionWording';

const item = (kind: AttentionItem['kind']): AttentionItem => ({
  id: `${kind}-attention`,
  kind,
  title: 'Limit probe 2',
  reason: 'SpecFlow cannot tell whether the agent is still working.',
  actionLabel: '',
  code: 'attempt-outcome-unknown',
  stepTitle: 'Gather requirements',
});

describe('attentionReason', () => {
  it("sends the owner to check an unknown outcome where the attempt is: its Task, or the Specification's Session", () => {
    for (const locale of ['en', 'pl'] as const) {
      const { t } = createSpecFlowI18n(locale);
      const say = (kind: AttentionItem['kind']) => {
        return translateMessage(t, attentionReason(item(kind), undefined)!, locale);
      };

      expect(say('task')).toMatch(locale === 'en' ? /on the task\.$/ : /w zadaniu\.$/);
      expect(say('specification')).toMatch(
        locale === 'en' ? /in its session\.$/ : /w jego sesji\.$/,
      );
    }
  });

  it('never says a wait can end while notes postponed for later hold it', () => {
    const { t } = createSpecFlowI18n('en');
    const say = (notes: AttentionItem['notes']) =>
      translateMessage(
        t,
        attentionReason(
          { ...item('specification'), code: 'wait-ready-to-settle', ...(notes ? { notes } : {}) },
          undefined,
        )!,
        'en',
      );
    const note = { noteId: 'n1', title: 'Name the provider' };

    expect(say(undefined)).toBe('All tasks are closed. You can end the wait.');
    expect(say([note])).toContain('once “Name the provider”, postponed for later, is handled');
    expect(say([note, { ...note, noteId: 'n2' }])).toContain('once the 2 notes postponed');
  });
});
