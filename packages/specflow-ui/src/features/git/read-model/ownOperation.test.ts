import { QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { branchUpdateKeys, changeRequestKeys } from './keys';
import { awaitedRead, endOfReads, readAfterOperation } from './ownOperation';
import { readCheckoutAgain } from './readAgain';

const SPEC = 'spec-1';
const STATUS = branchUpdateKeys.status(SPEC);
let client: QueryClient;
beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(1);

/** A query on the screen whose reads the test answers, oldest first. */
function shown(queryKey: QueryKey) {
  const reads: { signal: AbortSignal; answer: (value: string) => void; fail: () => void }[] = [];
  const observer = new QueryObserver<string>(client, {
    queryKey,
    queryFn: ({ signal }) =>
      new Promise((resolve, reject) =>
        reads.push({ signal, answer: resolve, fail: () => reject(new Error('no answer')) }),
      ),
  });
  const leave = observer.subscribe(() => undefined);

  return {
    reads,
    leave,
    data: () => client.getQueryData<string>(queryKey),
    awaited: () => awaitedRead(client, SPEC, queryKey),
    answer: async (value: string) => {
      reads.at(-1)!.answer(value);
      await settle();
    },
  };
}

const operation = async (after?: Parameters<typeof readAfterOperation>[3]) => {
  readAfterOperation(client, SPEC, () => readCheckoutAgain(client, SPEC), after);
  await settle();
};

it.each([
  ['the status of the branch', STATUS],
  ['the remote', branchUpdateKeys.remote(SPEC)],
  ['the pull requests', changeRequestKeys.list(SPEC)],
])('does not take the first read of %s for one after the operation', async (_what, key) => {
  const query = shown(key);
  await operation('push');

  expect(query.reads).toHaveLength(2);
  expect(query.reads[0]!.signal.aborted).toBe(true);
  query.reads[0]!.answer('before');
  await settle();
  expect(query.data()).toBeUndefined();

  await query.answer('after');
  expect(query.data()).toBe('after');
  expect(query.awaited()).toBeUndefined();
});

it('ends a read that was left with its page: what it shows stays old', async () => {
  const query = shown(STATUS);
  await query.answer('before');
  void client.refetchQueries({ queryKey: STATUS });
  query.leave();
  await operation('push');
  query.reads.at(-1)!.answer('before too');
  await settle();

  expect(query.reads).toHaveLength(2);
  expect(query.data()).toBe('before');
  expect(query.awaited()).toMatchObject({ holds: true });
});

it('does not hold an action after a fetch', async () => {
  const query = shown(STATUS);
  await query.answer('before');
  await operation('fetch');

  expect(query.awaited()).toEqual({ state: 'reading', after: ['fetch'], holds: false });
});

it('keeps the operation before that is still awaited', async () => {
  const query = shown(STATUS);
  await query.answer('before');
  await operation('update');
  await operation('fetch');
  expect(query.awaited()).toEqual({ state: 'reading', after: ['update', 'fetch'], holds: true });

  await query.answer('after');
  expect(query.awaited()).toBeUndefined();
  await operation('fetch');
  expect(query.awaited()).toMatchObject({ after: ['fetch'], holds: false });
});

it('waits for the reads that are asked for, and for no other', async () => {
  const status = shown(STATUS);
  const list = shown(changeRequestKeys.list(SPEC));
  await status.answer('before');
  await list.answer('before');
  await operation();
  const ended = vi.fn();
  void endOfReads(client, [changeRequestKeys.list(SPEC)]).then(ended);
  await settle();
  expect(ended).not.toHaveBeenCalled();

  list.reads.at(-1)!.fail();
  await settle();
  expect(ended).toHaveBeenCalledOnce();
  expect(list.reads).toHaveLength(2);
  expect(status.awaited()).toMatchObject({ state: 'reading' });
});
