import type { MergeChangeRequestRequest, MergeState } from '@nevo/specflow-contracts/specs';
import { describe, expect, it, vi } from 'vitest';

import type { HostedChangeRequest, HostedDetails, HostedMerge } from '../port';
import type { HostAnswer, HostingRead } from '../reads';
import type { ChangeRequestHost } from '../source';
import { mergeChangeRequest, refusalOf } from './merge';

const HEAD = 'a'.repeat(40);
const input: MergeChangeRequestRequest = {
  headCommit: HEAD,
  base: 'main',
  via: 'merge',
  method: 'squash',
  commitTitle: 'feat: a page (#7)',
  commitBody: 'Why',
};

const change = (
  merge: Partial<MergeState> | 'none' = {},
  fields: Partial<HostedChangeRequest> = {},
) =>
  ({
    number: 7,
    state: 'open',
    base: 'main',
    branch: 'feature/a',
    headCommit: HEAD,
    ...(merge !== 'none'
      ? {
          merge: {
            state: 'ready',
            via: 'merge',
            blockers: [],
            methods: [{ method: 'squash' }, { method: 'rebase' }],
            ...merge,
          },
        }
      : {}),
    ...fields,
  }) as HostedChangeRequest;

const merged = change('none', { state: 'merged' });
const failure = { kind: 'timeout' } as const;
const failed = { failure } as const;
const done = (value: HostedMerge) => ({ ok: true, value: { outcome: 'done', value } }) as const;
const running = done({ state: 'running', id: 'id-1' });
const refused = { ok: true, value: { outcome: 'refused', reason: 'refused' } } as const;
const unknown = { ok: true, value: { outcome: 'unknown' } } as const;

type Looked = HostedChangeRequest | typeof failed | undefined;
type Sent = Awaited<ReturnType<ChangeRequestHost['merge']>>;

/** Each look and each question for the result gets the next answer, the last one again and again. */
function setUp({
  looks,
  sent = done({ state: 'merged' }),
  results = [running],
  limitMs = 1_000,
  closedMs = 5,
  repository = { host: 'github.com', path: 'team/app' },
}: {
  readonly looks: readonly Looked[];
  readonly sent?: Sent;
  readonly results?: readonly Sent[];
  readonly limitMs?: number;
  readonly closedMs?: number;
  readonly repository?: ChangeRequestHost['repository'];
}) {
  const next = <T>(all: readonly T[]) => {
    const rest = [...all];

    return () => (rest.length > 1 ? rest.shift()! : rest[0]!);
  };

  const look = next(looks);
  const result = next(results);
  const details = vi.fn<ChangeRequestHost['details']>(() => {
    const found = look();

    return Promise.resolve<HostingRead<HostedDetails | undefined>>(
      found === undefined ? {} : 'failure' in found ? found : { value: { change: found } },
    );
  });
  const merge = vi.fn<ChangeRequestHost['merge']>(() => Promise.resolve(sent));
  const mergeResult = vi.fn<ChangeRequestHost['mergeResult']>(() =>
    Promise.resolve<HostAnswer<never> | Sent>(result() as HostAnswer<never>),
  );
  const run = (request = input) =>
    mergeChangeRequest(
      { repository, details, merge, mergeResult } as unknown as ChangeRequestHost,
      'feature/a',
      7,
      request,
      { stepMs: 1, limitMs, closedMs },
    );

  return { run, details, merge, mergeResult };
}

describe('what is not merged as the user confirmed it', () => {
  it.each<[string, HostedChangeRequest, object, string | undefined]>([
    ['nothing changed', change(), {}, undefined],
    ['closed', change('none', { state: 'closed' }), {}, 'not-open'],
    ['another commit', change({}, { headCommit: 'b'.repeat(40) }), {}, 'new-commits'],
    ['another base branch', change({}, { base: 'release/1' }), {}, 'changed'],
    [
      'a method that is not allowed now',
      change({ methods: [{ method: 'rebase' }] }),
      {},
      'changed',
    ],
    ['a queue the user did not see', change({ via: 'queue', methods: [] }), {}, 'changed'],
    ['no reason but required CI', change('none'), {}, 'blocked'],
    ['blocked', change({ state: 'blocked' }), { withoutCi: 'failed' }, 'blocked'],
    ['auto-merge', change({ state: 'auto' }), {}, 'blocked'],
    ['a stack', change({ state: 'stacked' }), {}, 'blocked'],
    ['an account without the right', change({ state: 'not-permitted' }), {}, 'blocked'],
    ['still worked out', change({ state: 'checking' }), {}, 'checking'],
    [
      'CI failed, not confirmed',
      change({ state: 'allowed-without-ci', ci: 'failed' }),
      {},
      'ci-changed',
    ],
    [
      'CI failed, unfinished was confirmed',
      change({ state: 'allowed-without-ci', ci: 'failed' }),
      { withoutCi: 'unfinished' },
      'ci-changed',
    ],
    [
      'CI failed, as confirmed',
      change({ state: 'allowed-without-ci', ci: 'failed' }),
      { withoutCi: 'failed' },
      undefined,
    ],
    [
      'no check came and none is required, which counts only for an archive',
      change(
        { state: 'allowed-without-ci', ci: 'unfinished' },
        {
          ci: { result: 'not-started', required: false, passed: 0, total: 0 },
          needsNoChecks: true,
        },
      ),
      {},
      'ci-changed',
    ],
    ['CI cannot be read', change({ state: 'allowed-without-ci' }), {}, 'ci-changed'],
    [
      'CI cannot be read, as confirmed',
      change({ state: 'allowed-without-ci' }),
      { withoutCi: 'unknown' },
      undefined,
    ],
    ['CI passed meanwhile', change(), { withoutCi: 'unfinished' }, undefined],
  ])('%s', (_, now, fields, reason) => {
    expect(refusalOf(now, { ...input, ...fields })).toBe(reason);
  });

  it('is told with how it is now, and nothing is sent', async () => {
    const { run, details, merge } = setUp({
      looks: [change({ state: 'blocked', blockers: [{ kind: 'conflict' }] })],
    });
    const answer = await run();

    expect(answer).toMatchObject({
      result: 'not-merged',
      reason: 'blocked',
      changeRequest: { number: 7, merge: { blockers: [{ kind: 'conflict' }] } },
    });
    // Only what the contract has.
    expect(answer).not.toHaveProperty('changeRequest.baseCommit');
    expect(details).toHaveBeenCalledExactlyOnceWith(7, 'feature/a', { fresh: true });
    expect(merge).not.toHaveBeenCalled();
  });

  it('is decided when the host has worked it out', async () => {
    const checking = change({ state: 'checking' });
    const soon = setUp({ looks: [checking, checking, change()] });
    expect(await soon.run()).toEqual({ result: 'merged' });

    const never = setUp({ looks: [checking] });
    expect(await never.run()).toMatchObject({ result: 'not-merged', reason: 'checking' });
    expect(never.details).toHaveBeenCalledTimes(4);
  });

  it('is not sent after a read that failed, or of another branch', async () => {
    const down = setUp({ looks: [failed] });
    expect(await down.run()).toEqual({ result: 'not-merged', reason: 'host-failure', failure });
    expect(down.merge).not.toHaveBeenCalled();
    expect(await setUp({ looks: [undefined] }).run()).toBeUndefined();
  });
});

describe('a merge', () => {
  it('sends the commit and the title the user saw, once', async () => {
    const { run, merge } = setUp({ looks: [change()] });

    expect(await run()).toEqual({ result: 'merged' });
    expect(merge).toHaveBeenCalledExactlyOnceWith({
      number: 7,
      headCommit: HEAD,
      via: 'merge',
      method: 'squash',
      commitTitle: 'feat: a page (#7)',
      commitBody: 'Why',
    });
  });

  it('is not sent when it is merged or in the queue already', async () => {
    for (const [now, result] of [
      [merged, 'merged'],
      [change({ state: 'queued' }), 'queued'],
    ] as const) {
      const { run, merge } = setUp({ looks: [now] });
      expect(await run()).toEqual({ result });
      expect(merge).not.toHaveBeenCalled();
    }
  });

  it('names the commit when another one was merged', async () => {
    const other = change('none', { state: 'merged', headCommit: 'b'.repeat(40) });
    const result = { result: 'merged', headCommit: 'b'.repeat(40) };
    expect(await setUp({ looks: [other] }).run()).toEqual(result);
    // Merged by somebody between the look and the request, or after a lost answer.
    expect(await setUp({ looks: [change(), other] }).run()).toEqual(result);
    expect(await setUp({ looks: [change(), other], sent: unknown }).run()).toEqual(result);
  });

  it('is merged when the host said so, also when the next look is older', async () => {
    const queued = change({ state: 'queued' });
    expect(await setUp({ looks: [change(), queued] }).run()).toEqual({ result: 'merged' });
  });

  it('is merged only when the host says so', async () => {
    const { run, mergeResult } = setUp({
      looks: [change()],
      sent: running,
      results: [running, running, done({ state: 'merged' })],
    });

    expect(await run()).toEqual({ result: 'merged' });
    expect(mergeResult).toHaveBeenCalledTimes(3);
    expect(
      await setUp({
        looks: [change()],
        sent: running,
        results: [done({ state: 'queued' })],
      }).run(),
    ).toEqual({ result: 'queued' });
  });

  it('names the reason of a refusal when the pull request has it', async () => {
    const behind = change({ state: 'blocked', blockers: [{ kind: 'behind' }] });
    expect(await setUp({ looks: [change(), behind], sent: refused }).run()).toMatchObject({
      reason: 'blocked',
      changeRequest: { merge: { blockers: [{ kind: 'behind' }] } },
    });
    const later = setUp({
      looks: [change(), change({}, { headCommit: 'b'.repeat(40) })],
      sent: running,
      results: [refused],
    });
    expect(await later.run()).toMatchObject({ result: 'not-merged', reason: 'new-commits' });
    expect(await setUp({ looks: [change()], sent: refused }).run()).toMatchObject({
      result: 'not-merged',
      reason: 'refused',
      changeRequest: { number: 7 },
    });
    expect(await setUp({ looks: [change(), failed], sent: refused }).run()).toEqual({
      result: 'not-merged',
      reason: 'refused',
    });
    expect(
      await setUp({ looks: [change()], sent: { ok: false, failure: { kind: 'forbidden' } } }).run(),
    ).toEqual({ result: 'not-merged', reason: 'host-failure', failure: { kind: 'forbidden' } });
  });

  it('tells of another one that runs', async () => {
    const sent = done({ state: 'other', method: 'rebase' });
    expect(await setUp({ looks: [change()], sent }).run()).toEqual({
      result: 'other-merge',
      method: 'rebase',
    });
  });

  it('is watched after a lost answer and never sent again', async () => {
    const found = setUp({ looks: [change(), change(), failed, merged], sent: unknown });
    expect(await found.run()).toEqual({ result: 'merged' });
    expect(found.merge).toHaveBeenCalledOnce();
    expect(found.mergeResult).not.toHaveBeenCalled();

    const closed = change('none', { state: 'closed' });
    expect(await setUp({ looks: [change(), closed], sent: unknown }).run()).toMatchObject({
      result: 'not-merged',
      reason: 'not-open',
    });
  });

  it('goes on while the host calls it closed for a moment', async () => {
    const closed = change('none', { state: 'closed' });
    for (const asked of [
      { sent: unknown },
      // The host has named the merge, and its result cannot be read.
      { sent: running, results: [{ ok: false, failure } as const] },
    ]) {
      const soon = setUp({
        looks: [change(), closed, closed, failed, merged],
        closedMs: 1_000,
        ...asked,
      });
      expect(await soon.run()).toEqual({ result: 'merged' });

      const never = setUp({ looks: [change(), closed], limitMs: 20, closedMs: 1_000, ...asked });
      expect(await never.run()).toMatchObject({ result: 'not-merged', reason: 'not-open' });
      expect(never.merge).toHaveBeenCalledOnce();
    }
  });

  it('is not confirmed when it stays open, and unknown when the host is silent', async () => {
    for (const sent of [unknown, running]) {
      const open = setUp({ looks: [change()], sent, limitMs: 20 });
      expect(await open.run()).toEqual({ result: 'not-confirmed' });
      expect(open.merge).toHaveBeenCalledOnce();
      expect(await setUp({ looks: [change(), failed], sent, limitMs: 20 }).run()).toEqual({
        result: 'unknown',
      });
    }

    // The id is forgotten or cannot be read: the pull request tells.
    const forgotten = setUp({
      looks: [change(), merged],
      sent: running,
      results: [{ ok: false, failure }],
    });
    expect(await forgotten.run()).toEqual({ result: 'merged' });
  });

  it('does not wait for the same number in another repository', async () => {
    const start = (host: string, path: string) =>
      setUp({
        looks: [change()],
        sent: running,
        results: [running, done({ state: 'merged' })],
        repository: { host, path },
      }).run();
    const first = start('github.com', 'team/app');
    const others = [
      start('github.com', 'team/other'),
      start('github.com', 'other/app'),
      start('git.example.com', 'team/app'),
    ];
    await expect(start('github.com', 'team/app')).rejects.toThrow();
    await expect(start('github.com', 'Team/App')).rejects.toThrow();
    expect(await Promise.all([first, ...others])).toEqual(Array(4).fill({ result: 'merged' }));
  });

  it('runs once at a time', async () => {
    const { run, merge } = setUp({
      looks: [change()],
      sent: running,
      results: [running, done({ state: 'merged' })],
    });
    const first = run();
    await expect(run()).rejects.toThrow();
    expect(await first).toEqual({ result: 'merged' });
    expect(merge).toHaveBeenCalledOnce();
    expect(await setUp({ looks: [merged] }).run()).toEqual({ result: 'merged' });
  });
});
