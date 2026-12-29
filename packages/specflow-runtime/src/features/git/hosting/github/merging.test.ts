import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HostingRequest, MergeInput } from '../port';
import { gitHubProvider } from './provider';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const HEAD = 'a'.repeat(40);
const on = (host: string): HostingRequest => ({
  repository: { host, path: 'team/app' },
  token: 'token-nobody-may-see',
});
const provider = gitHubProvider(() => NOW);
const fetched = vi.fn<typeof fetch>();
const squash: MergeInput = {
  number: 7,
  headCommit: HEAD,
  via: 'merge',
  method: 'squash',
  commitTitle: 'feat: a page (#7)',
  commitBody: '',
};
const queue: MergeInput = { number: 7, headCommit: HEAD, via: 'queue' };

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetched.mockReset();
});

const answers = (body: object, status = 200) =>
  fetched.mockImplementationOnce(() => Promise.resolve(Response.json(body, { status })));
const sent = () => {
  const [url, init] = fetched.mock.lastCall!;

  return [init!.method, url, init!.body && JSON.parse(init!.body as string)] as const;
};

const merge = (input = squash, host = 'github.com') => provider.merge(on(host), input);
const pending = (details: object = {}) => ({
  status: 'pending',
  details: {
    message: 'Merge request enqueued.',
    uuid: 'id-1',
    merge_method: 'squash',
    merge_action: 'direct_merge',
    expected_head_sha: HEAD,
    ...details,
  },
});
const done = (value: object) => ({ ok: true, value: { outcome: 'done', value } });
const refused = { ok: true, value: { outcome: 'refused', reason: 'refused' } };
const unknown = { ok: true, value: { outcome: 'unknown' } };

describe('merging in the background', () => {
  it('sends the commit and the choice of the user, and never a bypass', async () => {
    answers(pending(), 202);
    expect(await merge()).toEqual(done({ state: 'running', id: 'id-1' }));
    expect(sent()).toEqual([
      'PUT',
      'https://api.github.com/repos/team/app/pulls/7/merge-async',
      {
        sha: HEAD,
        merge_action: 'direct_merge',
        merge_method: 'squash',
        commit_title: 'feat: a page (#7)',
        // Without it GitHub would write the list of the commits.
        commit_message: '',
      },
    ]);

    answers(pending({ merge_method: 'default', merge_action: 'merge_queue' }), 202);
    expect(await merge(queue)).toEqual(done({ state: 'running', id: 'id-1' }));
    expect(sent()[2]).toEqual({ sha: HEAD, merge_action: 'merge_queue' });
  });

  it.each([
    ['merged before', { status: 'merged', details: { sha: HEAD } }, 200, done({ state: 'merged' })],
    ['in the queue', { status: 'enqueued', details: {} }, 200, done({ state: 'queued' })],
    ['closed or a draft', { status: 'failed', details: {} }, 400, refused],
    ['not valid', { message: 'Validation Failed' }, 422, refused],
    ['an answer of another form', {}, 202, unknown],
    ['an error of GitHub', {}, 502, unknown],
  ])('knows %s', async (_, body, status, expected) => {
    answers(body, status);
    expect(await merge()).toEqual(expected);
  });

  it('is certain not to have happened in a repository that has moved', async () => {
    for (const host of ['github.com', 'git.example.com']) {
      answers({ message: 'Moved Permanently' }, 307);
      expect(await merge(squash, host)).toEqual({ ok: false, failure: { kind: 'moved' } });
    }

    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('is certain not to have happened without the permission, and unknown without an answer', async () => {
    answers({}, 403);
    expect(await merge()).toEqual({ ok: false, failure: { kind: 'forbidden' } });
    fetched.mockRejectedValueOnce(new TypeError('reset'));
    expect(await merge()).toEqual(unknown);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['the same', squash, {}, { state: 'running', id: 'id-1' }],
    ['the same in a queue', queue, { merge_action: 'default' }, { state: 'running', id: 'id-1' }],
    [
      'one with another commit',
      squash,
      { expected_head_sha: 'b'.repeat(40) },
      { state: 'other', method: 'squash' },
    ],
    [
      'one with another method',
      squash,
      { merge_method: 'rebase' },
      { state: 'other', method: 'rebase' },
    ],
    [
      'one through the queue',
      squash,
      { merge_method: 'default', merge_action: 'merge_queue' },
      { state: 'other' },
    ],
  ])('finds %s that was asked for before', async (_, input, details, expected) => {
    answers(pending(details), 409);
    expect(await merge(input)).toEqual(done(expected));
  });

  it('gives the result by its id', async () => {
    const result = () => provider.mergeResult(on('github.com'), 7, 'id-1');
    answers(pending());
    expect(await result()).toEqual(done({ state: 'running', id: 'id-1' }));
    expect(sent()).toEqual([
      'GET',
      'https://api.github.com/repos/team/app/pulls/7/merge-async/id-1',
      undefined,
    ]);
    answers({ status: 'merged', details: { sha: HEAD } });
    expect(await result()).toEqual(done({ state: 'merged' }));
    answers({ status: 'failed', details: { message: 'Required review is missing.' } });
    expect(await result()).toEqual(refused);
    // Of the question and not of the merge.
    for (const status of [307, 400, 410, 422, 502]) {
      answers({ status: 'failed', message: 'Gone' }, status);
      expect(await result()).toEqual(unknown);
    }

    // After a day GitHub forgets it.
    answers({}, 404);
    expect(await result()).toMatchObject({ ok: false });
  });
});

describe('merging on GitHub Enterprise Server', () => {
  const own = (input = squash) => merge(input, 'git.example.com');

  it('has the answer when it is merged', async () => {
    answers({ merged: true, sha: HEAD, message: '' });
    expect(await own()).toEqual(done({ state: 'merged' }));
    expect(sent()).toEqual([
      'PUT',
      'https://git.example.com/api/v3/repos/team/app/pulls/7/merge',
      { sha: HEAD, merge_method: 'squash', commit_title: 'feat: a page (#7)', commit_message: '' },
    ]);
    answers({}, 405);
    expect(await own()).toEqual(refused);
    answers({}, 409);
    expect(await own()).toEqual(refused);
    answers({}, 504);
    expect(await own()).toEqual(unknown);
  });

  it('never merges directly what is meant for the queue', async () => {
    expect(await own(queue)).toEqual(refused);
    expect(fetched).not.toHaveBeenCalled();
  });
});
