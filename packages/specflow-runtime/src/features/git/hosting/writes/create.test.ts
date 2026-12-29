import { expect, it, vi } from 'vitest';

import type { HostedChangeRequest } from '../port';
import type { HostedBranch, HostingRead } from '../reads';
import type { ChangeRequestHost, ChangeRequestSource } from '../source';
import { createChangeRequest, RefusedAfterPushError } from './create';

const input = {
  branch: 'feature/a',
  head: 'a'.repeat(40),
  base: 'main',
  push: 'commits',
  title: 'feat: a page',
  description: 'Text',
  draft: false,
} as const;
const change = (number: number, state: HostedChangeRequest['state'] = 'open') =>
  ({
    number,
    reference: `#${String(number)}`,
    title: 'feat: a page',
    url: `https://github.com/team/app/pull/${String(number)}`,
    state,
    branch: 'feature/a',
    base: 'main',
    headCommit: 'c'.repeat(40),
    ...(state === 'merged' ? { mergeCommit: 'd'.repeat(40) } : {}),
  }) as HostedChangeRequest;
const shown = (number: number) => ({
  number,
  reference: `#${String(number)}`,
  title: 'feat: a page',
  url: `https://github.com/team/app/pull/${String(number)}`,
});
const has = (...changes: readonly HostedChangeRequest[]): HostingRead<HostedBranch> => ({
  value: { changes, fork: false },
});
const failure = { kind: 'timeout' } as const;

/** Each look at the host answers the next of `looks`, the last one again and again. */
function setUp(
  looks: readonly HostingRead<HostedBranch>[],
  {
    pushed = false,
    sent,
    path = 'team/app',
  }: { pushed?: boolean; sent?: ChangeRequestHost['create']; path?: string } = {},
) {
  const rest = [...looks];
  const look = vi.fn<ChangeRequestHost['ofBranch']>(() =>
    Promise.resolve(rest.length > 1 ? rest.shift()! : rest[0]!),
  );
  const send = vi.fn<ChangeRequestHost['create']>(
    sent ?? (() => Promise.resolve({ ok: true, value: { outcome: 'done', value: shown(7) } })),
  );
  const publish = vi.fn<ChangeRequestSource['publish']>((_publication, onPush) => {
    if (pushed) {
      onPush?.();
    }

    return Promise.resolve({ pushed });
  });
  const enter = vi.fn<Parameters<typeof createChangeRequest>[4]>();
  const creatable = vi.fn<ChangeRequestSource['creatable']>(() => Promise.resolve('available'));
  const fetch = vi.fn<ChangeRequestSource['fetch']>(() => Promise.resolve(undefined));
  const create = () =>
    createChangeRequest(
      { publish, fetch, creatable } as unknown as ChangeRequestSource,
      {
        repository: { host: 'github.com', path },
        ofBranch: look,
        create: send,
      } as unknown as ChangeRequestHost,
      'spec',
      input,
      enter,
      1,
    );

  return { create, look, send, publish, fetch, creatable, stages: () => enter.mock.calls.flat() };
}

const lost: ChangeRequestHost['create'] = () =>
  Promise.resolve({ ok: true, value: { outcome: 'unknown' } });

it('pushes what the user saw and creates one', async () => {
  const { create, look, send, publish } = setUp([has(change(3, 'merged'))], { pushed: true });

  expect(await create()).toEqual({ result: 'created', pushed: true, changeRequest: shown(7) });
  expect(look).toHaveBeenCalledWith('feature/a', { fresh: true });
  expect(publish).toHaveBeenCalledExactlyOnceWith(
    {
      specId: 'spec',
      branch: 'feature/a',
      head: input.head,
      base: 'main',
      push: 'commits',
      merged: [
        { reference: '#3', headCommit: 'c'.repeat(40), mergeCommit: 'd'.repeat(40), base: 'main' },
      ],
    },
    expect.any(Function),
  );
  expect(send).toHaveBeenCalledExactlyOnceWith({
    branch: 'feature/a',
    base: 'main',
    title: 'feat: a page',
    description: 'Text',
    draft: false,
  });
});

it('creates none beside an open one, also one that came during the push or that only the host sees', async () => {
  const before = setUp([has(change(3))]);
  expect(await before.create()).toEqual({
    result: 'exists',
    pushed: false,
    changeRequest: shown(3),
  });
  expect(before.publish).not.toHaveBeenCalled();
  expect(before.send).not.toHaveBeenCalled();

  const during = setUp([has(), has(change(4))], { pushed: true });
  expect(await during.create()).toEqual({
    result: 'exists',
    pushed: true,
    changeRequest: shown(4),
  });
  expect(during.send).not.toHaveBeenCalled();

  const sent: ChangeRequestHost['create'] = () =>
    Promise.resolve({ ok: true, value: { outcome: 'done', value: 'exists' } });
  expect(await setUp([has(), has(change(5))], { sent }).create()).toEqual({
    result: 'exists',
    pushed: false,
    changeRequest: shown(5),
  });
  expect(await setUp([has(), { failure }], { sent }).create()).toEqual({
    result: 'exists',
    pushed: false,
  });
});

it('names each stage it comes to, the push only when there is one', async () => {
  const withPush = setUp([has()], { pushed: true });
  await withPush.create();
  expect(withPush.stages()).toEqual(['pushing', 'creating']);

  const without = setUp([has()]);
  await without.create();
  expect(without.stages()).toEqual(['creating']);

  const open = setUp([has(change(3))]);
  await open.create();
  expect(open.stages()).toEqual([]);
});

it('takes only an open one into the same base for the one that is there', async () => {
  const others = [
    { ...change(9), base: 'release/1' },
    change(8, 'closed'),
    change(6, 'merged'),
  ] as const;
  // The host allows one for each base.
  const { create, send } = setUp([has(...others)], { pushed: true });
  expect(await create()).toMatchObject({ result: 'created', changeRequest: shown(7) });
  expect(send).toHaveBeenCalledOnce();

  // It says itself that there is one: not which, and the look after it must not name another.
  const exists: ChangeRequestHost['create'] = () =>
    Promise.resolve({ ok: true, value: { outcome: 'done', value: 'exists' } });
  expect(await setUp([has(...others)], { sent: exists }).create()).toEqual({
    result: 'exists',
    pushed: false,
  });
  expect(
    await setUp([has(...others), has(...others, change(5))], { sent: exists }).create(),
  ).toMatchObject({ result: 'exists', changeRequest: shown(5) });

  // Nor after a lost answer, also when they came during the push.
  const during = setUp([has(), has(...others), has(...others)], { pushed: true, sent: lost });
  expect(await during.create()).toEqual({ result: 'unknown', pushed: true });
  const later = setUp([has(), has({ ...change(9), base: 'release/1' })], { sent: lost });
  expect(await later.create()).toEqual({ result: 'unknown', pushed: false });
});

it('sends nothing after a look that failed, and says what a push has sent already', async () => {
  const first = setUp([{ ...has(change(3)), failure }]);
  expect(await first.create()).toEqual({
    result: 'not-created',
    pushed: false,
    reason: 'host-failure',
    failure,
  });
  expect(first.publish).not.toHaveBeenCalled();

  const second = setUp([has(), { failure }], { pushed: true });
  expect(await second.create()).toMatchObject({ result: 'not-created', pushed: true, failure });
  expect(second.send).not.toHaveBeenCalled();
});

it('creates none when the push is refused, or from a fork', async () => {
  const refused = setUp([has()]);
  refused.publish.mockRejectedValue(new Error('refused'));
  await expect(refused.create()).rejects.toThrow('refused');
  expect(refused.send).not.toHaveBeenCalled();
  // The branch is free again.
  await expect(refused.create()).rejects.toThrow('refused');

  const fork = setUp([{ value: { changes: [], fork: true } }]);
  await expect(fork.create()).rejects.toMatchObject({
    code: 'CHANGE_REQUEST_UNAVAILABLE',
    reason: 'fork',
  });
  expect(fork.publish).not.toHaveBeenCalled();
});

it('pushes nothing to a repository that has moved', async () => {
  const { create, send, publish } = setUp([{ value: { changes: [], fork: false, moved: true } }]);
  expect(await create()).toEqual({
    result: 'not-created',
    pushed: false,
    reason: 'host-failure',
    failure: { kind: 'moved' },
  });
  expect(publish).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it('creates none when the host has other commits of the branch than the user saw', async () => {
  const at = (head: string) => ({ value: { changes: [], fork: false, head } });
  const moved = setUp([at('e'.repeat(40))]);
  await expect(moved.create()).rejects.toMatchObject({ code: 'CHANGE_REQUEST_STALE' });
  // The next form is about the branch as it is there.
  expect(moved.fetch).toHaveBeenCalledOnce();
  expect(moved.send).not.toHaveBeenCalled();

  // Somebody added a commit there: this one has to come here before a form makes sense.
  const behind = setUp([at('e'.repeat(40))]);
  behind.creatable.mockResolvedValue('pull-first');
  await expect(behind.create()).rejects.toMatchObject({
    code: 'CHANGE_REQUEST_UNAVAILABLE',
    reason: 'pull-first',
  });
  expect(behind.send).not.toHaveBeenCalled();

  expect(await setUp([at(input.head)]).create()).toMatchObject({ result: 'created' });
  // Before a push it has an older one.
  const pushed = setUp([at('e'.repeat(40))], { pushed: true });
  expect(await pushed.create()).toMatchObject({ result: 'created', pushed: true });
});

it('creates none after its push when the host has a commit that nobody was shown', async () => {
  const at = (head?: string) => ({
    value: { changes: [], fork: false, ...(head ? { head } : {}) },
  });
  const old = at('e'.repeat(40));
  const other = at('f'.repeat(40));
  for (const before of [old, at()]) {
    const stale = setUp([before, other], { pushed: true });
    const refused = stale.create();
    await expect(refused).rejects.toThrow(RefusedAfterPushError);
    await expect(refused).rejects.toMatchObject({ cause: { code: 'CHANGE_REQUEST_STALE' } });
    expect(stale.fetch).toHaveBeenCalledOnce();
    expect(stale.send).not.toHaveBeenCalled();

    const behind = setUp([before, other], { pushed: true });
    behind.creatable.mockResolvedValue('pull-first');
    await expect(behind.create()).rejects.toMatchObject({ cause: { reason: 'pull-first' } });
    expect(behind.send).not.toHaveBeenCalled();

    // The host can need a moment to report what was pushed.
    for (const after of [at(input.head), before]) {
      const { create } = setUp([before, after], { pushed: true });
      expect(await create()).toMatchObject({ result: 'created', pushed: true });
    }
  }
});

it('says that the remote cannot be fetched, not that the form is old', async () => {
  const { create, send, fetch } = setUp([
    { value: { changes: [], fork: false, head: 'e'.repeat(40) } },
  ]);
  const auth = { kind: 'auth', detail: 'Permission denied' } as const;
  fetch.mockResolvedValue(auth);
  await expect(create()).rejects.toMatchObject({
    code: 'PUSH_FAILED',
    details: { failure: auth },
  });
  expect(send).not.toHaveBeenCalled();
});

it('fetches when the host does not have the branch, so that the next form offers the push', async () => {
  const { create, fetch } = setUp([has()], {
    sent: () =>
      Promise.resolve({ ok: true, value: { outcome: 'refused', reason: 'branch-not-found' } }),
  });
  const answer = { result: 'not-created', pushed: false, reason: 'branch-not-found' };
  expect(await create()).toEqual(answer);
  expect(fetch).toHaveBeenCalledOnce();
  fetch.mockRejectedValue(new Error('no repository'));
  expect(await create()).toEqual(answer);
});

it('creates it at the second request when the first one only pushed', async () => {
  const { create, send, publish } = setUp([has()], { pushed: true });
  send.mockResolvedValueOnce({ ok: false, failure: { kind: 'forbidden' } });
  expect(await create()).toEqual({
    result: 'not-created',
    pushed: true,
    reason: 'host-failure',
    failure: { kind: 'forbidden' },
  });

  send.mockResolvedValueOnce({
    ok: true,
    value: { outcome: 'refused', reason: 'drafts-not-supported' },
  });
  publish.mockResolvedValue({ pushed: false });
  expect(await create()).toEqual({
    result: 'not-created',
    pushed: false,
    reason: 'drafts-not-supported',
  });
  expect(await create()).toMatchObject({ result: 'created', pushed: false });
});

it('looks for a new one after a lost answer and never sends it again', async () => {
  const closed = change(3, 'closed');
  const found = setUp([has(closed), has(closed), has(change(7), closed)], { sent: lost });
  expect(await found.create()).toEqual({
    result: 'created',
    pushed: false,
    changeRequest: shown(7),
  });
  expect(found.send).toHaveBeenCalledOnce();

  const absent = setUp([has(closed)], { sent: lost });
  expect(await absent.create()).toEqual({ result: 'unknown', pushed: false });
  expect(absent.send).toHaveBeenCalledOnce();

  expect(await setUp([has(), { failure }], { sent: lost }).create()).toEqual({
    result: 'unknown',
    pushed: false,
  });
});

it('refuses a second request while the first one runs', async () => {
  let answer: (() => void) | undefined;
  const { create, send } = setUp([has()], {
    sent: () =>
      new Promise((resolve) => {
        answer = () => {
          resolve({ ok: true, value: { outcome: 'done', value: shown(7) } });
        };
      }),
  });
  const first = create();
  await expect(create()).rejects.toMatchObject({ code: 'CHANGE_REQUEST_BUSY' });
  // A branch of the same name in another repository has nothing to do with it.
  const other = setUp([has()], { path: 'team/other' });
  expect(await other.create()).toMatchObject({ result: 'created' });
  await vi.waitFor(() => {
    expect(answer).toBeDefined();
  });
  answer!();
  expect(await first).toMatchObject({ result: 'created' });
  expect(send).toHaveBeenCalledOnce();
});
