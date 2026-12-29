import { beforeEach, expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../../src/application';
import { ClientRead, currentClientRead, runClientRead } from '../../src/git/client-read';
import { fetchMergedHeads } from '../../src/specs/branch-remote';
import type { MergedChange } from '../../src/specs/branch-update';
import type { RemoteFailure, RemoteFetchResult } from '../../src/version-control/remote/port';

/** The fetches of commits that a host merged and this repository does not have, without Git. */

const fetchObjects =
  vi.fn<(root: string, remote: unknown, ref: string) => Promise<RemoteFetchResult>>();
vi.mock('../../src/version-control', async (original) => ({
  ...(await original<object>()),
  openVersionControl: () => ({ remote: { fetchObjects } }),
}));
vi.mock('../../src/specs/branch-update', async (original) => ({
  ...(await original<object>()),
  resolveBranchUpdateTarget: () =>
    Promise.resolve({ root: '/work', integration: { branch: 'main' }, policy: {} }),
  hasHead: () => Promise.resolve(false),
  containsCommit: () => Promise.resolve(false),
}));
vi.mock('../../src/specs/branch-remote/fetch', async (original) => ({
  ...(await original<object>()),
  projectRemote: () => Promise.resolve({ name: 'origin' }),
}));
vi.mock('../../src/specs/branch-remote/store', async (original) => ({
  ...(await original<object>()),
  readRemoteFetchRecord: () => Promise.resolve(undefined),
}));

/** Each test in a repository of its own, as failures are remembered by repository. */
let engine: SpecFlowEngine;
let repositories = 0;
beforeEach(() => {
  repositories += 1;
  engine = {
    context: { project: { gitCommonDir: `/repository-${String(repositories)}` } },
  } as unknown as SpecFlowEngine;
  fetchObjects.mockReset().mockResolvedValue({ ok: true });
});

const change = (number: number, headRef = `refs/pull/${String(number)}/head`): MergedChange => ({
  reference: `#${String(number)}`,
  headCommit: String(number).repeat(40),
  headRef,
  mergeCommit: 'f'.repeat(40),
  base: 'main',
});

const failure = (kind: RemoteFailure['kind']): RemoteFetchResult => ({
  ok: false,
  failure: { kind, detail: '' },
});

const asked = () => fetchObjects.mock.calls.map(([, , ref]) => ref);

it.each(['unreachable', 'timeout', 'auth'] as const)(
  'asks a remote only once when it answers %s',
  async (kind) => {
    fetchObjects.mockResolvedValue(failure(kind));
    const merged = [change(1), change(2), change(3)];
    await fetchMergedHeads(engine, 'spec', merged);
    expect(asked()).toEqual(['refs/pull/1/head']);

    // The next read does not go on with the others: that would wait for the remote each time.
    await fetchMergedHeads(engine, 'spec', merged);
    expect(asked()).toHaveLength(1);
    await fetchMergedHeads(engine, 'spec', merged, { retryAfterMs: 0 });
    expect(asked()).toHaveLength(2);
  },
);

it('remembers no failure when the client that started a fetch leaves', async () => {
  fetchObjects.mockImplementation(async () => {
    await new Promise((resolve) => setImmediate(resolve));
    currentClientRead()?.throwIfLeft();

    return { ok: true };
  });
  const read = new ClientRead();
  const first = runClientRead(read, () => fetchMergedHeads(engine, 'spec', [change(1)]));
  await vi.waitFor(() => expect(asked()).toHaveLength(1));
  read.leave();
  await first;

  // This stand-in never brings the commit, so a remembered failure would keep the next try away.
  await fetchMergedHeads(engine, 'spec', [change(1)]);
  expect(asked()).toHaveLength(2);
});

it('goes on when only one commit cannot be fetched', async () => {
  fetchObjects.mockResolvedValueOnce(failure('other'));
  await fetchMergedHeads(engine, 'spec', [change(1), change(2)]);
  expect(asked()).toEqual(['refs/pull/1/head', 'refs/pull/2/head']);
});

it.each([
  '--upload-pack=x',
  'pull/2/head',
  'refs/',
  'refs/pull/../head',
  'refs/pull/2/head:refs/heads/main',
  '+refs/pull/2/head',
  'refs/pull/*',
  'refs/pull/2/head x',
  'refs/pull/2/head\n',
  'refs/pull//head',
  'refs/pull/2.lock',
])('never gives Git %j as the ref of a commit', async (headRef) => {
  await fetchMergedHeads(engine, 'spec', [change(2, headRef), change(1)]);
  expect(asked()).toEqual(['refs/pull/1/head']);
});
