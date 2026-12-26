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

      expect(say('task')).toMatch(locale === 'en' ? /^Check on the task / : /^Sprawdź w zadaniu/);
      expect(say('specification')).toMatch(
        locale === 'en' ? /^Check in its session / : /^Sprawdź w sesji agenta/,
      );
    }
  });

  it('says that an agent which ended its Turn without a result waits for the owner’s answer', () => {
    const { t } = createSpecFlowI18n('en');
    const say = (facts: Partial<AttentionItem>) =>
      translateMessage(
        t,
        attentionReason({ ...item('task'), code: 'attempt-interrupted', ...facts }, undefined)!,
        'en',
      );

    expect(say({ action: 'answer-session' })).toBe('The agent is waiting for your answer.');
    expect(say({})).toMatch(/^The agent stopped without a result/u);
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

describe('work sent back too often', () => {
  const said = (locale: 'en' | 'pl', rounds: number, findings: number, extra = {}) => {
    const returned = {
      ...item('task'),
      code: 'findings-repeat',
      action: 'review-findings',
      findingSignals: [
        {
          kind: 'returned-repeatedly',
          step: 'review',
          rounds,
          findings: Array.from({ length: findings }, (_, index) => `F${String(index + 1)}`),
        },
        { kind: 'no-progress', step: 'review', rounds: 1, findings: ['F1'] },
      ],
      ...extra,
    } as AttentionItem;

    return translateMessage(
      createSpecFlowI18n(locale).t,
      attentionReason(returned, undefined)!,
      locale,
    );
  };

  it.each([
    [
      3,
      2,
      'This task was sent back 3 times. 2 findings are still unresolved despite reported fixes.',
      'Zadanie zwrócono 3 razy. 2 uwagi pozostają nierozwiązane mimo zgłoszonych poprawek.',
    ],
    [
      1,
      1,
      'This task was sent back 1 time. 1 finding is still unresolved despite reported fixes.',
      'Zadanie zwrócono 1 raz. 1 uwaga pozostaje nierozwiązana mimo zgłoszonych poprawek.',
    ],
    [
      5,
      5,
      'This task was sent back 5 times. 5 findings are still unresolved despite reported fixes.',
      'Zadanie zwrócono 5 razy. 5 uwag pozostaje nierozwiązanych mimo zgłoszonych poprawek.',
    ],
    [3, 0, 'This task was sent back 3 times.', 'Zadanie zwrócono 3 razy.'],
  ])('is said with the facts only: %d returns, %d findings', (rounds, findings, en, pl) => {
    expect(said('en', rounds, findings)).toBe(en);
    expect(said('pl', rounds, findings)).toBe(pl);
  });

  it('says that the reviews recorded nothing, and speaks of the work for the Specification', () => {
    const none = { action: 'view-result' };
    expect(said('en', 3, 0, none)).toBe(
      'This task was sent back 3 times. The reviews recorded no findings.',
    );
    expect(said('pl', 3, 0, { ...none, kind: 'specification' })).toBe(
      'Pracę zwrócono 3 razy. Review nie zapisało żadnych uwag.',
    );
  });
});
