import type {
  ChangeRequest,
  ChangeRequestDetails,
  HostingFailure,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';

/** The host is not asked more often: the Runtime repeats an answer for as long. */
export const FOLLOW_MS = 15_000;
/** How long a check that has not come yet is waited for; it may never come. */
export const WAIT_FOR_CHECKS_MS = 2 * 60_000;

/** `running`: a check runs or is queued; `pending`: nothing does, and one may still come. */
export type CiActivity = 'running' | 'pending' | 'settled';

const activityOfResult = ({ state, ci }: ChangeRequest): CiActivity =>
  ci?.result === 'running'
    ? 'running'
    : state === 'open' && (ci?.result === 'not-started' || ci?.result === 'waiting')
      ? 'pending'
      : 'settled';

/** Of the list: only an open one shows its result there. */
export function listActivity(answer: SpecChangeRequests): CiActivity {
  if (answer.status === 'unavailable') {
    return 'settled';
  }

  const activities = answer.changeRequests
    .filter(({ state }) => state === 'open')
    .map(activityOfResult);

  return activities.find((one) => one === 'running') ?? activities[0] ?? 'settled';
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
}: {
  readonly activity: CiActivity;
  readonly failure: HostingFailure | undefined;
  readonly waitingSince: number | undefined;
  readonly now: number;
}): number | false {
  if (failure?.kind === 'rate-limited') {
    const wait = failure.retryAt === undefined ? NaN : Date.parse(failure.retryAt) - now;

    return Number.isNaN(wait) ? false : Math.max(FOLLOW_MS, wait);
  }

  // Somebody has to act first: sign in, or get access.
  if (failure && !['unreachable', 'timeout', 'other'].includes(failure.kind)) {
    return false;
  }

  return activity === 'running' ||
    (waitingSince !== undefined && now - waitingSince < WAIT_FOR_CHECKS_MS)
    ? FOLLOW_MS
    : false;
}
