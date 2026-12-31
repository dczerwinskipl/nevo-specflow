import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  notifyManager,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { refKey, type BranchRef } from './branchRef';
import { projectRepositoryKeys } from './keys';
import { readWholeBranchAgain } from './readAgain';
import { sameBranch } from './sameBranch';

/** The operations that say what follows them in their own place on the page. */
export type OwnOperation =
  'update' | 'pull-and-merge' | 'push' | 'pull' | 'pull-integration' | 'fetch';

/** What is shown was read before an operation of this page ended. */
export interface AwaitedRead {
  /** `failed`: the read after the operation did not come; what is shown stays old. */
  readonly state: 'reading' | 'failed';
  /** The operations since then that succeeded and say what follows them in their own place. */
  readonly after: readonly OwnOperation[];
  /** No action starts from it. Not after a fetch alone, which changes neither the branch nor its files. */
  readonly holds: boolean;
}

/** `other`: it failed, or says nothing in a place of its own. */
type Answered = OwnOperation | 'other';

interface Answer {
  readonly at: number;
  /** The one that a push sent. */
  readonly commit?: string | undefined;
}

/** The last answers to the operations of this page, by branch. */
const answers = new WeakMap<QueryClient, Map<string, Map<Answered, Answer>>>();

/**
 * Reads again what `read` invalidates, also where a read runs already. TanStack starts a running read
 * anew only where something is shown. The first read, and one that was left with its page, would go
 * on and bring the state of before as a new one.
 */
export async function readAnew(client: QueryClient, read: () => Promise<unknown>): Promise<void> {
  const running = client.getQueryCache().findAll({ fetchStatus: 'fetching' });
  const reads = [read()];
  for (const query of running) {
    const isAnew = query.state.data !== undefined && query.isActive();
    if (query.state.isInvalidated && !isAnew) {
      const only = { queryKey: query.queryKey, exact: true };
      void client.cancelQueries(only);
      reads.push(client.invalidateQueries(only));
    }
  }

  await Promise.all(reads);
}

function keepAnswer(
  client: QueryClient,
  ref: BranchRef,
  operation: Answered,
  answer: Answer,
): void {
  const ofClient = answers.get(client) ?? new Map<string, Map<Answered, Answer>>();
  answers.set(client, ofClient);
  const ofRef = ofClient.get(refKey(ref)) ?? new Map<Answered, Answer>();
  ofClient.set(refKey(ref), ofRef.set(operation, answer));
}

/**
 * An operation of this page answered, and what it may have changed is read again (`read`). Nobody
 * waits for these reads: the operation ended with its answer, and a read that fails is not its
 * failure. Until each of them is there, {@link useAwaitedRead} says so of what the page still shows.
 * The other page of the same branch, by its name or of its Specification, waits for its reads too, and
 * the lists of the project have the branch as well.
 */
export function readAfterOperation(
  client: QueryClient,
  ref: BranchRef,
  read: () => Promise<unknown>,
  after?: OwnOperation,
  /** The commit that a push sent. */
  commit?: string,
): void {
  const at = Date.now();
  const [, ...others] = sameBranch(client, ref);
  keepAnswer(client, ref, after ?? 'other', { at, commit });
  for (const other of others) {
    keepAnswer(client, other, after === 'fetch' ? after : 'other', { at });
  }

  void readAnew(client, () =>
    Promise.all([
      read(),
      ...others.map((other) => readWholeBranchAgain(client, other)),
      client.invalidateQueries({ queryKey: projectRepositoryKeys.repository }),
      client.invalidateQueries({ queryKey: projectRepositoryKeys.changeRequests }),
    ]),
  );
}

/** Done when what is shown at `keys` was read, by the read that runs. */
export async function endOfReads(client: QueryClient, keys: readonly QueryKey[]): Promise<void> {
  await Promise.all(
    keys.map((queryKey) =>
      client.refetchQueries({ queryKey, exact: true, type: 'active' }, { cancelRefetch: false }),
    ),
  );
}

/** {@link AwaitedRead} as one text: a component is told only of a change. */
function snapshotOf(client: QueryClient, ref: BranchRef, queryKey: QueryKey): string | undefined {
  const ofRef = answers.get(client)?.get(refKey(ref));
  const query = client.getQueryState(queryKey);
  if (ofRef === undefined || query?.data === undefined || !query.isInvalidated) {
    return undefined;
  }

  const since = [...ofRef].filter(([, { at }]) => query.dataUpdatedAt <= at).map(([one]) => one);
  const state = query.status === 'error' && query.fetchStatus === 'idle' ? 'failed' : 'reading';

  return since.length > 0 ? [state, ...since].join(' ') : undefined;
}

function parsed(snapshot: string | undefined): AwaitedRead | undefined {
  if (snapshot === undefined) {
    return undefined;
  }

  const [state, ...since] = snapshot.split(' ') as [AwaitedRead['state'], ...Answered[]];

  return {
    state,
    after: since.filter((one) => one !== 'other'),
    holds: since.some((one) => one !== 'fetch'),
  };
}

/**
 * Whether `queryKey` still holds what was read before the last operations answered. Not a flag that
 * somebody has to clear: a read that was left with its page, or that failed, stays awaited.
 */
export const awaitedRead = (
  client: QueryClient,
  ref: BranchRef,
  queryKey: QueryKey,
): AwaitedRead | undefined => parsed(snapshotOf(client, ref, queryKey));

/** {@link awaitedRead} of what a component shows; `undefined`: it is as new as the last operation. */
export function useAwaitedRead(ref: BranchRef, queryKey: QueryKey): AwaitedRead | undefined {
  const client = useQueryClient();
  const subscribe = useCallback(
    (changed: () => void) => client.getQueryCache().subscribe(notifyManager.batchCalls(changed)),
    [client],
  );
  const read = () => snapshotOf(client, ref, queryKey);
  const snapshot = useSyncExternalStore(subscribe, read, read);

  return useMemo(() => parsed(snapshot), [snapshot]);
}

function useAnswers<T>(ref: BranchRef, pick: (ofRef: ReadonlyMap<Answered, Answer>) => T): T {
  const client = useQueryClient();
  const subscribe = useCallback(
    (changed: () => void) => client.getQueryCache().subscribe(notifyManager.batchCalls(changed)),
    [client],
  );
  const read = () => pick(answers.get(client)?.get(refKey(ref)) ?? NO_ANSWERS);

  return useSyncExternalStore(subscribe, read, read);
}

const NO_ANSWERS: ReadonlyMap<Answered, Answer> = new Map();

/** When the last of these operations of this page answered; 0: none did. */
export const useLastAnswer = (ref: BranchRef, ...operations: readonly OwnOperation[]): number =>
  useAnswers(ref, (ofRef) => Math.max(0, ...operations.map((one) => ofRef.get(one)?.at ?? 0)));

/** The last push of this window that was answered, on whichever page of the branch. */
export const useLastPush = (ref: BranchRef): Answer | undefined =>
  useAnswers(ref, (ofRef) => ofRef.get('push'));

/** The operation that ran in this place succeeded, and the read that shows what it did is on. */
export const isReadAfter = (awaited: AwaitedRead | undefined, ...operations: OwnOperation[]) =>
  awaited?.state === 'reading' && operations.some((one) => awaited.after.includes(one));
