import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HostingRequest } from '../port';
import { base, failedRun, HEAD, pull, run, status } from './answers.test-support';
import { gitHubProvider } from './provider';

const request: HostingRequest = {
  repository: { host: 'github.com', path: 'team/app' },
  token: 'token',
};
const provider = gitHubProvider(() => Date.parse('2026-12-31T12:00:00Z'));
const fetched = vi.fn<typeof fetch>();
const MAIN = 'd'.repeat(40);
const reported = { statusCheckRollup: { state: 'SUCCESS' } };

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetched.mockReset();
});

const answers = (data: object, errors?: readonly object[]) =>
  fetched.mockImplementationOnce(() =>
    Promise.resolve(Response.json({ data, ...(errors ? { errors } : {}) })),
  );

const sent = (index: number) =>
  JSON.parse(fetched.mock.calls[index]![1]!.body as string) as {
    query: string;
    variables: Record<string, unknown>;
  };

const contexts = (nodes: readonly object[], next?: string) => ({
  contexts: { pageInfo: { hasNextPage: next !== undefined, endCursor: next ?? 'end' }, nodes },
});

const main = (checks: readonly object[], fields: object = {}, next?: string) => ({
  target: {
    oid: MAIN,
    statusCheckRollup: contexts(checks, next),
    history: { nodes: [reported] },
    ...fields,
  },
});

/** A page of the open pull requests; `next`: there is another one. */
const page = (nodes: readonly (object | null)[], more: object = {}, next?: string) => ({
  repository: {
    pullRequests: {
      pageInfo: { hasNextPage: next !== undefined, endCursor: next ?? null },
      nodes,
    },
    ...more,
  },
});

const known = {
  isFork: false,
  workflows: { __typename: 'Tree' },
  integration: main([run('build')]),
};
const numbered = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => pull([], { number: from - index }));

async function read(limit = 200) {
  const result = await provider.project(request, { integration: 'main', limit });
  if (!result.ok) {
    throw new Error(result.failure.kind);
  }

  return result.value;
}

describe('the open pull requests of a project', () => {
  it('come with the integration branch in one light request', async () => {
    answers(
      page(
        [
          pull([run('build'), status('UI Review')], {
            author: { login: 'demo-dev' },
            baseRef: base.ruleset('build'),
          }),
        ],
        known,
      ),
    );

    expect(await read()).toEqual({
      changes: [
        {
          number: 540,
          reference: '#540',
          title: 'feat: add a page',
          url: 'https://github.com/team/app/pull/540',
          draft: false,
          branch: 'feature/a',
          fork: false,
          base: 'main',
          headCommit: HEAD,
          author: 'demo-dev',
          openedAt: '2026-12-26T17:00:00.000Z',
          ci: { result: 'passed', required: true, passed: 1, total: 1, seconds: 300 },
          merge: 'allowed',
        },
      ],
      more: false,
      fork: false,
      integration: {
        headCommit: MAIN,
        ci: { result: 'passed', required: false, passed: 1, total: 1, seconds: 300 },
      },
    });
    expect(fetched).toHaveBeenCalledOnce();
    expect(sent(0).variables).toEqual({
      owner: 'team',
      name: 'app',
      integration: 'refs/heads/main',
      count: 25,
      after: null,
    });
    // What only the read of one needs.
    expect(sent(0).query).not.toMatch(/annotations|reviewThreads|latestOpinionatedReviews/u);
  });

  it('are read page by page, 120 of them in five requests', async () => {
    answers(page(numbered(200, 25), known, 'one'));
    answers(page(numbered(175, 25), {}, 'two'));
    answers(page(numbered(150, 25), {}, 'three'));
    answers(page(numbered(125, 25), {}, 'four'));
    answers(page(numbered(100, 20)));
    const { changes, more, integration } = await read();

    expect(changes.map(({ number }) => number)).toEqual(
      Array.from({ length: 120 }, (_, index) => 200 - index),
    );
    expect(more).toBe(false);
    expect(integration).toMatchObject({ ci: { result: 'passed' } });
    expect(fetched).toHaveBeenCalledTimes(5);
    expect([1, 2, 3, 4].map((index) => sent(index).variables)).toMatchObject(
      ['one', 'two', 'three', 'four'].map((after) => ({ after, count: 25 })),
    );
    expect(sent(1).query).not.toContain('integration');
  });

  it('end at the limit and say that there are more', async () => {
    answers(page(numbered(200, 25), known, 'one'));
    answers(page(numbered(175, 10), {}, 'two'));
    const { changes, more } = await read(35);

    expect([changes.length, more]).toEqual([35, true]);
    expect(sent(1).variables).toMatchObject({ count: 10 });
    expect(fetched).toHaveBeenCalledTimes(2);

    answers(page(numbered(200, 25), known));
    expect(await read(25)).toMatchObject({ more: false });
  });

  it('are none in a project without any', async () => {
    answers(page([], known));

    expect(await read()).toMatchObject({ changes: [], more: false });
    expect(fetched).toHaveBeenCalledOnce();
  });

  it('say of one from a fork that its branch is not the one of this repository', async () => {
    const fork = { number: 7, isCrossRepository: true, headRefName: 'main', author: null };
    answers(page([pull([], fork)], known));
    const [change] = (await read()).changes;

    expect(change).toMatchObject({ number: 7, fork: true, branch: 'main' });
    expect(change).not.toHaveProperty('author');
  });

  it('say when the repository is a fork itself: the ones of its branches are elsewhere', async () => {
    answers(page([], { ...known, isFork: true }));

    expect(await read()).toMatchObject({ changes: [], fork: true });
  });

  it('name their branches as the host has them, so that none is taken for another', async () => {
    const names = { headRefName: 'feature/a\u200e', baseRefName: 'main\u200e' };
    answers(page([pull([], names)], known));

    expect((await read()).changes).toMatchObject([
      { branch: 'feature/a\u200e', base: 'main\u200e' },
    ]);
  });

  it('say beside passed required checks that another one failed or has not ended', async () => {
    const required = { baseRef: base.ruleset('build') };
    const running = { status: 'IN_PROGRESS', conclusion: null, completedAt: null };
    answers(
      page(
        [
          pull([run('build'), failedRun('e2e')], { ...required, mergeStateStatus: 'UNSTABLE' }),
          pull([run('build'), run('e2e', running)], required),
          pull([run('build'), run('e2e')], required),
          pull([failedRun('build'), failedRun('e2e')], required),
        ],
        known,
      ),
    );
    const { changes } = await read();

    expect(changes.map(({ ci, othersCi }) => [ci?.result, othersCi])).toEqual([
      ['passed', 'failed'],
      ['passed', 'unfinished'],
      ['passed', undefined],
      ['failed', undefined],
    ]);
    expect(changes[0]).toMatchObject({ merge: 'allowed' });
  });

  it.each([
    ['NOT_FOUND', 'not-found'],
    ['INTERNAL', 'other'],
    ['FORBIDDEN', 'forbidden'],
  ])('fail without the repository by the error GitHub gives (%s)', async (type, kind) => {
    const errors = [{ type, path: ['repository', 'pullRequests'] }];
    answers({ repository: null }, errors);
    expect(await provider.project(request, { integration: 'main', limit: 200 })).toEqual({
      ok: false,
      failure: { kind },
    });

    answers({ repository: null }, errors);
    expect(await provider.merged(request, ['a'], 5)).toEqual({ ok: false, failure: { kind } });
  });

  it.each([
    [{ mergeStateStatus: 'BLOCKED' }, 'refused'],
    [{ mergeStateStatus: 'DRAFT', isDraft: true }, 'refused'],
    [{ mergeStateStatus: 'BLOCKED', mergeable: 'CONFLICTING' }, 'conflict'],
    [{ mergeStateStatus: 'UNSTABLE' }, 'allowed'],
    [{ mergeStateStatus: 'UNKNOWN', mergeable: 'UNKNOWN' }, 'unknown'],
  ])('can be merged as the host says: %j', async (fields, merge) => {
    answers(page([pull([], fields)], known));

    expect((await read()).changes).toMatchObject([{ merge }]);
  });

  it('have no result of CI when it could be wrong, and the others keep theirs', async () => {
    const at = ['repository', 'pullRequests', 'nodes', 1, 'baseRef', 'rules'];
    answers(
      page(
        [
          pull([failedRun('build')], { number: 4 }),
          pull([run('build')], { number: 3 }),
          pull([run('build')], { number: 2 }, { hasNextPage: true, endCursor: 'next' }),
          null,
        ],
        known,
      ),
      [{ type: 'INTERNAL', path: at }],
    );
    const { changes, more } = await read();

    expect(changes.map(({ number, ci }) => [number, ci?.result])).toEqual([
      [4, 'failed'],
      [3, undefined],
      [2, undefined],
    ]);
    // One that was left out is not a list without it.
    expect(more).toBe(true);
    expect(fetched).toHaveBeenCalledOnce();
  });

  it('fail whole when a later page does', async () => {
    answers(page(numbered(200, 25), known, 'one'));
    fetched.mockResolvedValueOnce(Response.json({}, { status: 502 }));

    expect(await provider.project(request, { integration: 'main', limit: 200 })).toEqual({
      ok: false,
      failure: { kind: 'unreachable' },
    });
  });
});

describe('CI of the integration branch', () => {
  const ciOf = async (integration: object | null, errors?: readonly object[]) => {
    answers(page([], { ...known, integration }), errors);

    return (await read()).integration;
  };

  it('counts every check: what runs only after a merge is required by nothing', async () => {
    const found = await ciOf(main([run('build'), failedRun('nightly')]));

    expect(found?.ci).toMatchObject({ result: 'failed', required: false, passed: 1, total: 2 });
  });

  it('is absent with a branch the host does not have', async () => {
    expect(await ciOf(null)).toBeUndefined();
  });

  it('is absent, not passed, when a check cannot be read', async () => {
    const path = ['repository', 'integration', 'target', 'statusCheckRollup'];

    expect(
      await ciOf(main([], { statusCheckRollup: null }), [{ type: 'FORBIDDEN', path }]),
    ).toEqual({ headCommit: MAIN });
  });

  it('is read to its last page, unless the branch moved meanwhile', async () => {
    const next = (target: object) => answers({ repository: { integration: target } });
    answers(page([], { ...known, integration: main([run('one')], {}, 'next') }));
    next(main([failedRun('two')]));
    expect((await read()).integration?.ci).toMatchObject({ result: 'failed', total: 2 });
    expect(sent(1).variables).toMatchObject({ integration: 'refs/heads/main', after: 'next' });
    expect(fetched).toHaveBeenCalledTimes(2);

    answers(page([], { ...known, integration: main([run('one')], {}, 'next') }));
    next(main([run('two')], { oid: HEAD }));
    expect((await read()).integration).toEqual({ headCommit: MAIN });
  });

  it('is none only in a repository that surely has no checks', async () => {
    const silent = main([], {
      statusCheckRollup: null,
      history: { nodes: [{ statusCheckRollup: null }] },
    });
    const results = async (
      more: object,
      pulls: readonly object[] = [pull(null)],
      errors?: readonly object[],
    ) => {
      answers(page(pulls, { workflows: null, integration: silent, ...more }), errors);
      const { changes, integration } = await read();

      return [integration?.ci?.result, ...changes.map(({ ci }) => ci?.result)];
    };

    expect(await results({})).toEqual(['none', 'none']);
    expect(await results({ workflows: {} })).toEqual(['not-started', 'not-started']);
    expect(await results({}, [pull(null), pull([run('build')])])).toEqual([
      'not-started',
      'not-started',
      'passed',
    ]);
    const before = main([], { statusCheckRollup: null });
    expect(await results({ integration: before })).toEqual(['not-started', 'not-started']);
    const errors = [{ type: 'FORBIDDEN', path: ['repository', 'workflows'] }];
    expect(await results({}, [pull(null)], errors)).toEqual(['not-started', 'not-started']);
  });
});

describe('the merged pull requests of branches', () => {
  const merged = (branch: string, number: number, fields: object = {}) => ({
    number,
    title: 'feat: add a page',
    isCrossRepository: false,
    headRefName: branch,
    headRefOid: HEAD,
    baseRefName: 'main',
    mergeCommit: { oid: MAIN },
    ...fields,
  });
  const page = (nodes: readonly unknown[], hasNextPage = false) => ({
    pageInfo: { hasNextPage },
    nodes,
  });
  const readMerged = async (branches: readonly string[], limit = 5) => {
    const result = await provider.merged(request, branches, limit);

    return result.ok ? result.value : undefined;
  };

  it('name the commit they brought, also when the branch went on here after it', async () => {
    answers({ repository: { b0: page([merged('feature/a', 540)]), b1: page([]) } });
    const found = await readMerged(['feature/a', 'feature/new']);

    // The commit the branch is at now is for the caller to compare with `headCommit`.
    expect([...found!]).toEqual([
      [
        'feature/a',
        {
          changes: [
            {
              number: 540,
              reference: '#540',
              title: 'feat: add a page',
              url: 'https://github.com/team/app/pull/540',
              base: 'main',
              headCommit: HEAD,
              headRef: 'refs/pull/540/head',
              mergeCommit: MAIN,
            },
          ],
          more: false,
        },
      ],
      ['feature/new', { changes: [], more: false }],
    ]);
    expect(sent(0).variables).toEqual({
      owner: 'team',
      name: 'app',
      b0: 'feature/a',
      b1: 'feature/new',
    });
    expect(sent(0).query).not.toContain('statusCheckRollup');
  });

  it('are asked for a hundred branches at a time', async () => {
    const names = Array.from({ length: 128 }, (_, index) => `feature/${String(index)}`);
    const of = (asked: readonly string[]) => ({
      repository: Object.fromEntries(
        asked.map((name, index) => [`b${String(index)}`, page([merged(name, 1)])]),
      ),
    });
    answers(of(names.slice(0, 100)));
    answers(of(names.slice(100)));

    expect([...(await readMerged(names))!.keys()]).toEqual(names);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('are not the ones of a fork with a branch of the same name', async () => {
    const fork = merged('patch-1', 9, { isCrossRepository: true });
    answers({
      repository: {
        b0: page([fork, merged('patch-1', 8)]),
        b1: page([{ ...fork, headRefName: 'patch-2' }]),
        // There can be one of the branch behind them.
        b2: page([fork, fork], true),
      },
    });
    const found = await readMerged(['patch-1', 'patch-2', 'patch-3'], 2);

    expect(
      [...found!].map(([name, { changes, more }]) => [
        name,
        changes.map(({ number }) => number),
        more,
      ]),
    ).toEqual([
      ['patch-1', [8], false],
      ['patch-2', [], false],
      ['patch-3', [], true],
    ]);
  });

  it('leave out a branch the host could not read', async () => {
    answers({ repository: { b0: page([null]), b1: page([]) } });

    expect([...(await readMerged(['a', 'b']))!.keys()]).toEqual(['b']);
  });

  it('name the branch they were merged into as the host has it', async () => {
    const into = merged('a', 1, { baseRefName: 'main\u200e' });
    answers({ repository: { b0: page([into]) } });

    expect((await readMerged(['a']))!.get('a')).toMatchObject({
      changes: [{ base: 'main\u200e' }],
    });
  });
});

it('sends nothing for a path that is not a repository of GitHub', async () => {
  const other = { ...request, repository: { host: 'github.com', path: 'group/team/app' } };
  const failure = { kind: 'not-found' };

  expect(await provider.project(other, { integration: 'main', limit: 1 })).toMatchObject({
    failure,
  });
  expect(await provider.merged(other, ['a'], 1)).toMatchObject({ failure });
  expect(fetched).not.toHaveBeenCalled();
});

it('asks for no branch when the project has no integration branch', async () => {
  answers(page([pull([])], { isFork: true, workflows: null }));

  expect(await provider.project(request, { integration: undefined, limit: 200 })).toMatchObject({
    ok: true,
    value: { changes: [{ number: 540, ci: { result: 'not-started' } }], fork: true },
  });
  expect(sent(0).variables).not.toHaveProperty('integration');
  expect(sent(0).query).not.toContain('$integration');
});
