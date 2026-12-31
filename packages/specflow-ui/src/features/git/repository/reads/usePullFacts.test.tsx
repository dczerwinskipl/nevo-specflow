// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage, type Message } from '../../../../i18n/message';
import { createSpecFlowAppServices } from '../../../../services';
import { branchUpdateKeys, checkoutGitKey, readAfterOperation } from '../../read-model';
import type { BranchUpdateStatusView } from '@nevo/specflow-contracts/specs';
import { fakeBranchUpdateApi } from '../../branch-update/BranchUpdate.stories-support';
import { fakeBranchRemoteApi } from '../../remote/remote.stories-support';
import {
  BASE,
  HEAD,
  SPEC,
  chain,
  filesOf,
  gitOf,
  mergeOf,
  previewOf,
  statusOf,
  pullOf,
  remoteOf,
  requestsOf,
  shaOf,
} from '../reads.stories-support';
import { usePullFacts, type JudgedPull, type PullFacts } from './usePullFacts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const { t } = createSpecFlowI18n('pl');
const say = (text: Message | undefined) =>
  text && translateMessage(t, text, 'pl').replaceAll('\u00a0', ' ');
const list = requestsOf([]);
const passed = { result: 'passed', required: false, passed: 5, total: 5 } as const;

const leftOutOf = ({ leftOut }: PullFacts) =>
  typeof leftOut === 'object' ? leftOut.first : undefined;

/** The facts of `pull`, for a checkout and a remote that the test can change. */
function factsOf(
  pull: JudgedPull['changeRequest'],
  there: {
    /** Absent: it cannot be read. */
    git?: ReturnType<typeof gitOf> | undefined;
    remote: ReturnType<typeof remoteOf>;
    /** What a fetch finds. */
    fetched?: ReturnType<typeof remoteOf>;
    fetching?: Promise<void>;
    readStatus?: () => Promise<BranchUpdateStatusView>;
  },
  isCurrent = true,
) {
  const remoteApi = fakeBranchRemoteApi(there.remote);
  let isLost = false;
  const services = createSpecFlowAppServices({
    checkoutGitApi: {
      state: () =>
        there.git ? Promise.resolve(there.git) : Promise.reject(new Error('no answer')),
      commit: () => Promise.reject(new Error('Nothing is committed here')),
    },
    ...(there.readStatus
      ? {
          branchUpdateApi: {
            ...fakeBranchUpdateApi(statusOf(previewOf())),
            status: there.readStatus,
          },
        }
      : {}),
    branchRemoteApi: {
      ...remoteApi,
      state: () => (isLost ? Promise.reject(new Error('gone')) : Promise.resolve(there.remote)),
      fetch: async () => {
        await there.fetching;
        there.remote = there.fetched ?? there.remote;

        return there.remote;
      },
    },
  });
  const client = createSpecFlowQueryClient();
  const { result, rerender } = renderHook(
    (changeRequest: JudgedPull['changeRequest']) =>
      usePullFacts(SPEC, {
        changeRequest,
        provider: list.provider,
        can: list.can,
        integration: list.integration,
        isOld: false,
        isCurrent,
      })!,
    {
      initialProps: pull,
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
        </QueryClientProvider>
      ),
    },
  );
  const settled = () => waitFor(() => expect(result.current.isReading).toBe(false));

  const lose = () => {
    isLost = true;
  };

  return { result, rerender, settled, client, lose };
}

describe('the facts of a pull request on CI/CD', () => {
  it('are what it leaves out, and that an agent can add to it', async () => {
    const { result, settled } = factsOf(pullOf({ headCommit: BASE }), {
      git: { ...gitOf({ files: filesOf('b', 'c', 'a') }), holder: 'agent' },
      remote: remoteOf({ unpushed: chain(2, { base: BASE }) }),
    });
    expect(result.current.leftOut).toBeUndefined();
    await settled();

    expect(result.current).toMatchObject({
      leftOut: {
        icon: 'attention',
        commits: { total: 2, first: [{}, {}] },
        files: { total: 3, paths: ['a', 'b', 'c'] },
      },
      isAgentWorking: true,
    });
    expect(say(leftOutOf(result.current))).toBe('PR nie obejmuje 2 commitów i 3 plików.');
    expect(say(result.current.readiness?.first)).toBe('Wersja na GitHubie jest gotowa do merge');
  });

  it('are green when everything is in', async () => {
    const { result, settled } = factsOf(pullOf(), { git: gitOf(), remote: remoteOf() });
    await settled();

    expect(result.current).toMatchObject({ isReading: false, leftOut: undefined });
    expect(result.current.readiness?.icon).toBe('ready');
  });

  it('wait for CI after a push of another page, and not after one of somebody else', async () => {
    const before = pullOf({ headCommit: BASE, ci: passed });
    const there = { git: gitOf(), remote: remoteOf({ unpushed: chain(2, { base: BASE }) }) };
    const { result, rerender, settled, client } = factsOf(before, there);
    await settled();
    expect(result.current.awaitedCi).toBeUndefined();

    // Pushed on the Branch page: the host still has the commit before.
    there.remote = remoteOf();
    const read = () => client.invalidateQueries({ queryKey: branchUpdateKeys.remote(SPEC) });
    act(() => readAfterOperation(client, SPEC, read, 'push', HEAD));
    await waitFor(() =>
      expect(say(result.current.awaitedCi?.text)).toBe('Oczekiwanie na CI nowego commita'),
    );
    expect(result.current).toMatchObject({ isReading: true, readiness: { icon: 'passed' } });

    // Then it has the new one, and no check of it.
    await act(read);
    rerender(pullOf({ headCommit: HEAD, ci: { ...passed, result: 'not-started', total: 0 } }));
    await settled();
    expect(say(result.current.awaitedCi?.text)).toBe('Oczekiwanie na CI nowego commita');

    // A commit made here since is not on the remote, and the push stays an own one.
    there.git = gitOf({ head: shaOf('later') });
    await act(() => client.invalidateQueries({ queryKey: checkoutGitKey(SPEC) }));
    expect(say(result.current.awaitedCi?.text)).toBe('Oczekiwanie na CI nowego commita');

    // Somebody else pushes: nothing of it was sent from here.
    there.remote = remoteOf({ origin: chain(1, { head: shaOf('theirs') }) });
    await act(read);
    await waitFor(() =>
      expect(say(result.current.awaitedCi?.text)).toBe(
        'Stan PR dotyczy innego commita niż ten na origin.',
      ),
    );
  });

  it('end the wait for CI after two minutes: a path filter can leave it out', async () => {
    const later = pullOf({ headCommit: HEAD, ci: { ...passed, result: 'not-started', total: 0 } });
    vi.useFakeTimers({ toFake: ['Date', 'setInterval'], shouldAdvanceTime: true });
    const { result, settled, client } = factsOf(later, { git: gitOf(), remote: remoteOf() });
    await settled();
    const read = () => client.invalidateQueries({ queryKey: branchUpdateKeys.remote(SPEC) });
    act(() => readAfterOperation(client, SPEC, read, 'push', HEAD));
    await waitFor(() => expect(result.current.awaitedCi?.isOfCi).toBe(true));
    act(() => {
      vi.advanceTimersByTime(3 * 60_000);
    });
    expect(result.current.awaitedCi).toBeUndefined();
  });

  it('fetch first, and call no commit the earlier one that can be the newer', async () => {
    const updated = shaOf('updated on the host');
    const fetching = Promise.withResolvers<void>();
    const there = {
      git: gitOf(),
      remote: remoteOf(),
      fetching: fetching.promise,
      fetched: {
        ...remoteOf({ origin: chain(1, { head: updated }) }),
        fetch: { at: '2026-01-02T00:00:00.000Z' },
      },
    };
    const { result } = factsOf(pullOf({ headCommit: updated, ci: passed }), there);

    // Until the fetch it is only another one.
    await waitFor(() => expect(result.current.awaitedCi).toBeDefined());
    expect(say(result.current.awaitedCi?.earlier)).toMatch(/^Commit \w{7}: CI przeszło$/);
    fetching.resolve();
    await waitFor(() => expect(result.current.awaitedCi).toBeUndefined());
  });

  it('say that it is not known when the read after a push fails', async () => {
    const { result, settled, client, lose } = factsOf(pullOf({ headCommit: BASE }), {
      git: gitOf(),
      remote: remoteOf({ unpushed: chain(2, { base: BASE }) }),
    });
    await settled();
    lose();
    const read = () => client.invalidateQueries({ queryKey: branchUpdateKeys.remote(SPEC) });
    act(() => readAfterOperation(client, SPEC, read, 'push', HEAD));
    await waitFor(() => expect(result.current.leftOut).toBe('unknown'));
    expect(result.current.isReading).toBe(false);
  });

  it('do not say what an older one that ended leaves out', async () => {
    const there = { git: gitOf(), remote: remoteOf({ unpushed: chain(2) }) };
    const { result, settled } = factsOf(pullOf({ state: 'closed' }), there, false);
    await settled();
    expect(result.current.leftOut).toBeUndefined();
  });

  it('leave out what nobody knows: one half alone would read as all of it', async () => {
    const { result, settled } = factsOf(pullOf({ headCommit: BASE }), {
      git: undefined,
      remote: remoteOf({ unpushed: chain(2, { base: BASE }) }),
    });
    await settled();

    expect(result.current.leftOut).toBe('unknown');
    expect(result.current.readiness?.icon).toBe('passed');
  });

  it.each<[string, Partial<ReturnType<typeof gitOf>>, BranchUpdateStatusView | undefined, string?]>(
    [
      ['nobody touched', {}, statusOf(previewOf({ behind: 2 }))],
      [
        'is being solved here',
        { operation: { kind: 'merge', startedBy: 'specflow' } },
        undefined,
        'merging',
      ],
      ['was solved here', {}, statusOf(previewOf({ ahead: 1 })), 'merged'],
    ],
  )('know a conflict that %s', async (_, git, status, conflictHere) => {
    const readStatus = vi.fn(() =>
      status ? Promise.resolve(status) : Promise.reject(new Error()),
    );
    const conflicted = pullOf({
      headCommit: BASE,
      merge: mergeOf('blocked', { blockers: [{ kind: 'conflict' }], headCommit: BASE }),
    });
    const { result, settled } = factsOf(conflicted, {
      git: gitOf(git),
      remote: remoteOf({ unpushed: chain(1, { base: BASE }) }),
      readStatus,
    });
    await settled();

    await waitFor(() => expect(result.current.conflictHere).toBe(conflictHere));
    // An open merge says it without another read.
    expect(readStatus).toHaveBeenCalledTimes(status ? 1 : 0);
    if (!conflictHere) {
      expect(result.current.update).toEqual({ kind: 'ready' });
    }
  });

  it('read how an update stands only for a conflict', async () => {
    const readStatus = vi.fn(() => Promise.resolve(statusOf(previewOf())));
    const { settled } = factsOf(pullOf(), { git: gitOf(), remote: remoteOf(), readStatus });
    await settled();
    expect(readStatus).not.toHaveBeenCalled();
  });
});
