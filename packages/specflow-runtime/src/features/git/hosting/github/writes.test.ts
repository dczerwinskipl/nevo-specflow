import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HostingRequest } from '../port';
import { gitHubProvider } from './provider';

const NOW = Date.parse('2026-12-26T18:10:00Z');
const TOKEN = 'token-nobody-may-see';
const on = (host: string): HostingRequest => ({
  repository: { host, path: 'team/app' },
  token: TOKEN,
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
    Promise.reject(Object.assign(new Error(`with ${TOKEN}`), { name })),
  );
const sentBody = (index = 0) =>
  JSON.parse(fetched.mock.calls[index]![1]!.body as string) as Record<string, unknown>;

const input = {
  branch: 'feature/a',
  base: 'main',
  title: 'feat: add a page',
  description: 'Text',
  draft: true,
};
const create = (host = 'github.com') => provider.create(on(host), input);

describe('creating a pull request', () => {
  it.each([
    ['github.com', 'https://api.github.com/repos/team/app/pulls'],
    ['nevo.ghe.com', 'https://api.nevo.ghe.com/repos/team/app/pulls'],
    ['git.example.com:8443', 'https://git.example.com:8443/api/v3/repos/team/app/pulls'],
  ])('is one request to the API of %s', async (host, address) => {
    // Its link is made here, not taken from the answer.
    answers(
      { number: 7, title: 'feat: a page', html_url: 'https://evil.example' },
      { status: 201 },
    );

    expect(await create(host)).toEqual({
      ok: true,
      value: {
        outcome: 'done',
        value: {
          number: 7,
          reference: '#7',
          title: 'feat: a page',
          url: `https://${host}/team/app/pull/7`,
        },
      },
    });
    expect(fetched).toHaveBeenCalledOnce();
    expect(fetched.mock.calls[0]![0]).toBe(address);
    expect(fetched.mock.calls[0]![1]).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(sentBody()).toEqual({
      title: 'feat: add a page',
      body: 'Text',
      head: 'feature/a',
      base: 'main',
      draft: true,
    });
  });

  it.each([
    [{ code: 'custom', message: 'A pull request already exists for team:feature/a.' }, 'exists'],
    [
      { code: 'custom', message: 'Draft pull requests are not supported in this repository.' },
      'drafts-not-supported',
    ],
    [{ code: 'custom', message: 'No commits between main and feature/a' }, 'nothing-new'],
    [{ field: 'base', code: 'invalid' }, 'base-not-found'],
    [{ field: 'head', code: 'invalid' }, 'branch-not-found'],
    [{ field: 'title', code: 'missing_field' }, 'refused'],
  ])('names the reason of a refusal: %j', async (error, reason) => {
    answers({ message: 'Validation Failed', errors: [error] }, { status: 422 });

    expect(await create()).toEqual({
      ok: true,
      value:
        reason === 'exists' ? { outcome: 'done', value: reason } : { outcome: 'refused', reason },
    });
  });

  it('says of an answer it cannot read that it was refused or, after 201, that it is unknown', async () => {
    answers({ errors: 'no list' }, { status: 422 });
    expect(await create()).toMatchObject({ value: { outcome: 'refused', reason: 'refused' } });
    answers({}, { status: 201 });
    expect(await create()).toEqual({ ok: true, value: { outcome: 'unknown' } });
  });

  it('is certain not to have happened when the login, a limit or a new address stopped it', async () => {
    const failures: unknown[] = [];
    for (const [status, headers] of [
      [401, {}],
      [403, {}],
      [404, {}],
      [301, { location: 'https://api.github.com/repositories/1/pulls' }],
      [307, {}],
      [429, { 'retry-after': '30' }],
    ] as const) {
      answers({ message: `with ${TOKEN}` }, { status, headers });
      failures.push(await create());
    }

    expect(failures).toEqual(
      [
        { kind: 'auth' },
        { kind: 'forbidden' },
        { kind: 'forbidden' },
        { kind: 'moved' },
        { kind: 'moved' },
        { kind: 'rate-limited', retryAt: NOW + 30_000 },
      ].map((failure) => ({ ok: false, failure })),
    );
  });

  it('is unknown without an answer and not sent again', async () => {
    breaks('TimeoutError');
    expect(await create()).toEqual({ ok: true, value: { outcome: 'unknown' } });
    breaks('TypeError');
    expect(await create()).toEqual({ ok: true, value: { outcome: 'unknown' } });
    answers({}, { status: 502 });
    expect(await create()).toEqual({ ok: true, value: { outcome: 'unknown' } });
    expect(fetched).toHaveBeenCalledTimes(3);
  });
});

describe('the template', () => {
  const templates = (...pullRequestTemplates: readonly object[]) =>
    answers({ data: { repository: { pullRequestTemplates } } });

  it('is the one GitHub itself starts with, as plain text', async () => {
    templates(
      { filename: 'release.md', body: 'Release' },
      { filename: 'pull_request_template.md', body: '## Summary\n\u202Etext' },
    );
    const { value } = (await provider.template(on('github.com'))) as { value: string };
    expect(value).toMatch(/^## Summary\n/u);
    expect(value).not.toContain('\u202E');
  });

  it('is none when the repository has only others or no text in it', async () => {
    const none = { ok: true, value: undefined };
    templates({ filename: 'release.md', body: 'Release' });
    expect(await provider.template(on('github.com'))).toEqual(none);
    templates({ filename: 'PULL_REQUEST_TEMPLATE.md', body: null });
    expect(await provider.template(on('github.com'))).toEqual(none);
    answers({ data: { repository: null } });
    expect(await provider.template(on('github.com'))).toEqual(none);
  });
});

describe('ending a draft', () => {
  const state = (fields: object = {}) =>
    answers({
      data: {
        repository: {
          pullRequest: {
            id: 'PR_1',
            state: 'OPEN',
            isDraft: true,
            isCrossRepository: false,
            headRefName: 'feature/a',
            ...fields,
          },
        },
      },
    });
  const ready = () => provider.markReady(on('github.com'), 7, 'feature/a');
  const done = { ok: true, value: { outcome: 'done', value: 'ready' } };

  it('is sent once, and not at all when it is no draft', async () => {
    state();
    answers({ data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } });
    expect(await ready()).toEqual(done);
    expect(sentBody(1)).toMatchObject({ variables: { id: 'PR_1' } });
    expect(sentBody(1).query).toContain('markPullRequestReadyForReview');

    state({ isDraft: false });
    expect(await ready()).toEqual(done);
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it('is only for an open one of this branch', async () => {
    state({ headRefName: 'feature/b' });
    expect(await ready()).toEqual({ ok: true, value: undefined });
    state({ isCrossRepository: true });
    expect(await ready()).toEqual({ ok: true, value: undefined });
    answers({ data: { repository: { pullRequest: null } }, errors: [{ type: 'NOT_FOUND' }] });
    expect(await ready()).toEqual({ ok: true, value: undefined });
    state({ state: 'MERGED' });
    expect(await ready()).toEqual({ ok: true, value: { outcome: 'refused', reason: 'not-open' } });
    expect(fetched).toHaveBeenCalledTimes(4);
  });

  it('looks at the draft when the answer is lost', async () => {
    state();
    breaks('TimeoutError');
    state({ isDraft: false });
    expect(await ready()).toEqual(done);

    state();
    breaks('TimeoutError');
    state();
    expect(await ready()).toEqual({ ok: true, value: { outcome: 'unknown' } });

    state();
    answers({ data: { markPullRequestReadyForReview: null }, errors: [{ message: 'No' }] });
    state();
    expect(await ready()).toEqual({ ok: true, value: { outcome: 'refused', reason: 'refused' } });
  });

  it('is certain not to have happened without the permission', async () => {
    state();
    answers({ data: null, errors: [{ type: 'FORBIDDEN' }] });
    expect(await ready()).toEqual({ ok: false, failure: { kind: 'forbidden' } });
    expect(fetched).toHaveBeenCalledTimes(2);
  });
});
