import type {
  ChangeRequest,
  ChangeRequestHeadline,
  CiSummary,
  MergeBlocker,
  MergeState,
} from '@nevo/specflow-contracts/specs';

import type { HostedCheck } from './port';

/**
 * What a host says about merging an open change request, in the words of no host. A reason is given
 * only when the host's own rules make it one: `behind` where the base requires an up to date branch,
 * `conversations` where it requires them resolved.
 */
export interface MergeFacts extends Pick<
  MergeState,
  'headCommit' | 'methods' | 'defaultMethod' | 'commits' | 'via'
> {
  /** The host's own answer to "can it be merged now?"; `unknown`: it still works it out. */
  readonly verdict: 'allowed' | 'refused' | 'unknown';
  readonly stacked: boolean;
  /** Present while it waits in the merge queue. */
  readonly queued?: { readonly position?: number };
  /** The host merges it by itself when nothing is missing. */
  readonly auto: boolean;
  /** Present when the signed-in account may not merge. */
  readonly notPermitted?: { readonly account?: string };
  readonly conflict: boolean;
  readonly changesRequested: boolean;
  readonly behind?: { readonly commits?: number };
  readonly review?: Extract<MergeBlocker, { kind: 'review' }>['approvals'] | 'without-count';
  /** How many conversations are unresolved. */
  readonly unresolved: number;
}

type Subject = Pick<ChangeRequest, 'state' | 'draft' | 'base' | 'ci'>;

/**
 * The state of a merge. The host decides: whatever it allows can be merged, with a word about CI
 * when that has not passed, and whatever it refuses cannot. `undefined`: it is not open, or required
 * CI is the only thing missing, which the result of CI already says.
 */
export function mergeStateOf(
  { state, draft, base, ci }: Subject,
  facts: MergeFacts,
  checks: readonly HostedCheck[] | undefined,
): MergeState | undefined {
  if (state !== 'open') {
    return undefined;
  }

  const { headCommit, methods, defaultMethod, commits, via, verdict } = facts;
  const blockers = blockersOf(draft, facts);
  const answer = (
    name: MergeState['state'],
    more: Pick<Partial<MergeState>, 'ci' | 'position' | 'account' | 'blockers'> = {},
  ): MergeState => ({
    state: name,
    blockers,
    headCommit,
    base,
    methods,
    ...(defaultMethod !== undefined ? { defaultMethod } : {}),
    commits,
    via,
    ...more,
  });

  if (facts.stacked) {
    return answer('stacked');
  }

  if (facts.queued) {
    return answer('queued', facts.queued);
  }

  if (facts.auto) {
    return answer('auto');
  }

  if (facts.notPermitted) {
    return answer('not-permitted', facts.notPermitted);
  }

  if (blockers.length > 0) {
    return answer('blocked');
  }

  if (verdict === 'allowed') {
    const missing = missingCi(ci, checks);

    return missing === undefined ? answer('ready') : answer('allowed-without-ci', missing);
  }

  if (ci?.required === true && ci.result !== 'passed') {
    return undefined;
  }

  return verdict === 'unknown'
    ? answer('checking')
    : answer('blocked', { blockers: [{ kind: 'other' }] });
}

/** What the refusal of the host is about. Whether a draft is ready is said by its author alone. */
function blockersOf(
  draft: boolean,
  { verdict, conflict, changesRequested, behind, review, unresolved }: MergeFacts,
): MergeBlocker[] {
  const refused = verdict === 'refused';

  return [
    ...(draft ? [{ kind: 'draft' } as const] : []),
    ...(refused && conflict ? [{ kind: 'conflict' } as const] : []),
    ...(refused && changesRequested ? [{ kind: 'changes-requested' } as const] : []),
    ...(refused && behind ? [{ kind: 'behind', ...behind } as const] : []),
    ...(refused && review
      ? [{ kind: 'review', ...(review === 'without-count' ? {} : { approvals: review }) } as const]
      : []),
    ...(refused && unresolved > 0 ? [{ kind: 'conversations', unresolved } as const] : []),
  ];
}

/**
 * What a merge the host allows would leave out: `undefined` when CI passed, or there is none. When
 * the required checks passed, the others are looked at too, but not one that only waits: the project
 * has said which ones count, and it may never end.
 */
function missingCi(
  ci: CiSummary | undefined,
  checks: readonly HostedCheck[] | undefined,
): Pick<MergeState, 'ci'> | undefined {
  switch (ci?.result) {
    case undefined:
      return {};
    case 'none':
      return undefined;
    case 'failed':
      return { ci: 'failed' };
    case 'passed':
      break;
    default:
      return { ci: 'unfinished' };
  }

  const states = new Set(checks?.map(({ state }) => state));
  if (states.has('failed') || states.has('cancelled')) {
    return { ci: 'failed' };
  }

  return states.has('running') ||
    states.has('queued') ||
    checks?.some(({ moreMayCome }) => moreMayCome)
    ? { ci: 'unfinished' }
    : undefined;
}

const CI_IN_THE_WAY = {
  failed: 'ci-failed',
  running: 'ci-running',
  'not-started': 'ci-not-started',
  waiting: 'ci-waiting',
} as const;

/** The one thing to say of an open change request: what stands in the way first, else what is done. */
export function headlineOf({
  state,
  draft,
  ci,
  merge,
}: Pick<ChangeRequest, 'state' | 'draft' | 'ci' | 'merge'>): ChangeRequestHeadline | undefined {
  if (state !== 'open') {
    return undefined;
  }

  const result = ci?.result;
  const missing =
    result === undefined || result === 'passed' || result === 'none'
      ? undefined
      : CI_IN_THE_WAY[result];
  const done = result === 'passed' ? 'ci-passed' : result === 'none' ? 'no-checks' : missing;
  // One that no rule requires may wait for ever, and must not hide what the host waits for.
  const inTheWay = result === 'waiting' && !ci?.required ? undefined : missing;
  if (draft) {
    return done;
  }

  if (merge?.state === 'queued') {
    return 'queued';
  }

  const kinds = new Set(merge?.blockers.map(({ kind }) => kind));
  const first = (['conflict', 'changes-requested'] as const).find((kind) => kinds.has(kind));
  const later = (['behind', 'review', 'conversations'] as const).find((kind) => kinds.has(kind));

  return (
    (inTheWay === 'ci-failed' ? inTheWay : undefined) ??
    first ??
    inTheWay ??
    later ??
    (kinds.has('other') ? 'blocked' : undefined) ??
    (merge?.state === 'ready' ? 'ready' : done)
  );
}
