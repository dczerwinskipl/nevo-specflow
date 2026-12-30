// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../../services';
import type { BranchUpdateApi } from '../../branch-update/api';
import { fakeBranchUpdateApi, refusal } from '../../branch-update/BranchUpdate.stories-support';
import { BASE, SPEC, chain, previewOf, shaOf, statusOf } from '../reads.stories-support';
import { useCommitList, useNamedCommit, useRangeBase } from './commitLists';

afterEach(cleanup);

const incoming = chain(312, { subject: (index) => `Commit ${String(index)}` });

function read<Result>(hook: () => Result, replace: Partial<BranchUpdateApi> = {}) {
  const api = fakeBranchUpdateApi(statusOf(previewOf({ behind: 312 })), {
    commits: [...chain(4, { head: shaOf('mine') })],
    lists: { incoming, origin: chain(2, { head: shaOf('review') }) },
  });
  const commits = vi.fn<BranchUpdateApi['commits']>((...input) =>
    (replace.commits ? replace : api).commits!(...input),
  );
  const services = createSpecFlowAppServices({ branchUpdateApi: { ...api, commits } });
  const client = createSpecFlowQueryClient();
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
    </QueryClientProvider>
  );

  return { ...renderHook(hook, { wrapper }), commits, api };
}

describe('a list of commits in full', () => {
  it('reads a page at a time up to the last commit', async () => {
    const { result } = read(() => useCommitList(SPEC, 'incoming', ''));
    await waitFor(() => expect(result.current.commits).toHaveLength(100));
    expect(result.current).toMatchObject({ hasMore: true });

    for (const read of [200, 300, 312]) {
      act(() => result.current.readMore());
      await waitFor(() => expect(result.current.commits).toHaveLength(read));
    }

    expect(result.current.hasMore).toBe(false);
  });

  it('searches the whole range, not the commits it has read', async () => {
    const { result } = read(() => useCommitList(SPEC, 'incoming', 'Commit 311'));

    await waitFor(() =>
      expect(result.current.commits?.map(({ subject }) => subject)).toEqual(['Commit 311']),
    );
  });

  it('starts again when the branch moved between two pages', async () => {
    let isMoved = false;
    let isReadAnew = false;
    const moved = chain(150, { head: shaOf('moved') });
    const first = fakeBranchUpdateApi(statusOf(previewOf({ behind: 312 })), {
      lists: { incoming },
    });
    const later = fakeBranchUpdateApi(statusOf(previewOf({ behind: 150 })), {
      lists: { incoming: moved },
    });
    const { result } = read(() => useCommitList(SPEC, 'incoming', ''), {
      commits: (spec, input, signal) => {
        if (!isMoved) {
          return first.commits(spec, input, signal);
        }

        // A place in the list before the move is of no use after it.
        if (input.cursor !== undefined && !isReadAnew) {
          isReadAnew = true;

          return Promise.reject(refusal(409, { error: 'x', code: 'BRANCH_UPDATE_STALE' }));
        }

        return later.commits(spec, input, signal);
      },
    });
    await waitFor(() => expect(result.current.commits).toHaveLength(100));

    isMoved = true;
    act(() => result.current.readMore());

    await waitFor(() => expect(result.current.commits?.[0]?.sha).toBe(shaOf('moved')));
    expect(result.current.isFailed).toBe(false);
  });
});

describe('where a range begins', () => {
  it('is read from all of its commits, for each head once', async () => {
    const { result, commits } = read(() => useRangeBase(SPEC, 'incoming', incoming[0]!.sha));
    expect(result.current).toBe('reading');

    await waitFor(() => expect(result.current).toEqual({ sha: BASE }));
    expect(commits).toHaveBeenCalledTimes(2);
  });

  it('asks for nothing when the range is short', () => {
    const { result, commits } = read(() => useRangeBase(SPEC, 'incoming', undefined));

    expect(result.current).toBeUndefined();
    expect(commits).not.toHaveBeenCalled();
  });
});

describe('a commit that an address names', () => {
  it.each([
    ['of the branch', shaOf('mine')],
    ['of the integration branch, far down its list', incoming[250]!.sha],
    ['of the remote', shaOf('review')],
  ])('is found: one %s', async (_which, sha) => {
    const { result } = read(() => useNamedCommit(SPEC, sha, { hasRemote: true }));

    await waitFor(() => expect(result.current).toMatchObject({ sha }));
  });

  it('is found although a list of others could not be read', async () => {
    const api = fakeBranchUpdateApi(statusOf(previewOf()), {
      commits: [...chain(4, { head: shaOf('mine') })],
    });
    const { result } = read(() => useNamedCommit(SPEC, shaOf('mine'), { hasRemote: true }), {
      commits: (spec, input, signal) =>
        input.range === 'origin'
          ? Promise.reject(new Error('No answer'))
          : api.commits(spec, input, signal),
    });

    await waitFor(() => expect(result.current).toMatchObject({ sha: shaOf('mine') }));
  });

  it('is not missing when a list that can have it could not be read', async () => {
    const commits = () => Promise.reject(new Error('No answer'));
    const named = read(() => useNamedCommit(SPEC, shaOf('mine'), { hasRemote: true }), { commits });
    const base = read(() => useRangeBase(SPEC, 'incoming', incoming[0]!.sha), { commits });

    await waitFor(() => expect(named.result.current).toBe('failed'));
    await waitFor(() => expect(base.result.current).toBe('failed'));
  });

  it('is missing when no list has it', async () => {
    const { result } = read(() => useNamedCommit(SPEC, 'f'.repeat(40), { hasRemote: true }));

    await waitFor(() => expect(result.current).toBe('missing'));
  });
});
