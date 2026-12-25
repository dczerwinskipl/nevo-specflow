// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { checkoutGitKey } from '../../../git/read-model';
import { useCheckoutFollowsWork } from './useCheckoutFollowsWork';

afterEach(cleanup);

type Works = Parameters<typeof useCheckoutFollowsWork>[1];
type Commit = Parameters<typeof useCheckoutFollowsWork>[2];
interface Props {
  readonly works: Works;
  readonly commit?: Commit;
  readonly inUse?: boolean;
}

const implementing: Works = [
  { taskId: 'T-1', step: { id: 'implement', title: 'Implement' }, attempt: 1, state: 'working' },
];
const committing = { attemptId: 'attempt-1', reason: 'attempt-commit-pending' } as Commit;

it('reads the checkout once when an attempt, its commit or any agent in the checkout ends, not on every render', async () => {
  const read = vi.fn(() => Promise.resolve({}));
  const client = new QueryClient();
  const before: Props = { works: implementing };
  const { rerender } = renderHook(
    ({ works, commit, inUse = false }: Props) => {
      useQuery({ queryKey: checkoutGitKey('spec-1'), queryFn: read });
      useCheckoutFollowsWork('spec-1', works, commit, inUse);
    },
    {
      initialProps: before,
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const settledReads = async (count: number) => {
    await waitFor(() => expect(read).toHaveBeenCalledTimes(count));
    await waitFor(() => expect(client.isFetching()).toBe(0));
  };

  await settledReads(1);

  rerender({ works: [...implementing] });
  await settledReads(1);
  rerender({ works: [], commit: committing });
  await settledReads(2);
  rerender({ works: [] });
  await settledReads(3);
  rerender({ works: [], inUse: true });
  await settledReads(4);
  rerender({ works: [] });
  await settledReads(5);
});
