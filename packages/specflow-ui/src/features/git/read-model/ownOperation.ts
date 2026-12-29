import { useCallback, useSyncExternalStore } from 'react';
import {
  notifyManager,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';

/** The operations that say what follows them in their own place on the page. */
export type OwnOperation =
  'update' | 'pull-and-merge' | 'push' | 'pull' | 'pull-integration' | 'fetch';

/** What is shown was read before this page's last operation ended: no action starts from it. */
export interface AwaitedRead {
  /** `failed`: the read after the operation did not come; what is shown stays old. */
  readonly state: 'reading' | 'failed';
  /** The operation, when it succeeded and says what follows it in its own place. */
  readonly after?: OwnOperation | undefined;
}

interface Answer {
  readonly at: number;
  readonly reading: AwaitedRead;
  readonly failed: AwaitedRead;
}

/** The answer of the last operation of this page, by Specification. */
const answers = new WeakMap<QueryClient, Map<string, Answer>>();

/**
 * An operation of this page answered, and what it may have changed is read again (`read`). Nobody
 * waits for these reads: the operation ended with its answer, and a read that fails is not its
 * failure. Until each of them is there, {@link useAwaitedRead} says so of what the page still shows.
 */
export function readAfterOperation(
  client: QueryClient,
  specId: string,
  read: () => Promise<unknown>,
  after?: OwnOperation,
): void {
  const ofClient = answers.get(client) ?? new Map<string, Answer>();
  answers.set(client, ofClient);
  ofClient.set(specId, {
    at: Date.now(),
    reading: { state: 'reading', after },
    failed: { state: 'failed', after },
  });
  void read();
}

/**
 * Whether `queryKey` still holds what was read before the last operation answered. Not a flag that
 * somebody has to clear: a read that was left with its page, or that failed, stays awaited.
 */
export function awaitedRead(
  client: QueryClient,
  specId: string,
  queryKey: QueryKey,
): AwaitedRead | undefined {
  const answer = answers.get(client)?.get(specId);
  const query = client.getQueryState(queryKey);
  if (
    answer === undefined ||
    query?.data === undefined ||
    !query.isInvalidated ||
    query.dataUpdatedAt > answer.at
  ) {
    return undefined;
  }

  return query.status === 'error' && query.fetchStatus === 'idle' ? answer.failed : answer.reading;
}

/** {@link awaitedRead} of what a component shows; `undefined`: it is as new as the last operation. */
export function useAwaitedRead(specId: string, queryKey: QueryKey): AwaitedRead | undefined {
  const client = useQueryClient();
  const subscribe = useCallback(
    (changed: () => void) => client.getQueryCache().subscribe(notifyManager.batchCalls(changed)),
    [client],
  );

  const read = () => awaitedRead(client, specId, queryKey);

  return useSyncExternalStore(subscribe, read, read);
}
