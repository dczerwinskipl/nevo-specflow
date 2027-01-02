import {
  CLOSING_STANDING_REASONS,
  CLOSING_STANDINGS,
  CLOSING_STEPS,
  type SpecificationClosing,
} from '@nevo/specflow-contracts/specs';
import { describe, expect, it } from 'vitest';
import { createSpecFlowI18n } from '../../../i18n';
import { translateMessage } from '../../../i18n/message';
import {
  closingAction,
  closingSteps,
  hasClosingFailed,
  isClosingStopped,
  mainNotLevelHelp,
} from './closing';

const pl = createSpecFlowI18n('pl');
const NOW = Date.parse('2026-12-30T10:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const closing = (overrides: Partial<SpecificationClosing> = {}): SpecificationClosing => ({
  operationId: '6f2cf0b5-7a53-4a59-9d0c-3f1f1b8d9a10',
  step: 'waiting',
  startedAt: ago(30),
  changeRequest: { number: 81, url: 'https://github.com/demo/rezerwacje/pull/81' },
  ...overrides,
});

function said(one: SpecificationClosing) {
  const { line, action } = closingAction(one, {
    host: 'GitHub',
    target: 'main',
    now: NOW,
    locale: 'pl',
  });

  return [
    translateMessage(pl.t, line!.text, 'pl').replaceAll('\u00a0', ' '),
    action?.do ?? '–',
    line!.to !== undefined,
  ] as const;
}

const helps = (reason: 'own-commits' | 'dirty', count: number, { t } = pl) =>
  translateMessage(t, mainNotLevelHelp({ reason, count }, 'main')!, 'pl');

it('says what to do with what the local main has, for as much as there is', () => {
  const en = createSpecFlowI18n('en');

  expect([1, 2, 5].map((count) => helps('own-commits', count))).toEqual([
    'Przenieś go na inny branch.',
    'Przenieś je na inny branch.',
    'Przenieś je na inny branch.',
  ]);
  expect(helps('dirty', 1)).toBe('Zrób commit na innym branchu albo stash.');
  expect([1, 2].map((count) => helps('dirty', count, en))).toEqual([
    'Commit it on another branch or stash it.',
    'Commit them on another branch or stash them.',
  ]);
});

const statuses = (one: SpecificationClosing) => closingSteps(one, NOW).map(({ status }) => status);

describe('what a closing waits for', () => {
  it.each(CLOSING_STANDINGS)(
    'has a line, and an action unless it goes on by itself: %s',
    (kind) => {
      const [line, action, leads] = said(closing({ standing: { kind, at: ago(20) } }));

      expect(leads).toBe(line.includes('#81') && action !== 'open-request');
      expect(line).not.toMatch(/git\.next|\{\{/);
      expect(action === '–').toBe(kind === 'ci-running' || kind === 'host-silent');
    },
  );

  it('waits for the first check until the time the Engine names, and then for CI as before', () => {
    const until = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();
    const line = (firstCheckUntil?: string) =>
      said(
        closing({
          standing: { kind: 'ci-running', at: ago(1) },
          ...(firstCheckUntil !== undefined ? { firstCheckUntil } : {}),
        }),
      )[0];
    const time = new Intl.DateTimeFormat('pl', { timeStyle: 'short' }).format(NOW);
    const waits = `PR #81 z archiwum: czekam do ${time}, czy ruszy CI`;

    expect(line(until(10))).toBe(waits);
    // The look that goes on without a check is under way.
    expect(line(until(0))).toBe(waits);
    // The host still works out the merge.
    expect(line(until(-90))).toBe('PR #81 z archiwum czeka na CI');
    expect(line()).toBe('PR #81 z archiwum czeka na CI');
  });

  it.each(CLOSING_STANDING_REASONS)('has a text for the reason %s', (reason) => {
    for (const kind of ['request-refused', 'merge-refused', 'main-not-level'] as const) {
      const [line, action, leads] = said(closing({ standing: { kind, reason, at: ago(1) } }));
      expect(line).not.toMatch(/git\.next|\{\{/);
      expect(leads).toBe(line.includes('#81') && action !== 'open-request');
    }
  });

  it.each(CLOSING_STEPS)('leads to the pull request only where it is named: %s', (step) => {
    const [line, , leads] = said(closing({ step }));

    expect(line).not.toMatch(/git\.next|\{\{/);
    expect(leads).toBe(line.includes('#81'));
  });

  it.each<[string, Partial<SpecificationClosing>, string[]]>([
    [
      'a merge that has not arrived yet',
      { standing: { kind: 'merge-not-in-main', at: ago(1) } },
      ['PR #81 z archiwum jest zmergowany, trwa fetch', '–'],
    ],
    [
      'one that did not arrive for long',
      { standing: { kind: 'merge-not-in-main', at: ago(11) } },
      ['PR #81 z archiwum jest zmergowany, ale nie ma go w main', 'open-request'],
    ],
    [
      'an error in the background',
      { failedAt: ago(1) },
      ['Zamykanie przerwał błąd. Opis jest w logu SpecFlow.', 'resume-closing'],
    ],
    [
      'a cancel, with what it waited for before',
      { cancelling: true, standing: { kind: 'files-changed', at: ago(1) } },
      ['Trwa anulowanie zamykania', '–'],
    ],
    [
      'a cancel that cannot reach the host',
      { cancelling: true, standing: { kind: 'signed-out', at: ago(1) } },
      ['Zaloguj się do hosta Gita', 'resume-closing'],
    ],
    [
      'a cancel in which Git failed',
      { cancelling: true, standing: { kind: 'git-failed', at: ago(1) } },
      ['Git zgłosił błąd', 'resume-closing'],
    ],
    [
      'commits that only the local main has',
      { standing: { kind: 'main-not-level', reason: 'own-commits', count: 2, at: ago(1) } },
      ['W lokalnym main są 2 niewypchnięte commity', 'open-project'],
    ],
    [
      'files of the local main',
      { standing: { kind: 'main-not-level', reason: 'dirty', count: 2, at: ago(1) } },
      ['Główny folder ma 2 niezacommitowane pliki', 'resume-closing'],
    ],
  ])('%s', (_, overrides, expected) => {
    expect(said(closing(overrides)).slice(0, 2)).toEqual(expected);
  });

  it('marks the step at which it went wrong', () => {
    expect(statuses(closing())).toEqual(['done', 'running', 'pending', 'pending', 'pending']);
    expect(statuses(closing({ standing: { kind: 'ci-failed', at: ago(1) } }))[1]).toBe('failed');
  });

  it('keeps the step as it goes on where only the part of a person is missing', () => {
    const waits = CLOSING_STANDINGS.filter((kind) => {
      const one = closing({ standing: { kind, at: ago(20) } });

      return isClosingStopped(one, NOW) && !hasClosingFailed(one, NOW);
    });

    expect(waits).toEqual([
      'ci-silent',
      'ci-unknown',
      'review',
      'host-rules',
      'merge-by-hand',
      'signed-out',
      'no-access',
      'not-allowed',
      'main-not-level',
    ]);
    expect(statuses(closing({ standing: { kind: 'review', at: ago(1) } }))[1]).toBe('running');
  });

  it('waits for a person where Git has to sign in, and fails for any other reason of a fetch', () => {
    const of = (reason?: 'auth' | 'no-remote') => {
      const one = closing({
        standing: { kind: 'not-fetched', at: ago(1), ...(reason ? { reason } : {}) },
      });

      return closingAction(one, { host: 'GitHub', target: 'main', now: NOW, locale: 'pl' }).tone;
    };

    expect([of('auth'), of('no-remote'), of()]).toEqual(['waits', 'failed', 'failed']);
    expect(closingAction(closing(), { host: '', target: '', now: NOW, locale: 'pl' }).tone).toBe(
      'going-on',
    );
  });

  it.each([
    ['files-in-use', 'Worktree jest używany przez inny program'],
    ['files-need-decision', 'Pozostało usunięcie worktree'],
    ['interrupted', 'Pozostało usunięcie worktree'],
    ['worktree-changed', 'Worktree został na dysku'],
  ] as const)(
    'stops at a worktree that is still on disk, without a failure: %s',
    (cleanup, line) => {
      const removing = closing({ step: 'worktree', closedAt: ago(1) });
      expect([said(removing)[0], isClosingStopped(removing, NOW)]).toEqual([
        'Usuwanie worktree',
        false,
      ]);

      const left = { ...removing, cleanup };
      expect(said(left)).toEqual([line, '–', false]);
      expect([isClosingStopped(left, NOW), hasClosingFailed(left, NOW)]).toEqual([true, false]);
      expect(statuses(left).at(-1)).toBe('running');
    },
  );

  it.each<[string, Partial<SpecificationClosing>]>([
    ['an error in the background', { failedAt: ago(1) }],
    ['a host that is silent', { standing: { kind: 'review', at: ago(9), failedLooks: 3 } }],
  ])('has failed, whatever it waited for before: %s', (_, overrides) => {
    expect(hasClosingFailed(closing(overrides), NOW)).toBe(true);
  });
});
