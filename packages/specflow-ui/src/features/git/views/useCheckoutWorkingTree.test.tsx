// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { BranchUpdateStatusView } from '@nevo/specflow-contracts/specs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import {
  branchUpdateScenarios,
  branchUpdateServices,
  fakeBranchUpdateApi,
} from '../branch-update/BranchUpdate.stories-support';
import { useBranchUpdateStatus, useMergeWorkingTree } from '../branch-update/queries';
import { useCheckoutWorkingTree } from './useCheckoutWorkingTree';

afterEach(cleanup);

const SPEC = 'sso';
const git: Extract<CheckoutGitState, { git: 'on' }> = {
  git: 'on',
  branch: 'feature/sign-in',
  revision: 'r1',
  files: [],
  incomplete: false,
  attempts: [],
  waits: { runWithAgent: false, close: false, confirm: false },
};
const file = { path: 'src/a.ts', status: 'M', kind: 'outside' } as const;
const merging = { ...git, files: [file], merging: true as const };
const preview = branchUpdateScenarios['up-to-date']();
const operation = branchUpdateScenarios.conflicts();

/** The working tree as the Repository screen composes it, over the given status reads. */
function renderTree(
  read: () => Promise<BranchUpdateStatusView>,
  initialProps: typeof git | undefined,
) {
  const status = vi.fn(read);
  const services = branchUpdateServices({ ...fakeBranchUpdateApi(preview), status });
  const client = createSpecFlowQueryClient();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
    </QueryClientProvider>
  );
  const view = renderHook(
    (state: typeof git | undefined) => {
      const query = useBranchUpdateStatus(SPEC);
      const checkout = useCheckoutWorkingTree(SPEC, state, query);

      return { query, tree: useMergeWorkingTree(SPEC) ?? checkout };
    },
    { wrapper, initialProps },
  );

  return { ...view, status };
}

describe('useCheckoutWorkingTree', () => {
  it('says a merge was started in Git once the status shows no open update', async () => {
    const { result } = renderTree(() => Promise.resolve(preview), merging);

    await waitFor(() =>
      expect(result.current.tree).toEqual({ state: 'merge', count: 1, startedInGit: true }),
    );
  });

  it('says only that a merge is in progress while the status is not known', async () => {
    const pending = renderTree(() => new Promise(() => undefined), merging);
    await waitFor(() => expect(pending.status).toHaveBeenCalled());
    expect(pending.result.current.tree).toEqual({ state: 'merge', count: 1 });

    const failed = renderTree(() => Promise.reject(new Error('unreachable')), merging);
    await waitFor(() => expect(failed.result.current.query.isError).toBe(true));
    expect(failed.result.current.tree).toEqual({ state: 'merge', count: 1 });
  });

  it('reads the status again when a merge appears, before it trusts one read earlier', async () => {
    let answer: (status: BranchUpdateStatusView) => void = () => undefined;
    const read = vi
      .fn<() => Promise<BranchUpdateStatusView>>()
      .mockResolvedValueOnce(preview)
      .mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { result, rerender, status } = renderTree(read, git);
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(result.current.tree).toEqual({ state: 'clean', count: 0 });
    expect(status).toHaveBeenCalledTimes(1);

    // SpecFlow's own update, started in another tab.
    rerender(merging);
    await waitFor(() => expect(status).toHaveBeenCalledTimes(2));
    expect(result.current.tree).toEqual({ state: 'merge', count: 1 });

    answer(operation);
    await waitFor(() => expect(result.current.query.data?.kind).toBe('operation'));
    expect(result.current.tree).toMatchObject({ state: 'merge' });
    expect(result.current.tree).not.toHaveProperty('startedInGit');
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('tells changed files from a clean checkout', () => {
    const { result, rerender } = renderTree(() => Promise.resolve(preview), {
      ...git,
      files: [file],
    });
    expect(result.current.tree).toEqual({ state: 'dirty', count: 1 });
    rerender(undefined);
    expect(result.current.tree).toBeUndefined();
  });
});
