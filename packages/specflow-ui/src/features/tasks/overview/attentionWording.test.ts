import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '../../specs/read-model';
import { createSpecFlowI18n } from '../../../i18n';
import { translateMessage } from '../../../i18n/message';
import { attentionHeadline, attentionReason } from './attentionWording';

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

  it('counts the notes that hold the completion in the title, in both languages', () => {
    const say = (locale: 'en' | 'pl', count: number) => {
      const notes = Array.from({ length: count }, (_, index) => ({
        noteId: `n${String(index)}`,
        title: 'Name the provider',
      }));
      const { t } = createSpecFlowI18n(locale);
      const held = { ...item('specification'), code: 'notes-open', notes } as AttentionItem;

      return [attentionHeadline(held, undefined), attentionReason(held, undefined)!].map((text) =>
        translateMessage(t, text, locale),
      );
    };

    expect(say('en', 1)).toEqual(['1 unaccounted note', 'It blocks completing the specification']);
    expect(say('en', 2)).toEqual([
      '2 unaccounted notes',
      'They block completing the specification',
    ]);
    expect(say('pl', 1)).toEqual(['1 nierozliczona notatka', 'Blokuje zakończenie specyfikacji']);
    expect(say('pl', 5)).toEqual(['5 nierozliczonych notatek', 'Blokują zakończenie specyfikacji']);
  });

  it('says how many notes cannot be read, in both languages', () => {
    const say = (locale: 'en' | 'pl', count: number) => {
      const noteFiles = Array.from({ length: count }, (_, index) => ({
        noteId: `n${String(index)}`,
        path: `specs/sso/.execution/notes/n${String(index)}.yaml`,
        reason: 'It is not YAML.',
      }));
      const broken = {
        ...item('specification'),
        code: 'notes-unreadable',
        noteFiles,
      } as AttentionItem;

      return [attentionHeadline(broken, undefined), attentionReason(broken, undefined)!].map(
        (text) => translateMessage(createSpecFlowI18n(locale).t, text, locale),
      );
    };

    expect(say('en', 1)).toEqual([
      '1 note cannot be read',
      'It blocks completing the specification',
    ]);
    expect(say('en', 3)[0]).toBe('3 notes cannot be read');
    expect(say('pl', 1)).toEqual([
      'Nie można odczytać 1 notatki',
      'Blokuje zakończenie specyfikacji',
    ]);
    expect(say('pl', 3)[0]).toBe('Nie można odczytać 3 notatek');
  });
});
