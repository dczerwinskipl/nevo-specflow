import type { HostingFailure } from '@nevo/specflow-contracts/specs';
import { describe, expect, it } from 'vitest';
import { changeRequest, github } from './changeRequests.stories-support';
import { duration, endedText, moment } from './changeRequestView';
import { placeOf } from './failureNote';
import { hostFailureNotice } from './hostFailure';

const now = new Date(2026, 11, 27, 14, 0).getTime();
const at = (day: number, hour = 9) => new Date(2026, 11, day, hour, 5).toISOString();

it('says how long, with the minutes of an hour', () => {
  expect(
    [0, 2, 300, 50 * 60, 3600, 89 * 60, 3720].map((seconds) => duration(seconds, 'en')),
  ).toEqual(['1 s', '2 s', '5 min', '50 min', '1 hr', '1 hr 29 min', '1 hr 2 min']);
});

describe('how a pull request ended', () => {
  const ended = (overrides: Parameters<typeof changeRequest>[2], integration = 'main') =>
    endedText(changeRequest(1, 'One', overrides), integration, now, 'en');

  it('names the day, and another branch than the Specification merges into', () => {
    expect(ended({ state: 'merged', endedAt: at(22) }).values).toEqual({ day: 'December 22' });
    expect(ended({ state: 'merged', endedAt: at(26) }).values?.day).toMatchObject({
      key: 'git.changeRequests.day.yesterday',
    });
    expect(ended({ state: 'closed', base: 'other', endedAt: at(27) })).toMatchObject({
      key: 'git.changeRequests.closed',
      values: {
        day: { key: 'git.changeRequests.day.today', values: { time: moment(at(27), now, 'en') } },
      },
    });
    expect(ended({ state: 'closed', endedAt: undefined }).key).toBe(
      'git.changeRequests.closedUndated',
    );
    expect(ended({ state: 'merged', base: 'release/1.4', endedAt: at(27) })).toMatchObject({
      key: 'git.changeRequests.mergedInto',
      values: { branch: 'release/1.4' },
    });
  });
});

describe('where an error is', () => {
  it('leaves out the file a test runner repeats in the title', () => {
    expect(
      placeOf({
        message: '',
        path: 'src/a/List.test.tsx',
        line: 4,
        title: 'src/a/List.test.tsx > shows',
      }),
    ).toBe('List.test.tsx:4 · shows');
    expect(placeOf({ message: '', path: 'src/a.ts', title: 'TS2322' })).toBe('a.ts · TS2322');
    expect(placeOf({ message: '', title: 'one > two' })).toBe('one > two');
    expect(placeOf({ message: '' })).toBe('');
  });
});

describe('why the host did not answer', () => {
  const notice = (failure: HostingFailure, readAt?: string) =>
    hostFailureNotice(failure, github, readAt, now, 'pl');

  it('offers the sign-in command, or the variable, and no refresh', () => {
    expect(notice({ kind: 'no-credentials', signIn: { command: 'gh auth login' } })).toMatchObject({
      text: { key: 'git.changeRequests.host.signIn.program' },
      refresh: false,
      signIn: { code: 'gh auth login' },
    });
    expect(notice({ kind: 'auth', signIn: { variable: 'TOKEN' } }, at(27))).toMatchObject({
      text: { key: 'git.changeRequests.host.signInAgain.token' },
      signIn: { label: 'git.changeRequests.host.variable', code: 'TOKEN' },
    });
  });

  it.each([
    ['timeout', 'unreachable', true],
    ['forbidden', 'noAccess', true],
    ['rate-limited', 'limit', false],
  ] as const)('gives the time of the data that is shown: %s', (kind, key, refresh) => {
    const text = { key: `git.changeRequests.host.${key}` };

    expect(notice({ kind }, at(27))).toMatchObject({
      text,
      dataFrom: { key: 'git.changeRequests.host.dataFrom', values: { time: '09:05' } },
      refresh,
    });
    expect(notice({ kind })).toMatchObject({ text, refresh });
    expect(notice({ kind }).dataFrom).toBeUndefined();
  });

  it('says when the limit ends instead of offering a refresh', () => {
    expect(notice({ kind: 'rate-limited', retryAt: at(27, 15) })).toMatchObject({
      text: { key: 'git.changeRequests.host.limitUntil', values: { time: '15:05' } },
      refresh: false,
    });
  });
});
