import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HostingRequest } from '../port';
import { gitHubProvider } from './provider';

const NOW = Date.parse('2026-12-30T09:00:00Z');
const HEAD = 'a'.repeat(40);
const on = (host = 'github.com', path = 'team/app'): HostingRequest => ({
  repository: { host, path },
  token: 'token-nobody-may-see',
});
const provider = gitHubProvider(() => NOW);
const fetched = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetched.mockReset();
});

const answers = (body: object, init: ResponseInit = {}) =>
  fetched.mockImplementationOnce(() => Promise.resolve(Response.json(body, init)));
const breaks = (name: 'TimeoutError' | 'TypeError') =>
  fetched.mockImplementationOnce(() =>
    Promise.reject(Object.assign(new Error('no answer'), { name })),
  );
/** What the read before or after the write says. */
const is = (state: 'OPEN' | 'CLOSED' | 'MERGED', headRefOid = HEAD) =>
  answers({ data: { repository: { pullRequest: { state, headRefOid } } } });
/** The answer to the write, as recorded: a merged one is `closed` too. */
const closes = (merged = false) =>
  answers({ number: 7, state: 'closed', merged, head: { sha: HEAD } });

const close = (request = on()) => provider.close(request, 7, HEAD);
const done = (value: string) => ({ ok: true, value: { outcome: 'done', value } });
const unknown = { ok: true, value: { outcome: 'unknown' } };

describe('closing a pull request', () => {
  it.each([
    ['github.com', 'https://api.github.com/repos/team/app/pulls/7'],
    ['git.example.com', 'https://git.example.com/api/v3/repos/team/app/pulls/7'],
  ])('is one write to the API of %s', async (host, address) => {
    is('OPEN');
    closes();

    expect(await close(on(host))).toEqual(done('closed'));
    expect(fetched).toHaveBeenCalledTimes(2);
    const [url, init] = fetched.mock.lastCall!;
    expect([url, init!.method, init!.body]).toEqual([address, 'PATCH', '{"state":"closed"}']);
  });

  it.each([
    ['closed', 'CLOSED', HEAD],
    ['merged', 'MERGED', 'b'.repeat(40)],
    ['other-commit', 'OPEN', 'b'.repeat(40)],
  ] as const)('writes nothing when it is %s', async (result, state, head) => {
    is(state, head);

    expect(await close()).toEqual(done(result));
    expect(fetched).toHaveBeenCalledOnce();
  });

  it('says that it was merged between the read and the write', async () => {
    is('OPEN');
    closes(true);

    expect(await close()).toEqual(done('merged'));
  });

  it.each([
    ['TimeoutError', 'CLOSED', done('closed')],
    ['TypeError', 'MERGED', done('merged')],
    ['TimeoutError', 'OPEN', unknown],
  ] as const)('reads after a lost answer (%s, then %s)', async (error, state, result) => {
    is('OPEN');
    breaks(error);
    is(state);

    expect(await close()).toEqual(result);
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it('is unknown when the read after a lost answer fails too, and is not sent again', async () => {
    is('OPEN');
    answers({}, { status: 502 });
    breaks('TimeoutError');

    expect(await close()).toEqual(unknown);
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it('is certain not to have happened when GitHub refuses, or cannot be read before', async () => {
    is('OPEN');
    answers({ message: 'Validation Failed' }, { status: 422 });
    expect(await close()).toEqual({ ok: true, value: { outcome: 'refused', reason: 'refused' } });

    is('OPEN');
    answers({}, { status: 403 });
    expect(await close()).toEqual({ ok: false, failure: { kind: 'forbidden' } });

    fetched.mockClear();
    breaks('TimeoutError');
    expect(await close()).toEqual({ ok: false, failure: { kind: 'timeout' } });
    expect(fetched).toHaveBeenCalledOnce();
  });

  it('knows none with another number, and no repository in a group', async () => {
    answers({ data: { repository: { pullRequest: null } }, errors: [{ type: 'NOT_FOUND' }] });
    expect(await close()).toEqual({ ok: true, value: undefined });
    expect(await close(on('github.com', 'group/team/app'))).toEqual({
      ok: false,
      failure: { kind: 'not-found' },
    });
    expect(fetched).toHaveBeenCalledOnce();
  });
});
