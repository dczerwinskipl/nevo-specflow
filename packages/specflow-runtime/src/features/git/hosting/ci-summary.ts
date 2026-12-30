import type { CiSummary } from '@nevo/specflow-contracts/specs';

import type { HostedCheck } from './port';

const isDone = ({ state }: HostedCheck) => state === 'passed' || state === 'skipped';
const isBroken = ({ state }: HostedCheck) => state === 'failed' || state === 'cancelled';
const isActive = ({ state }: HostedCheck) => state === 'queued' || state === 'running';

/**
 * What the checks say together. The host's own summary is not used: beside required checks it stays
 * pending for an optional status that never ends, and it does not know a required one that has not
 * reported. `none`: the
 * repository surely has no checks.
 */
export function summarizeChecks(
  checks: readonly HostedCheck[],
  now: number,
  none = false,
): CiSummary {
  const required = checks.some((check) => check.required);
  const counting = required ? checks.filter((check) => check.required) : checks;
  const seconds = secondsRun(checks, now);

  return {
    result: none && checks.length === 0 ? 'none' : resultOf(checks, counting, required),
    required,
    passed: counting.filter(isDone).length,
    total: counting.length,
    ...(seconds !== undefined ? { seconds } : {}),
  };
}

function resultOf(
  checks: readonly HostedCheck[],
  counting: readonly HostedCheck[],
  required: boolean,
): CiSummary['result'] {
  if (checks.every(({ state }) => state === 'expected')) {
    return 'not-started';
  }

  if (counting.some(isBroken)) {
    return 'failed';
  }

  const open = counting.filter((check) => !isDone(check));
  if (open.length === 0) {
    // Without required checks nothing else says that one is still missing.
    return !required && counting.some(({ moreMayCome }) => moreMayCome) ? 'running' : 'passed';
  }

  // A required check that has not reported comes after the ones that run now. When nothing runs, it
  // may never come (a workflow left out by a path filter): that is not "running" without an end.
  const mayStart = open.some(({ state }) => state === 'expected') && checks.some(isActive);

  return open.some(isActive) || mayStart ? 'running' : 'waiting';
}

/** The time in which at least one of `checks` ran; `undefined` when none says when it did. */
export function secondsRun(checks: readonly HostedCheck[], now: number): number | undefined {
  const spans = checks
    .filter(
      ({ startedAt, endedAt, state }) =>
        startedAt !== undefined && (endedAt !== undefined || state === 'running'),
    )
    .map(({ startedAt, endedAt }) => ({
      from: Date.parse(startedAt!),
      to: endedAt ? Date.parse(endedAt) : now,
    }))
    .filter(({ from, to }) => to >= from)
    .sort((a, b) => a.from - b.from);
  if (spans.length === 0) {
    return undefined;
  }

  let covered = 0;
  let until = 0;
  for (const { from, to } of spans) {
    covered += Math.max(0, to - Math.max(from, until));
    until = Math.max(until, to);
  }

  return Math.round(covered / 1000);
}
