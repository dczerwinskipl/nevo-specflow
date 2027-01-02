import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { isOffered } from '../../change-requests/merge/mergeRequest';

/**
 * What an open pull request waits for. The first four are operations of the branch, `ci` and `host`
 * are things to look at, `ready` ends a draft, and `merge` ends it.
 */
export type OpenRequestStep =
  'commit' | 'pull-and-merge' | 'push' | 'update' | 'ci' | 'host' | 'ready' | 'merge';

/** Everything the next step follows from, as plain values: no reads, no page and no React. */
export interface NextStepFacts {
  /** An agent, a branch update or another Git operation works here: what comes next waits for it. */
  readonly isBusy: boolean;
  /** Uncommitted files; `undefined`: nobody could say. */
  readonly files: number | undefined;
  /** The branch and the one of its name on the remote both have commits the other does not. */
  readonly isDiverged: boolean;
  /** Commits with code that the pull request leaves out; `undefined`: nobody could say. */
  readonly leftOut: number | undefined;
  /** The integration branch, which an update of the branch merges. */
  readonly target: string | undefined;
  /** As the host has it now; absent while it answers about another commit, or does not answer. */
  readonly pull:
    Pick<ChangeRequest, 'state' | 'base' | 'draft' | 'ci' | 'merge' | 'headline'> | undefined;
  /** The caller may merge in SpecFlow. */
  readonly canMerge: boolean;
  /** They may end a draft there. */
  readonly canMarkReady: boolean;
}

/** Results that somebody looks into, or waits for. */
const OPEN_CI: ReadonlySet<NonNullable<ChangeRequest['ci']>['result']> = new Set([
  'running',
  'waiting',
  'not-started',
  'failed',
]);

/** What only the host, or somebody there, can end. */
const ON_HOST: ReadonlySet<ChangeRequest['headline']> = new Set([
  'conflict',
  'behind',
  'changes-requested',
  'review',
  'conversations',
  'blocked',
]);

/** Nobody reviews a draft: what else it misses comes after it is marked as ready. */
const isDraftFirst = ({ draft, merge }: NonNullable<NextStepFacts['pull']>) =>
  draft && (merge?.blockers ?? []).every(({ kind }) => kind === 'draft' || kind === 'review');

function stepAtHost(
  pull: NonNullable<NextStepFacts['pull']>,
  { target, canMerge, canMarkReady }: NextStepFacts,
): OpenRequestStep | undefined {
  const { base, draft, ci, merge, headline } = pull;
  const reasons = new Set<string | undefined>([
    headline,
    ...(merge?.blockers ?? []).map(({ kind }) => kind),
  ]);
  if (base === target && (reasons.has('conflict') || reasons.has('behind'))) {
    return 'update';
  }

  if (ci && OPEN_CI.has(ci.result)) {
    return 'ci';
  }

  if (canMarkReady && isDraftFirst(pull)) {
    return 'ready';
  }

  const isOnHost =
    draft ||
    merge?.state === 'not-permitted' ||
    merge?.state === 'stacked' ||
    (merge?.blockers ?? []).length > 0 ||
    ON_HOST.has(headline);

  return isOnHost ? 'host' : isOffered(pull) && canMerge ? 'merge' : undefined;
}

/**
 * The one next step of a branch with an open pull request, for `nextAction`, which every place asks:
 * first what is here and not in it, then what
 * the host waits for. `undefined`: nothing to do now, or a fact it depends on is not known.
 */
export function nextStepOf(facts: NextStepFacts): OpenRequestStep | undefined {
  const { isBusy, files, isDiverged, leftOut, pull } = facts;
  if (isBusy || files === undefined || leftOut === undefined) {
    return undefined;
  }

  return files > 0
    ? 'commit'
    : isDiverged
      ? 'pull-and-merge'
      : leftOut > 0
        ? 'push'
        : pull && stepAtHost(pull, facts);
}
