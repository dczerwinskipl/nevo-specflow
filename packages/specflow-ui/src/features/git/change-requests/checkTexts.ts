import type { ChangeRequestCheck } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';
import { duration } from './changeRequestView';
import { secondsOf, type CheckRow } from './checkRows';

/** The state of one check, as its icon shows it. */
export function checkStateText({ state }: Pick<ChangeRequestCheck, 'state'>): Message {
  switch (state) {
    case 'expected':
    case 'queued':
      return message('git.changeRequests.check.notStarted');
    default:
      return message(`git.changeRequests.check.${state}`);
  }
}

/** When the checks were read, and whether that is of before a read that failed. */
export interface ChecksRead {
  readonly readAt: string | undefined;
  readonly isOld: boolean;
}

/** Its icon. The spinner is of a check that is followed, and an old answer is not. */
export const checkIcon = (
  { check: { state }, isQuiet }: Pick<CheckRow, 'check' | 'isQuiet'>,
  { isOld }: Pick<ChecksRead, 'isOld'>,
) => (isQuiet ? 'skipped' : isOld && state === 'running' ? 'not-started' : state);

/** How long it took, or has been running; `undefined`: it did not run, or nobody knows. */
export function checkTimeText(
  check: ChangeRequestCheck,
  { readAt, isOld }: ChecksRead,
  locale: string,
): Message | string | undefined {
  const isRunning = check.state === 'running';
  if (!isRunning && check.state !== 'passed' && check.state !== 'failed') {
    return undefined;
  }

  const seconds = isRunning && isOld ? undefined : secondsOf(check, readAt);
  if (seconds === undefined) {
    return undefined;
  }

  const time = duration(seconds, locale);

  return isRunning ? message('git.changeRequests.runningFor', { duration: time }) : time;
}
