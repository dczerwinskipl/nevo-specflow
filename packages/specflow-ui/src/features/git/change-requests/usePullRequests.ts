import type { SpecChangeRequests } from '@nevo/specflow-contracts/specs';
import { changeRequestKeys, useAwaitedRead, useChangeRequests } from '../read-model';

type Available = Extract<SpecChangeRequests, { status: 'available' }>;

export interface PullRequests extends Available {
  readonly refresh: () => void;
  readonly refreshing: boolean;
  /** Read before the page's last operation ended: a new one waits for the next read. */
  readonly waiting: boolean;
}

/**
 * Whether there is something to say about pull requests: there are some, a new one can be created or
 * has to wait, somebody has to sign in, or the host has never said whether there are any.
 */
export function hasPullRequestNews(answer: SpecChangeRequests | undefined): answer is Available {
  if (answer?.status !== 'available') {
    return false;
  }

  const { changeRequests, failure, readAt, create } = answer;

  return (
    changeRequests.length > 0 ||
    (create !== undefined && create !== 'nothing-new') ||
    failure?.kind === 'no-credentials' ||
    failure?.kind === 'auth' ||
    (failure !== undefined && readAt === undefined)
  );
}

/** The pull requests the Repository page shows; `undefined`: the page says nothing about them. */
export function usePullRequests(specId: string): PullRequests | undefined {
  const { data, isFetching, refetch } = useChangeRequests(specId, { follow: true });
  const waiting = useAwaitedRead(specId, changeRequestKeys.list(specId))?.holds === true;

  return hasPullRequestNews(data)
    ? { ...data, refresh: () => void refetch(), refreshing: isFetching, waiting }
    : undefined;
}
