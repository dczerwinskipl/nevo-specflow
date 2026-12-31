import { describe, expect, it } from 'vitest';
import { check, summary } from './changeRequests.stories-support';
import { checkGroups, resultParts, rowOf, secondsOf } from './checkRows';

const names = (rows: readonly { readonly check: { readonly name: string } }[]) =>
  rows.map((row) => row.check.name);

const many = (count: number, state: Parameters<typeof check>[1]) =>
  Array.from({ length: count }, (_, index) => check(`${state} ${index}`, state));

describe('the groups of the checks', () => {
  it('has what a merge needs first, and in each what broke, runs, comes and waits', () => {
    const groups = checkGroups([
      check('passed', 'passed'),
      check('waits', 'waiting'),
      check('comes', 'expected'),
      check('runs shortly', 'running', { ran: 10 }),
      check('optional passed', 'passed', { required: false }),
      check('optional cancelled', 'cancelled', { required: false }),
      check('failed', 'failed'),
      check('failed with a message', 'failed', { notes: [{ message: 'No' }] }),
      check('runs', 'running', { ran: 60 }),
      check('left out', 'skipped'),
    ]);

    expect(groups.map(({ id, rows }) => [id, names(rows)])).toEqual([
      [
        'required',
        [
          'failed with a message',
          'failed',
          'runs',
          'runs shortly',
          'comes',
          'waits',
          'passed',
          'left out',
        ],
      ],
      ['other', ['optional cancelled', 'optional passed']],
    ]);
    // Nobody waits for it.
    expect(groups[1]?.rows[0]?.isQuiet).toBe(true);
  });

  it('is one group where nothing is required', () => {
    expect(
      checkGroups([
        check('build', 'passed', { required: false }),
        check('review', 'waiting', { required: false }),
      ]).map(({ id, rows }) => [id, names(rows)]),
    ).toEqual([['all', ['review', 'build']]]);
  });

  it.each([
    ['all of a short group', 7, 0, 7],
    ['five of a long one', 8, 0, 5],
    ['everything that broke', 20, 8, 8],
    ['ten when more broke', 20, 12, 10],
  ])('starts with %s', (_, total, failed, shown) => {
    expect(
      checkGroups([...many(total - failed, 'passed'), ...many(failed, 'failed')])[0]?.shown,
    ).toBe(shown);
  });

  it('knows the chosen check when it starts, and not another one of its name', () => {
    const [push, request] = ['CI (push)', 'CI (pull_request)'];
    const started = checkGroups([check('verify', 'running', { group: 'CI' })]);
    const twins = checkGroups([
      check('verify', 'running', { group: push }),
      check('verify', 'failed', { group: request }),
    ]);

    expect(rowOf(started, 'verify')?.key).toBe('CI/verify');
    expect(rowOf(twins, `${request}/verify`)?.check.state).toBe('failed');
    expect(rowOf(twins, 'verify')).toBeUndefined();
    expect(twins[0]?.rows.every(({ isNameShared }) => isNameShared)).toBe(true);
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
