// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage, type Message } from '../../../../i18n/message';
import { createSpecFlowAppServices } from '../../../../services';
import { branchUpdateKeys, readAfterOperation } from '../../read-model';
import { fakeBranchRemoteApi } from '../../remote/remote.stories-support';
import {
  BASE,
  HEAD,
  SPEC,
  chain,
  filesOf,
  gitOf,
  pullOf,
  remoteOf,
  requestsOf,
  shaOf,
} from '../reads.stories-support';
import { usePullFacts, type JudgedPull } from './usePullFacts';

afterEach(cleanup);

const { t } = createSpecFlowI18n('pl');
const say = (text: Message | undefined) =>
  text && translateMessage(t, text, 'pl').replaceAll('\u00a0', ' ');
const list = requestsOf([]);
const passed = { result: 'passed', required: false, passed: 5, total: 5 } as const;

/** The facts of `pull`, for a checkout and a remote that the test can change. */
function factsOf(
  pull: JudgedPull['changeRequest'],
  there: {
    /** Absent: it cannot be read. */
    git?: ReturnType<typeof gitOf> | undefined;
    remote: ReturnType<typeof remoteOf>;
  },
) {
  const remoteApi = fakeBranchRemoteApi(there.remote);
  const services = createSpecFlowAppServices({
    checkoutGitApi: {
      state: () =>
        there.git ? Promise.resolve(there.git) : Promise.reject(new Error('no answer')),
      commit: () => Promise.reject(new Error('Nothing is committed here')),
    },
    branchRemoteApi: { ...remoteApi, state: () => Promise.resolve(there.remote) },
  });
  const client = createSpecFlowQueryClient();
  const { result, rerender } = renderHook(
    (changeRequest: JudgedPull['changeRequest']) =>
      usePullFacts(SPEC, { changeRequest, provider: list.provider, can: list.can, isOld: false })!,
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

  return { result, rerender, settled, client };
}

describe('the facts of a pull request on CI/CD', () => {
  it('are what it leaves out, and that an agent can add to it', async () => {
    const { result, settled } = factsOf(pullOf({ headCommit: BASE }), {
      git: { ...gitOf({ files: filesOf('a', 'b', 'c') }), holder: 'agent' },
      remote: remoteOf({ unpushed: chain(2, { base: BASE }) }),
    });
    expect(result.current.leftOut).toBeUndefined();
    await settled();

    expect(result.current).toMatchObject({
      isLeftOutKnown: true,
      leftOut: {
        icon: 'attention',
        commits: { total: 2, first: [{}, {}] },
        files: { total: 3, paths: ['a', 'b', 'c'] },
      },
      isAgentWorking: true,
    });
    expect(say(result.current.leftOut?.first)).toBe('PR nie obejmuje 2 commitów i 3 plików.');
    expect(say(result.current.readiness?.first)).toBe('Wersja na GitHubie jest gotowa do merge');
  });

  it('are green when everything is in', async () => {
    const { result, settled } = factsOf(pullOf(), { git: gitOf(), remote: remoteOf() });
    await settled();

    expect(result.current).toMatchObject({ isLeftOutKnown: true, leftOut: undefined });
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
    act(() => readAfterOperation(client, SPEC, read, 'push'));
    await waitFor(() =>
      expect(say(result.current.awaitedCi?.text)).toBe('Oczekiwanie na CI nowego commita'),
    );
    expect(result.current).toMatchObject({ isReading: true, readiness: { icon: 'passed' } });

    // Then it has the new one, and no check of it.
    await act(read);
    rerender(pullOf({ headCommit: HEAD, ci: { ...passed, result: 'not-started', total: 0 } }));
    await settled();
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

  it('leave out what nobody knows: one half alone would read as all of it', async () => {
    const { result, settled } = factsOf(pullOf({ headCommit: BASE }), {
      git: undefined,
      remote: remoteOf({ unpushed: chain(2, { base: BASE }) }),
    });
    await settled();

    expect(result.current).toMatchObject({ isLeftOutKnown: false, leftOut: undefined });
    expect(result.current.readiness?.icon).toBe('passed');
  });
});
