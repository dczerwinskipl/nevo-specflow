import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { gitHubProvider } from './provider';
import { coAuthorsOf, type Commits } from './squash';

const person = (name: string, login?: string) => ({
  name,
  email: `${name.toLowerCase()}@example.com`,
  user: login === undefined ? null : { login },
});
const commit = (oid: string, parents: readonly string[], ...authors: object[]) => ({
  commit: {
    oid,
    parents: { nodes: parents.map((parent) => ({ oid: parent })) },
    authors: { nodes: authors },
  },
});
const names = (commits: readonly object[], merged: readonly string[] = [], author?: string) =>
  coAuthorsOf(commits as Commits, new Set(merged), author).map(({ name }) => name);

describe('the co-authors of a squash commit', () => {
  it('are everybody in the commits but the author of the pull request and the Engine', () => {
    const engine = { name: 'Nevo SpecFlow Engine', email: 'engine@nevo.invalid', user: null };
    const commits = [
      commit('1', ['0'], person('Owner', 'demo-dev'), person('Claude')),
      commit('2', ['1'], person('Ann', 'ann'), engine),
    ];

    expect(names(commits, [], 'Demo-Dev')).toEqual(['Claude', 'Ann']);
    expect(names(commits)).toEqual(['Owner', 'Claude', 'Ann']);
  });

  it('do not name an app that opened the pull request, in either form of its name', () => {
    const commits = [commit('1', ['0'], person('App', 'dependabot[bot]'), person('Ann'))];

    expect(names(commits, [], 'dependabot')).toEqual(['Ann']);
  });

  it('are only the ones since the last merged pull request', () => {
    // 2 was merged as a squash S, 3 brings it into the branch, 4 is new.
    const commits = [
      commit('1', ['0'], person('Ann')),
      commit('2', ['1'], person('Bob')),
      commit('3', ['2', 'S'], person('Cid')),
      commit('4', ['3'], person('Dan')),
    ];

    expect(names(commits, ['2'])).toEqual(['Cid', 'Dan']);
    // It is not one of these commits: the branch was written anew.
    expect(names(commits, ['9'])).toEqual(['Ann', 'Bob', 'Cid', 'Dan']);
  });
});

describe('the text of a squash commit', () => {
  const HEAD = 'a'.repeat(40);
  const NOW = Date.parse('2026-12-29T12:00:00Z');
  const request = {
    repository: { host: 'github.com', path: 'team/app' },
    token: 'token-nobody-may-see',
  };
  const fetched = vi.fn<typeof fetch>();
  const answers = (body: object, init: ResponseInit = {}) =>
    fetched.mockImplementationOnce(() => Promise.resolve(Response.json(body, init)));
  const page = (nodes: readonly (object | null)[], totalCount: number, startCursor?: string) => ({
    totalCount,
    pageInfo: { hasPreviousPage: startCursor !== undefined, startCursor: startCursor ?? null },
    nodes,
  });
  const pull = (commits: object, merged: readonly object[] = [], fields: object = {}) => ({
    data: {
      repository: {
        pullRequest: {
          title: 'feat: add\n a page',
          body: '<!-- hint -->\nWhy',
          author: { login: 'demo-dev' },
          isCrossRepository: false,
          headRefName: 'feature/a',
          headRefOid: HEAD,
          baseRefName: 'main',
          commits,
          ...fields,
        },
        merged: { nodes: merged },
      },
    },
  });
  const merged = (headRefOid: string, fields: object = {}) => ({
    headRefOid,
    baseRefName: 'main',
    isCrossRepository: false,
    ...fields,
  });
  const read = () => gitHubProvider(() => NOW).squashMessage(request, 540, 'feature/a');
  const text = (...authors: readonly string[]) => ({
    headCommit: HEAD,
    commitTitle: 'feat: add a page (#540)',
    commitBody: `Why\n\n${authors
      .map((name) => `Co-authored-by: ${name} <${name.toLowerCase()}@example.com>`)
      .join('\n')}`,
  });
  const ann = commit('1', ['0'], person('Ann'));
  const bob = commit('2', ['1'], person('Bob'));
  const cid = commit('3', ['2'], person('Cid'));

  beforeEach(() => {
    vi.stubGlobal('fetch', fetched);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetched.mockReset();
  });

  it('has the co-authors since the last merge of the branch into the same base', async () => {
    const commits = page([ann, bob, cid], 3);
    answers(pull(commits, [merged('2')]));
    expect(await read()).toEqual({ ok: true, value: text('Cid') });

    const others = [merged('2', { baseRefName: 'next' }), merged('2', { isCrossRepository: true })];
    answers(pull(commits, others));
    expect(await read()).toEqual({ ok: true, value: text('Ann', 'Bob', 'Cid') });
  });

  it('is only the title without a description and co-authors', async () => {
    answers(pull(page([commit('1', [], person('Me', 'demo-dev'))], 1), [], { body: null }));
    expect(await read()).toEqual({
      ok: true,
      value: { headCommit: HEAD, commitTitle: 'feat: add a page (#540)', commitBody: '' },
    });
  });

  it('knows only a pull request of the branch', async () => {
    answers(pull(page([], 0), [], { headRefName: 'feature/b' }));
    expect(await read()).toEqual({ ok: true, value: undefined });
    answers({}, { status: 502 });
    expect(await read()).toEqual({ ok: false, failure: { kind: 'unreachable' } });
  });

  it('is a failure when GitHub does not give the pull request, and not that there is none', async () => {
    const none = (type: string) =>
      answers({
        data: { repository: { pullRequest: null, merged: { nodes: [] } } },
        errors: [{ type, path: ['repository', 'pullRequest'], message: 'A text of GitHub' }],
      });
    none('NOT_FOUND');
    expect(await read()).toEqual({ ok: true, value: undefined });
    none('FORBIDDEN');
    expect(await read()).toEqual({ ok: false, failure: { kind: 'forbidden' } });
    none('INTERNAL');
    expect(await read()).toEqual({ ok: false, failure: { kind: 'other' } });
  });

  it('reads the commits before a merged one too, which can be of a branch merged in later', async () => {
    // Ann's commit is older than what was merged (2), and came into the branch with 4.
    const old = commit('9', ['0'], person('Ann'));
    answers(
      pull(page([bob, commit('4', ['2', '9'], person('Cid'))], 3, 'before-2'), [merged('2')]),
    );
    answers(pull(page([old], 3)));
    expect(await read()).toEqual({ ok: true, value: text('Ann', 'Cid') });
  });

  it('reads every page of the commits', async () => {
    answers(pull(page([bob, cid], 3, 'before-2')));
    answers(pull(page([ann], 3)));
    expect(await read()).toEqual({ ok: true, value: text('Ann', 'Bob', 'Cid') });

    const [, init] = fetched.mock.lastCall!;
    expect(JSON.parse(init!.body as string)).toMatchObject({
      variables: { number: 540, branch: 'feature/a', before: 'before-2' },
    });
  });

  describe('says that somebody can be missing, and is there all the same', () => {
    const incomplete = (...authors: readonly string[]) => ({
      ...text(...authors),
      authorsIncomplete: true,
    });

    it('when GitHub gives fewer commits than it counts', async () => {
      // It gives 250 at most, and then says that there is no page before them.
      const newest = [...Array.from({ length: 248 }, (_, at) => commit(`b${String(at)}`, [])), bob];
      const pages = (commits: readonly object[], before: readonly object[] = []) => {
        answers(pull(page(commits.slice(-100), 300, 'x'), before));
        answers(pull(page(commits.slice(-200, -100), 300, 'y')));
        answers(pull(page(commits.slice(0, -200), 300)));
      };

      pages([...newest, cid]);
      expect(await read()).toEqual({ ok: true, value: incomplete('Bob', 'Cid') });

      // The missing ones are older than what was merged.
      pages([...newest, cid], [merged('2')]);
      expect(await read()).toEqual({ ok: true, value: text('Cid') });

      // It gives 250 when there are more, so these are not all it has.
      pages([...newest.slice(1), cid], [merged('2')]);
      expect(await read()).toEqual({ ok: true, value: incomplete('Cid') });
    });

    describe.each([
      ['no commit was merged before', [], ['Bob', 'Cid']],
      ['a commit was merged before', [merged('2')], ['Cid']],
    ])('when a part cannot be read and %s', (_, before, others) => {
      const first = () => {
        answers(pull(page([bob, cid], 3, 'before-2'), before));
      };

      it.each([
        ['is refused', {}, { status: 502 }],
        ['has an error', { data: { repository: null }, errors: [{ type: 'INTERNAL' }] }, {}],
        [
          'has no pull request',
          {
            data: { repository: { pullRequest: null } },
            errors: [{ type: 'INTERNAL', path: ['repository', 'pullRequest'] }],
          },
          {},
        ],
        ['has another shape', pull({}), {}],
        ['has no commits', pull({ ...page([], 3), nodes: null }), {}],
        ['lacks a commit', pull(page([null], 3)), {}],
        ['begins where the last one began', pull(page([bob], 3, 'before-2')), {}],
        ['says that there are more and not where', pull({ ...page([], 3, 'x'), nodes: [] }), {}],
      ])('a page that %s', async (_name, body, init) => {
        first();
        answers(body, init);
        // For the page after the one that is asked for.
        fetched.mockImplementation(() => Promise.resolve(Response.json({}, { status: 502 })));
        expect(await read()).toEqual({ ok: true, value: incomplete(...others) });
      });

      it('a page that does not come in time', async () => {
        first();
        fetched.mockRejectedValueOnce(new DOMException('', 'TimeoutError'));
        expect(await read()).toEqual({ ok: true, value: incomplete(...others) });
      });

      it('a page GitHub says to wait for, with the time it named', async () => {
        first();
        answers({}, { status: 429, headers: { 'retry-after': '60' } });
        expect(await read()).toEqual({
          ok: true,
          value: incomplete(...others),
          retryAt: NOW + 60_000,
        });
      });

      it('a page without a cursor to it', async () => {
        const { pageInfo, ...rest } = page([bob, cid], 3, 'x');
        answers(pull({ ...rest, pageInfo: { ...pageInfo, startCursor: null } }, before));
        expect(await read()).toEqual({ ok: true, value: incomplete(...others) });
        expect(fetched).toHaveBeenCalledOnce();
      });

      it('more pages than GitHub gives', async () => {
        answers(pull(page([cid], 3, 'x'), before));
        answers(pull(page([bob], 3, 'y')));
        answers(pull(page([], 3, 'z')));
        expect(await read()).toEqual({ ok: true, value: incomplete(...others) });
        expect(fetched).toHaveBeenCalledTimes(3);
      });

      it('a commit or its authors on the only page', async () => {
        answers(pull(page([null, bob, cid], 3), before));
        expect(await read()).toEqual({ ok: true, value: incomplete(...others) });
        const { commit: whole } = ann;
        for (const authors of [{ nodes: null }, { nodes: [null] }]) {
          answers(pull(page([{ commit: { ...whole, authors } }, bob, cid], 3), before));
          expect(await read()).toEqual({ ok: true, value: incomplete(...others) });
        }
      });
    });

    it('when there is no room for all of them', async () => {
      const long = Array.from({ length: 80 }, (_, at) =>
        person(`${'😀'.repeat(200)}${String(at)}`),
      );
      const everybody = [
        commit(
          '1',
          ['0'],
          ...long.map((one, at) => ({ ...one, email: `${String(at)}@example.com` })),
        ),
      ];
      answers(pull(page(everybody, 1)));
      const { value } = (await read()) as { value: { authorsIncomplete?: true } };
      expect(value.authorsIncomplete).toBe(true);
    });
  });
});
