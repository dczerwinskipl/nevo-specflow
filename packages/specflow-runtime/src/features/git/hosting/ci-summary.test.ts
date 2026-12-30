import { describe, expect, it } from 'vitest';

import { secondsRun, summarizeChecks } from './ci-summary';
import type { HostedCheck } from './port';

const NOW = Date.parse('2026-12-26T12:10:00Z');
const at = (time: string) => `2026-12-26T${time}Z`;

const check = (state: HostedCheck['state'], required = false): HostedCheck => ({
  id: state,
  name: state,
  required,
  state,
});

const resultOf = (...checks: readonly HostedCheck[]) => {
  const { result, passed, total } = summarizeChecks(checks, NOW);

  return [result, passed, total];
};

describe('the result of CI', () => {
  it('counts the required checks and nothing else when there are any', () => {
    const optional = [check('waiting'), check('failed'), check('running')];

    expect(resultOf(check('passed', true), check('skipped', true), ...optional)).toEqual([
      'passed',
      2,
      2,
    ]);
    expect(resultOf(check('passed', true), check('failed', true), check('passed'))).toEqual([
      'failed',
      1,
      2,
    ]);
    expect(resultOf(check('cancelled', true))).toEqual(['failed', 0, 1]);
  });

  it('counts every check in a repository that requires none', () => {
    expect(resultOf(check('passed'), check('skipped'))).toEqual(['passed', 2, 2]);
    // It can be a build of another service that still runs.
    expect(resultOf(check('passed'), check('waiting'))).toEqual(['waiting', 1, 2]);
    expect(resultOf(check('waiting'), check('running'))).toEqual(['running', 0, 2]);
    expect(resultOf(check('passed'), check('failed'))).toEqual(['failed', 1, 2]);
    expect(resultOf(check('waiting'))).toEqual(['waiting', 0, 1]);
    const goesOn = { ...check('passed'), moreMayCome: true };
    expect(resultOf(goesOn)).toEqual(['running', 1, 1]);
    expect(resultOf(goesOn, check('failed'))).toEqual(['failed', 1, 2]);
  });

  it('is running while a required check runs or can still come', () => {
    expect(resultOf(check('passed', true), check('queued', true))).toEqual(['running', 1, 2]);
    expect(resultOf(check('expected', true), check('running'))).toEqual(['running', 0, 1]);
  });

  it('never says passed or running for a required check that did not come', () => {
    expect(resultOf(check('expected', true), check('passed', true))).toEqual(['waiting', 1, 2]);
    expect(resultOf(check('waiting', true), check('passed', true))).toEqual(['waiting', 1, 2]);
  });

  it('has not started without a report', () => {
    expect(resultOf()).toEqual(['not-started', 0, 0]);
    expect(resultOf(check('expected', true))).toEqual(['not-started', 0, 1]);
  });
});

describe('how long CI ran', () => {
  const ran = (from: string, to?: string): HostedCheck => ({
    ...check(to === undefined ? 'running' : 'passed'),
    startedAt: at(from),
    ...(to === undefined ? {} : { endedAt: at(to) }),
  });

  it('counts parallel checks once and not the time between two runs', () => {
    const checks = [
      ran('09:00:00', '09:05:00'),
      ran('09:01:00', '09:04:00'),
      ran('09:03:00', '09:08:00'),
      ran('11:00:00', '11:00:10'),
    ];

    expect(secondsRun(checks, NOW)).toBe(8 * 60 + 10);
  });

  it('counts a running check until now, and nothing for one without times', () => {
    expect(secondsRun([ran('12:09:00'), check('queued')], NOW)).toBe(60);
    expect(secondsRun([check('queued'), ran('12:05:00', '12:04:00')], NOW)).toBeUndefined();
  });
});
