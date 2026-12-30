import { expect, it, vi } from 'vitest';

import { createMergedChanges } from './merged-changes';
import type { HostedChangeRequest } from './port';
import type { HostedBranch, HostingRead, LastRead } from './reads';
import { NO_CAPABILITIES } from './registry';
import type { ChangeRequestHost, ChangeRequestSource } from './source';

const merged = {
  reference: '#1',
  state: 'merged',
  headCommit: 'a'.repeat(40),
  headRef: 'refs/pull/1/head',
  mergeCommit: 'b'.repeat(40),
  base: 'main',
} as HostedChangeRequest;
const { state: _state, ...fact } = merged;

const failure = { kind: 'unreachable' } as const;
const answer: HostingRead<HostedBranch> = { value: { changes: [merged], fork: false } };

/** A host that said `last` before and answers with `ofBranch` now. */
function hostOf(ofBranch: () => Promise<HostingRead<HostedBranch>>, last?: LastRead<HostedBranch>) {
  const asked = vi.fn<ChangeRequestHost['ofBranch']>(ofBranch);
  const host = {
    status: 'ready',
    ofBranch: asked,
    lastOfBranch: () => last,
  } as unknown as ChangeRequestHost;

  return { host, asked };
}

const mergedAt = (host: ChangeRequestHost, fields: Partial<ChangeRequestSource> = {}) =>
  createMergedChanges(
    {
      host: () => Promise.resolve(host),
      branchOf: () => Promise.resolve({ branch: 'feature/a' }),
      fetchHeads: () => Promise.resolve(),
      ...fields,
    } as ChangeRequestSource,
    10,
  );

const never = () => new Promise<never>(() => undefined);

it('are the merged change requests, also from before a read that failed', async () => {
  const changes = [
    { ...merged, reference: '#3', state: 'open' } as HostedChangeRequest,
    { ...merged, reference: '#2', state: 'closed' } as HostedChangeRequest,
    merged,
  ];
  const { host, asked } = hostOf(() =>
    Promise.resolve({ value: { changes, fork: false }, failure }),
  );

  expect(await mergedAt(host).read('spec', { fresh: true })).toEqual([fact]);
  expect(asked).toHaveBeenCalledExactlyOnceWith('feature/a', { fresh: true });
});

it('tells the one of the branch into its integration branch that is still open', async () => {
  const url = 'https://host.example/shop/pull/5';
  const open = { ...merged, number: 5, url, state: 'open' } as HostedChangeRequest;
  const stillOpen = (...changes: HostedChangeRequest[]) => {
    const { host } = hostOf(never, { value: { changes, fork: false } });

    return mergedAt(host, {
      branchOf: () => Promise.resolve({ branch: 'feature/a', integration: 'main' }),
    }).stillOpen('spec');
  };

  expect(await stillOpen({ ...open, number: 6, base: 'release' }, open)).toEqual({
    number: 5,
    url,
  });
  expect(await stillOpen({ ...open, state: 'closed' }, merged)).toBeUndefined();
});

it('fetches the commits they brought for an operation, never for a screen', async () => {
  const { host } = hostOf(() => Promise.resolve(answer));
  const fetchHeads = vi.fn<ChangeRequestSource['fetchHeads']>(() =>
    Promise.reject(new Error('no checkout')),
  );
  const changes = mergedAt(host, { fetchHeads });

  expect(await changes.last('spec')).toEqual([fact]);
  expect(fetchHeads).not.toHaveBeenCalled();
  expect(await changes.read('spec')).toEqual([fact]);
  expect(fetchHeads).toHaveBeenCalledExactlyOnceWith('spec', [fact]);
});

it('are the ones known before when the host does not answer in time', async () => {
  const { host } = hostOf(never, { ...answer, failure });

  expect(await mergedAt(host).read('spec', { fresh: true })).toEqual([fact]);
});

it('are for a screen the ones known before, while the host is asked again', async () => {
  const known = hostOf(never, answer);
  const waiting = createMergedChanges(
    {
      host: () => Promise.resolve(known.host),
      branchOf: () => Promise.resolve({ branch: 'feature/a' }),
    } as unknown as ChangeRequestSource,
    60_000,
  );

  expect(await waiting.last('spec')).toEqual([fact]);
  expect(known.asked).toHaveBeenCalledOnce();

  // Nothing is known before the first answer, also not that there is none.
  const first = hostOf(() => Promise.resolve(answer));
  expect(await mergedAt(first.host).last('spec')).toEqual([fact]);
  const failed = hostOf(() => Promise.resolve(answer), { failure });
  expect(await mergedAt(failed.host).last('spec')).toEqual([]);
});

it('are for a screen the new ones after something changed at the host', async () => {
  const before = { value: { changes: [], fork: false }, expired: true } as const;

  const moved = hostOf(() => Promise.resolve(answer), before);
  expect(await mergedAt(moved.host).last('spec')).toEqual([fact]);
  // A host that is slow then is waited for no longer than by an operation.
  const slow = hostOf(never, { ...answer, expired: true });
  expect(await mergedAt(slow.host).last('spec')).toEqual([fact]);
});

it('are unknown while the host never answered', async () => {
  for (const { host } of [hostOf(never), hostOf(() => Promise.resolve({ failure }))]) {
    expect(await mergedAt(host).read('spec')).toBe('unknown');
    expect(await mergedAt(host).last('spec')).toEqual([]);
  }

  const none = hostOf(() => Promise.resolve({ value: { changes: [], fork: false } }));
  expect(await mergedAt(none.host).read('spec')).toEqual([]);
});

it('are none without a host or a branch', async () => {
  const { host, asked } = hostOf(() => Promise.resolve(answer));

  for (const source of [
    mergedAt(host, { branchOf: () => Promise.reject(new Error('no checkout')) }),
    mergedAt(host, {
      host: () => Promise.resolve({ status: 'no-remote', capabilities: NO_CAPABILITIES }),
    }),
    mergedAt(host, { branchOf: () => Promise.resolve({}) }),
  ]) {
    expect(await source.read('spec')).toEqual([]);
    expect(await source.last('spec')).toEqual([]);
  }

  expect(asked).not.toHaveBeenCalled();
});

it('are unknown for a strict read when a remote is there that cannot be read', async () => {
  const { host } = hostOf(() => Promise.resolve(answer));
  const strict = { fresh: false, strict: true };
  const other = (status: 'unsupported' | 'unknown-host' | 'switched-off' | 'no-remote') =>
    mergedAt(host, { host: () => Promise.resolve({ status, capabilities: NO_CAPABILITIES }) });

  for (const source of [
    other('unsupported'),
    other('unknown-host'),
    other('switched-off'),
    mergedAt(host, { host: () => Promise.reject(new Error('no settings')) }),
    mergedAt(host, { branchOf: () => Promise.resolve({}) }),
  ]) {
    expect(await source.read('spec', strict)).toBe('unknown');
    // Update branch goes on with what Git knows.
    expect(await source.read('spec')).toEqual([]);
  }

  expect(await other('no-remote').read('spec', strict)).toEqual([]);
  expect(await mergedAt(host).read('spec', strict)).toEqual([fact]);
});
