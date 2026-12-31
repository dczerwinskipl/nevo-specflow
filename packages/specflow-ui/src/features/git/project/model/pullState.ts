import type {
  ChangeRequestHeadline,
  HostingProvider,
  ProjectChangeRequest,
} from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../i18n/message';
import { ciResult, headlineText } from '../../change-requests/changeRequestView';

/** What the row of an open pull request says, and the headline its icon stands for. */
export interface PullState {
  readonly text: Message;
  /** Absent: only whether it is a draft is known. */
  readonly headline?: ChangeRequestHeadline;
}

const CI = {
  failed: 'ci-failed',
  running: 'ci-running',
  'not-started': 'ci-not-started',
  waiting: 'ci-waiting',
  passed: 'ci-passed',
} as const satisfies Record<string, ChangeRequestHeadline>;

/**
 * The one thing to say of it, in the order of the pages of a Specification: what stands in the way
 * first, else what is done. The host tells less here, so nothing says why it refuses a merge.
 */
export function pullState(
  { draft, ci, othersCi, merge, base }: ProjectChangeRequest,
  provider: HostingProvider,
): PullState {
  const result = ci?.result === 'none' ? undefined : ci?.result;
  if (draft) {
    return result
      ? {
          headline: CI[result],
          text: message('git.changeRequests.draftWithResult', { result: ciResult(result) }),
        }
      : { text: message('git.changeRequests.draft') };
  }

  const say = (headline: ChangeRequestHeadline): PullState => ({
    headline,
    text: headlineText(headline, { base }, provider),
  });
  if (result === 'failed') {
    return say('ci-failed');
  }

  if (merge === 'conflict') {
    return say('conflict');
  }

  // One that no rule requires may wait for ever, and must not hide what the host says.
  if (result === 'running' || result === 'not-started' || (result === 'waiting' && ci?.required)) {
    return say(CI[result]);
  }

  if (othersCi === 'failed') {
    return { headline: 'blocked', text: message('git.project.pull.othersFailed') };
  }

  if (merge === 'refused') {
    return say('blocked');
  }

  if (othersCi === 'unfinished') {
    return { headline: 'ci-passed', text: message('git.project.pull.requiredPassed') };
  }

  return merge === 'allowed' && result !== 'waiting' && ci
    ? say('ready')
    : result
      ? say(CI[result])
      : { text: message('git.changeRequests.open') };
}
