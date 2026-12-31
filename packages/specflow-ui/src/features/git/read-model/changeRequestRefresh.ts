import type {
  ChangeRequest,
  ChangeRequestDetails,
  ChangeRequestOverview,
  HostingFailure,
  ProjectChangeRequests,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';

/** The host is not asked more often: the Runtime repeats an answer for as long. */
export const FOLLOW_MS = 15_000;
/** The same for the answer about every Specification. */
export const OVERVIEW_FOLLOW_MS = 60_000;
/** How long a check that has not come yet is waited for; it may never come. */
export const WAIT_FOR_CHECKS_MS = 2 * 60_000;

/** `running`: a check runs or is queued; `pending`: nothing does, and one or the merge may still come. */
export type CiActivity = 'running' | 'pending' | 'settled';

/** What the host does by itself next: work out whether it can be merged, or merge it. */
const awaitsHost = ({ merge }: ChangeRequest): boolean =>
  merge?.state === 'checking' || merge?.state === 'queued' || merge?.state === 'auto';

const activityOfResult = (changeRequest: ChangeRequest): CiActivity =>
  changeRequest.ci?.result === 'running'
    ? 'running'
    : changeRequest.state === 'open' &&
        (changeRequest.ci?.result === 'not-started' ||
          changeRequest.ci?.result === 'waiting' ||
          awaitsHost(changeRequest))
      ? 'pending'
      : 'settled';

/** Of several: only an open one shows its result in a list. */
function activityOfOpen(changeRequests: readonly ChangeRequest[]): CiActivity {
  const activities = changeRequests.filter(({ state }) => state === 'open').map(activityOfResult);

  return (
    (['running', 'pending'] as const).find((activity) => activities.includes(activity)) ?? 'settled'
  );
}

/** Of the ones of a Specification. */
export const listActivity = (answer: SpecChangeRequests): CiActivity =>
  answer.status === 'unavailable' ? 'settled' : activityOfOpen(answer.changeRequests);

/** Of the current ones of all Specifications. */
export const overviewActivity = (answer: ChangeRequestOverview): CiActivity =>
  answer.status === 'unavailable'
    ? 'settled'
    : activityOfOpen(answer.specifications.map(({ changeRequest }) => changeRequest));

/**
 * Of the open ones of the project and of its integration branch. Its commits may have no checks at all,
 * so only one that runs is followed there.
 */
export function projectActivity(
  answer: ProjectChangeRequests,
  isIntegrationRunning: boolean,
): CiActivity {
  if (answer.status === 'unavailable') {
    return 'settled';
  }

  const { changeRequests } = answer;

  return isIntegrationRunning || changeRequests.some(({ ci }) => ci?.result === 'running')
    ? 'running'
    : changeRequests.some(
          ({ ci, merge }) =>
            ci?.result === 'not-started' || ci?.result === 'waiting' || merge === 'unknown',
        )
      ? 'pending'
      : 'settled';
}

/** Of one with its checks, which tell a check that waits for a person from one still to come. */
export function detailsActivity(answer: ChangeRequestDetails): CiActivity {
  if (answer.status === 'unavailable' || !answer.changeRequest) {
    return 'settled';
  }

  const { changeRequest, checks } = answer;
  if (!checks) {
    return activityOfResult(changeRequest);
  }

  if (checks.some(({ state }) => state === 'queued' || state === 'running')) {
    return 'running';
  }

  return changeRequest.state === 'open' &&
    (changeRequest.ci?.result === 'not-started' ||
      awaitsHost(changeRequest) ||
      checks.some(({ state, required }) => required && state === 'expected'))
    ? 'pending'
    : 'settled';
}

/**
 * When a visible screen reads again, in milliseconds; `false`: only when it opens or gets the focus
 * back. `waitingSince` is when it last had a reason to expect new checks: nothing ran any more, or
 * a push.
 */
export function nextRefresh({
  activity,
  failure,
  waitingSince,
  now,
  awaited = false,
  pause = FOLLOW_MS,
}: {
  readonly activity: CiActivity;
  readonly failure: HostingFailure | undefined;
  readonly waitingSince: number | undefined;
  readonly now: number;
  /** Something the user asked the host for has not shown yet. */
  readonly awaited?: boolean;
  /** Between two reads. */
  readonly pause?: number;
}): number | false {
  if (failure?.kind === 'rate-limited') {
    const wait = failure.retryAt === undefined ? NaN : Date.parse(failure.retryAt) - now;

    return Number.isNaN(wait) ? false : Math.max(pause, wait);
  }

  // Somebody has to act first: sign in, or get access.
  if (failure && !['unreachable', 'timeout', 'other'].includes(failure.kind)) {
    return false;
  }

  return awaited ||
    activity === 'running' ||
    (waitingSince !== undefined && now - waitingSince < WAIT_FOR_CHECKS_MS)
    ? pause
    : false;
}
