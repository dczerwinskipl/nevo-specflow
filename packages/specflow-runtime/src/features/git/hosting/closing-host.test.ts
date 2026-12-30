import { describe, expect, it, vi } from 'vitest';

import { closingHost } from './closing-host';
import type { HostedChangeRequest } from './port';
import type { HostedBranch, HostingRead } from './reads';
import { NO_CAPABILITIES } from './registry';
import type { ChangeRequestHost, ChangeRequestSource } from './source';

const HEAD = 'a'.repeat(40);
const capabilities = { changeRequests: true, boundMerge: true, mergedHeads: true };
const change = (fields: object = {}) =>
  ({
    number: 81,
    title: 'archive(spec): checkout',
    url: 'https://host.example/shop/pull/81',
    state: 'open',
    base: 'main',
    headCommit: HEAD,
    ci: { result: 'passed' },
    merge: {
      state: 'ready',
      via: 'merge',
      blockers: [],
      methods: [{ method: 'squash' }],
      defaultMethod: 'squash',
    },
    ...fields,
  }) as unknown as HostedChangeRequest;
const input = { number: 81, branch: 'specflow/archive', base: 'main', headCommit: HEAD };
const refused = { ok: true, value: { outcome: 'refused', reason: 'refused' } } as const;

/** No check at all, where the host surely requires none. */
const without = {
  ci: { result: 'not-started', required: false },
  needsNoChecks: true,
  merge: { ...change().merge, state: 'allowed-without-ci', ci: 'unfinished' },
};

/** The branch answers `read`; a merge looks at `now`, one after the other. */
async function setUp({
  read = { value: { changes: [change()], fork: false } },
  now = [change()],
  ...host
}: Partial<ChangeRequestHost> & {
  readonly read?: HostingRead<HostedBranch>;
  readonly now?: readonly HostedChangeRequest[];
} = {}) {
  const looks = [...now];
  const all = {
    status: 'ready',
    capabilities,
    repository: { host: 'host.example', path: 'team/shop' },
    ofBranch: vi.fn(() => Promise.resolve(read)),
    lastOfBranch: () => read,
    details: () =>
      Promise.resolve({ value: { change: looks.length > 1 ? looks.shift()! : looks[0]! } }),
    create: vi.fn(),
    merge: vi.fn(),
    ...host,
  };

  return {
    all,
    host: await closingHost(
      { host: () => Promise.resolve(all) } as unknown as ChangeRequestSource,
      { stepMs: 1, limitMs: 5, closedMs: 5 },
    ),
  };
}

const readOne = async (fields: object) => {
  const { host } = await setUp({ read: { value: { changes: [change(fields)], fork: false } } });
  const answer = await host.requests('specflow/archive');

  return answer.ok ? answer.value[0] : answer;
};

describe('what a closing reads', () => {
  it('is asked for now', async () => {
    const { host, all } = await setUp();

    expect(await host.requests('specflow/archive')).toEqual({
      ok: true,
      value: [
        {
          number: 81,
          url: 'https://host.example/shop/pull/81',
          state: 'open',
          base: 'main',
          headCommit: HEAD,
          ci: 'passed',
          merge: { state: 'ready', blockers: [] },
        },
      ],
    });
    expect(all.ofBranch).toHaveBeenCalledExactlyOnceWith('specflow/archive', { fresh: true });
  });

  it('counts checks that nobody requires', async () => {
    const unfinished = { state: 'allowed-without-ci', ci: 'unfinished', blockers: [] };

    expect(await readOne({ merge: unfinished })).toMatchObject({ ci: 'running' });
    expect(await readOne({ merge: { ...unfinished, ci: 'failed' } })).toMatchObject({
      ci: 'failed',
      merge: { state: 'other' },
    });
    // The required ones passed, and a person may merge it.
    expect(await readOne({ moreChecksMayCome: true })).toMatchObject({
      ci: 'running',
      merge: { state: 'ready' },
    });
    expect(await readOne({ ci: undefined })).not.toHaveProperty('ci');
  });

  it('knows an archive that needs no checks only where the host surely says so', async () => {
    expect(await readOne(without)).toMatchObject({
      ci: 'not-started',
      merge: { state: 'unchecked' },
    });
    for (const doubt of [
      { needsNoChecks: undefined },
      { merge: { ...without.merge, state: 'checking' } },
      { merge: { ...without.merge, state: 'not-permitted' } },
      { ci: { result: 'waiting', required: false } },
    ]) {
      expect(await readOne({ ...without, ...doubt })).not.toMatchObject({
        merge: { state: 'unchecked' },
      });
    }
  });

  it('knows what the host merges without being asked again', async () => {
    for (const state of ['queued', 'auto']) {
      expect(await readOne({ merge: { state, blockers: [] } })).toMatchObject({
        merge: { state: 'underway' },
      });
    }
  });

  it.each([
    ['no-credentials', 'signed-out'],
    ['auth', 'signed-out'],
    ['forbidden', 'no-access'],
    ['moved', 'no-access'],
    ['timeout', 'silent'],
  ] as const)('has no answer after %s, whatever was read before', async (kind, reason) => {
    const read = { value: { changes: [change()], fork: false }, failure: { kind } };
    const { host } = await setUp({ read });

    expect(await host.requests('specflow/archive')).toEqual({ ok: false, reason });
    expect(await host.merged(['feature/a'])).toEqual({ ok: false, reason });
  });

  it('passes on how long the host must not be asked', async () => {
    const retryAt = '2026-12-30T12:00:00.000Z';
    const { host } = await setUp({ read: { failure: { kind: 'rate-limited', retryAt } } });

    expect(await host.requests('specflow/archive')).toEqual({
      ok: false,
      reason: 'silent',
      retryAt,
    });
  });

  it('is nothing at a host SpecFlow cannot read', async () => {
    const source = {
      host: () => Promise.resolve({ status: 'unknown-host', capabilities: NO_CAPABILITIES }),
    } as unknown as ChangeRequestSource;

    expect((await closingHost(source)).capabilities).toEqual(NO_CAPABILITIES);
  });
});

describe('the change request of an archive', () => {
  it('is not opened from a fork, which would go to another repository', async () => {
    const { host, all } = await setUp({ read: { value: { changes: [], fork: true } } });

    expect(await host.create({ ...input, title: 't', description: 'd' })).toEqual(refused);
    expect(all.create).not.toHaveBeenCalled();
  });

  it('is opened ready for review', async () => {
    const create = vi.fn(() =>
      Promise.resolve({
        ok: true,
        value: { outcome: 'done', value: { number: 81, url: 'u', reference: '#81', title: 't' } },
      }),
    );
    const { host } = await setUp({ create } as unknown as Partial<ChangeRequestHost>);

    expect(await host.create({ branch: 'b', base: 'main', title: 't', description: 'd' })).toEqual({
      ok: true,
      value: { outcome: 'created', number: 81, url: 'u' },
    });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ draft: false }));
  });
});

describe('the merge of an archive', () => {
  const merging = (value: unknown) =>
    ({ merge: vi.fn(() => Promise.resolve(value)) }) as unknown as Partial<ChangeRequestHost>;

  it('is bound to the commit, in the way the host offers first', async () => {
    const parts = merging({ ok: true, value: { outcome: 'done', value: { state: 'merged' } } });
    const { host } = await setUp({ ...parts, now: [change(), change({ state: 'merged' })] });

    expect(await host.merge(input)).toEqual({ ok: true, value: { outcome: 'merged' } });
    expect(parts.merge).toHaveBeenCalledExactlyOnceWith({
      number: 81,
      headCommit: HEAD,
      via: 'merge',
      method: 'squash',
      commitTitle: 'archive(spec): checkout (#81)',
      commitBody: '',
    });
  });

  it('is refused only when nothing runs at the host', async () => {
    const parts = merging(refused);
    const newer = change({ headCommit: 'b'.repeat(40) });
    const asked = async (...now: HostedChangeRequest[]) =>
      (await setUp({ ...parts, now })).host.merge(input);

    expect(await asked(change())).toEqual(refused);
    expect(await asked(newer)).toEqual({
      ok: true,
      value: { outcome: 'refused', reason: 'new-commits' },
    });
    // It can be called closed while a merge of it runs.
    expect(await asked(change(), change({ state: 'closed' }))).toEqual({
      ok: true,
      value: { outcome: 'unknown' },
    });
  });

  it('goes without checks only when it was asked for, and only while there is none', async () => {
    const parts = merging({ ok: true, value: { outcome: 'done', value: { state: 'merged' } } });
    const answers = async (withoutChecks: boolean, now: object) => {
      const { host } = await setUp({ ...parts, now: [change({ ...without, ...now })] });

      return host.merge({ ...input, withoutChecks });
    };

    const stale = { ok: true, value: { outcome: 'stale' } };
    const { merge } = without;
    for (const appeared of [
      { ci: { result: 'running', required: false } },
      { ci: { result: 'waiting', required: false } },
      { ci: { result: 'passed', required: false }, merge: { ...merge, state: 'ready' } },
      // A required one, for which the host does not say more, and checks that cannot be read.
      { ci: { result: 'not-started', required: true }, merge: undefined },
      { ci: undefined, needsNoChecks: undefined, merge: { ...merge, ci: undefined } },
      { merge: { ...merge, state: 'blocked' } },
    ]) {
      expect(await answers(true, appeared)).toEqual(stale);
    }

    expect(await answers(true, { headCommit: 'b'.repeat(40) })).toMatchObject({
      value: { reason: 'new-commits' },
    });
    expect(await answers(true, { merge: { ...merge, state: 'checking' } })).toMatchObject({
      ok: false,
    });
    expect(await answers(false, {})).toMatchObject({ value: { outcome: 'refused' } });
    expect(parts.merge).not.toHaveBeenCalled();

    expect(await answers(true, {})).toEqual({ ok: true, value: { outcome: 'merged' } });
    expect(parts.merge).toHaveBeenCalledOnce();
  });

  it('is not sent without checks after a read that failed', async () => {
    const parts = merging(refused);
    const details = (() =>
      Promise.resolve({
        value: { change: change(without) },
        failure: { kind: 'timeout' },
      })) as unknown as ChangeRequestHost['details'];
    const { host } = await setUp({ ...parts, details });

    expect(await host.merge({ ...input, withoutChecks: true })).toEqual({
      ok: false,
      reason: 'silent',
    });
    expect(parts.merge).not.toHaveBeenCalled();
  });

  it('does not wait for the end of a long one', async () => {
    const running = { ok: true, value: { outcome: 'done', value: { state: 'running', id: '1' } } };
    const { host } = await setUp({
      ...merging(running),
      mergeResult: (() => Promise.resolve(running)) as unknown as ChangeRequestHost['mergeResult'],
    });

    expect(await host.merge(input)).toEqual({ ok: true, value: { outcome: 'unknown' } });
  });

  it('was surely not sent when the host still works it out', async () => {
    const parts = merging(refused);
    const now = [change({ merge: { state: 'checking', via: 'merge', methods: [], blockers: [] } })];

    expect(await (await setUp({ ...parts, now })).host.merge(input)).toEqual({
      ok: false,
      reason: 'silent',
    });
    expect(parts.merge).not.toHaveBeenCalled();
  });
});
