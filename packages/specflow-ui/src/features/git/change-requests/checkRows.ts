import type { ProgressDistributionPart } from '@nevo/ui';
import type { ChangeRequestCheck, CiSummary } from '@nevo/specflow-contracts/specs';

type CheckState = ChangeRequestCheck['state'];

const isBroken = (state: CheckState) => state === 'failed' || state === 'cancelled';
const isToCome = (state: CheckState) => state === 'expected' || state === 'queued';

/** The order of what is always shown: what broke, what runs, what comes, what waits. */
function rank({ state, required }: ChangeRequestCheck): number {
  return isBroken(state) ? (required ? 0 : 1) : state === 'running' ? 2 : isToCome(state) ? 3 : 4;
}

export interface CheckRow {
  readonly check: ChangeRequestCheck;
  /** The workflow, only where another check has the same name. */
  readonly group?: string;
}

export interface CheckRows {
  /** Everything a reader may have to act on or wait for. */
  readonly shown: readonly CheckRow[];
  /** Passed, then skipped, then the optional ones that wait: only counted until opened. */
  readonly folded: readonly CheckRow[];
  readonly counts: Readonly<Record<'passed' | 'skipped' | 'waiting', number>>;
}

const FOLDED = ['passed', 'skipped', 'waiting'] as const;

/** Splits the checks of a pull request into the rows that are always there and the folded ones. */
export function checkRows(checks: readonly ChangeRequestCheck[]): CheckRows {
  const names = new Map<string, number>();
  for (const { name } of checks) {
    names.set(name, (names.get(name) ?? 0) + 1);
  }

  const row = (check: ChangeRequestCheck): CheckRow =>
    check.group !== undefined && names.get(check.name)! > 1
      ? { check, group: check.group }
      : { check };
  // In a repository that requires none, a check that waits may be the one to act on.
  const requires = checks.some(({ required }) => required);
  const folds = ({ state, required }: ChangeRequestCheck) =>
    state === 'passed' || state === 'skipped' || (state === 'waiting' && requires && !required);
  const folded = checks.filter(folds);
  // A check that says what broke comes before one that only repeats that something did.
  const byNotes = (a: ChangeRequestCheck, b: ChangeRequestCheck) =>
    Number(Boolean(b.notes?.length)) - Number(Boolean(a.notes?.length));
  const byStart = (a: ChangeRequestCheck, b: ChangeRequestCheck) =>
    a.state === 'running' && b.state === 'running'
      ? (a.startedAt ?? '').localeCompare(b.startedAt ?? '')
      : 0;

  return {
    shown: checks
      .filter((check) => !folds(check))
      .sort((a, b) => rank(a) - rank(b) || byNotes(a, b) || byStart(a, b))
      .map(row),
    folded: FOLDED.flatMap((state) => folded.filter((check) => check.state === state).map(row)),
    counts: {
      passed: folded.filter(({ state }) => state === 'passed').length,
      skipped: folded.filter(({ state }) => state === 'skipped').length,
      waiting: folded.filter(({ state }) => state === 'waiting').length,
    },
  };
}

/**
 * The checks the result counts, one segment each. `undefined` without the checks when some are not
 * done: whether these failed or still have to run is not known then.
 */
export function resultParts(
  { required, passed, total }: CiSummary,
  checks: readonly ChangeRequestCheck[] | undefined,
): readonly ProgressDistributionPart[] | undefined {
  if (!checks && passed < total) {
    return undefined;
  }

  const counted = (checks ?? []).filter((check) =>
    required ? check.required : check.state !== 'waiting',
  );
  const count = (of: (state: CheckState) => boolean) =>
    counted.filter(({ state }) => of(state)).length;
  const failed = count(isBroken);
  const running = count((state) => state === 'running');

  return [
    { tone: 'success', count: passed },
    { tone: 'info', count: running },
    { tone: 'danger', count: failed },
    { tone: 'track', count: Math.max(0, total - passed - running - failed) },
  ];
}

/** How long a check took, or has run as of `readAt`, in seconds. */
export function secondsOf(
  { startedAt, endedAt }: ChangeRequestCheck,
  readAt: string | undefined,
): number | undefined {
  const until = endedAt ?? readAt;
  if (startedAt === undefined || until === undefined) {
    return undefined;
  }

  const seconds = (Date.parse(until) - Date.parse(startedAt)) / 1000;

  return Number.isNaN(seconds) ? undefined : Math.max(0, seconds);
}
