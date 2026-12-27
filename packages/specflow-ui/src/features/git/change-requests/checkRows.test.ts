import { describe, expect, it } from 'vitest';
import { check, summary } from './changeRequests.stories-support';
import { checkRows, resultParts, secondsOf } from './checkRows';

const names = (rows: readonly { readonly check: { readonly name: string } }[]) =>
  rows.map((row) => row.check.name);

describe('the rows of the checks', () => {
  it('shows what broke, runs, comes and waits, in that order, and folds the rest', () => {
    const { shown, folded, counts } = checkRows([
      check('passed', 'passed'),
      check('waits', 'waiting'),
      check('comes', 'expected'),
      check('runs shortly', 'running', { ran: 10 }),
      check('optional failed', 'failed', { required: false }),
      check('failed', 'failed'),
      check('failed with a message', 'failed', { notes: [{ message: 'No' }] }),
      check('runs', 'running', { ran: 60 }),
      check('optional waits', 'waiting', { required: false }),
      check('left out', 'skipped'),
    ]);

    expect(names(shown)).toEqual([
      'failed with a message',
      'failed',
      'optional failed',
      'runs',
      'runs shortly',
      'comes',
      'waits',
    ]);
    expect(names(folded)).toEqual(['passed', 'left out', 'optional waits']);
    expect(counts).toEqual({ passed: 1, skipped: 1, waiting: 1 });
  });

  it('keeps a check that waits in sight where no check is required', () => {
    const { shown } = checkRows([
      check('review', 'waiting', { required: false }),
      check('build', 'passed', { required: false }),
    ]);

    expect(names(shown)).toEqual(['review']);
  });

  it('names the group only where two checks have one name', () => {
    const { shown } = checkRows([
      check('build', 'failed', { group: 'CI (push)' }),
      check('build', 'failed', { group: 'CI (pull_request)' }),
      check('lint', 'failed', { group: 'CI (push)' }),
    ]);

    expect(shown.map(({ group }) => group)).toEqual(['CI (push)', 'CI (pull_request)', undefined]);
  });
});

describe('the bar of the result', () => {
  it('counts only required checks where there are any', () => {
    expect(
      resultParts(summary('failed', 1, 4), [
        check('a', 'passed'),
        check('b', 'failed'),
        check('c', 'running'),
        check('d', 'expected'),
        check('e', 'failed', { required: false }),
      ]),
    ).toEqual([
      { tone: 'success', count: 1 },
      { tone: 'info', count: 1 },
      { tone: 'danger', count: 1 },
      { tone: 'track', count: 1 },
    ]);
  });

  it('says nothing of the ones that are not done until the checks are read', () => {
    expect(resultParts(summary('failed', 3, 7), undefined)).toBeUndefined();
    expect(resultParts(summary('passed', 7, 7), undefined)).toContainEqual({
      tone: 'success',
      count: 7,
    });
  });
});

it('counts the time of a check that runs up to when it was read', () => {
  const running = check('a', 'running', { startedAt: '2026-12-27T10:00:00.000Z' });

  expect(secondsOf(running, '2026-12-27T10:02:00.000Z')).toBe(120);
  expect(secondsOf(running, undefined)).toBeUndefined();
  expect(secondsOf({ ...running, endedAt: '2026-12-27T10:00:05.000Z' }, undefined)).toBe(5);
});
