import type { ProgressDistributionPart } from '@nevo/ui';
import type { ChangeRequestCheck, CiSummary } from '@nevo/specflow-contracts/specs';

type CheckState = ChangeRequestCheck['state'];

const isBroken = (state: CheckState) => state === 'failed' || state === 'cancelled';
const isToCome = (state: CheckState) => state === 'expected' || state === 'queued';

/** What broke, what runs, what comes, what waits, and then what needs no look. */
function rank({ state }: ChangeRequestCheck): number {
  return isBroken(state)
    ? 0
    : state === 'running'
      ? 1
      : isToCome(state)
        ? 2
        : state === 'waiting'
          ? 3
          : state === 'passed'
            ? 4
            : 5;
}

/** What tells a check from the others and stays when CI runs again; the host's id changes. */
export const checkKey = ({ group, name }: Pick<ChangeRequestCheck, 'group' | 'name'>): string =>
  group === undefined ? name : `${group}/${name}`;

export interface CheckRow {
  readonly check: ChangeRequestCheck;
  readonly key: string;
  /** Another check has the same name: only the workflow tells them apart. */
  readonly isNameShared: boolean;
  /** An optional one that was cancelled alarms nobody. */
  readonly isQuiet: boolean;
}

export interface CheckGroup {
  /** `all`: none is required, so nothing tells them apart. */
  readonly id: 'required' | 'other' | 'all';
  readonly rows: readonly CheckRow[];
  /** How many of them are there before the group is opened. */
  readonly shown: number;
}

const SHOWN = 5;
const SHOWN_BROKEN = 10;
/** Fewer than that are not worth a press. */
const WORTH_FOLDING = 3;

/** How many rows a group starts with: five, or everything that broke up to ten. */
function shownOf(rows: readonly CheckRow[]): number {
  const broken = rows.filter(({ check }) => isBroken(check.state)).length;
  const shown = Math.min(Math.max(SHOWN, broken), SHOWN_BROKEN);

  return rows.length - shown < WORTH_FOLDING ? rows.length : shown;
}

/** The checks of a pull request: the ones a merge needs, then the rest, each from what broke down. */
export function checkGroups(checks: readonly ChangeRequestCheck[]): readonly CheckGroup[] {
  const names = new Map<string, number>();
  for (const { name } of checks) {
    names.set(name, (names.get(name) ?? 0) + 1);
  }

  const requires = checks.some(({ required }) => required);
  // A check that says what broke comes before one that only repeats that something did.
  const byNotes = (a: ChangeRequestCheck, b: ChangeRequestCheck) =>
    Number(Boolean(b.notes?.length)) - Number(Boolean(a.notes?.length));
  const byStart = (a: ChangeRequestCheck, b: ChangeRequestCheck) =>
    a.state === 'running' && b.state === 'running'
      ? (a.startedAt ?? '').localeCompare(b.startedAt ?? '')
      : 0;
  const groupOf = (id: CheckGroup['id'], of: readonly ChangeRequestCheck[]): CheckGroup => {
    const rows = [...of]
      .sort((a, b) => rank(a) - rank(b) || byNotes(a, b) || byStart(a, b))
      .map((check) => ({
        check,
        key: checkKey(check),
        isNameShared: names.get(check.name)! > 1,
        isQuiet: id === 'other' && check.state === 'cancelled',
      }));

    return { id, rows, shown: shownOf(rows) };
  };

  return (
    requires
      ? [
          groupOf(
            'required',
            checks.filter(({ required }) => required),
          ),
          groupOf(
            'other',
            checks.filter(({ required }) => !required),
          ),
        ]
      : [groupOf('all', checks)]
  ).filter(({ rows }) => rows.length > 0);
}

/** The row of a chosen check. One that had not started had no workflow yet, and has one now. */
export function rowOf(
  groups: readonly CheckGroup[],
  chosen: string | undefined,
): CheckRow | undefined {
  const rows = groups.flatMap((group) => group.rows);
  const named = rows.filter(({ check }) => check.name === chosen);

  return rows.find(({ key }) => key === chosen) ?? (named.length === 1 ? named[0] : undefined);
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
