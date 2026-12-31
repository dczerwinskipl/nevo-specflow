import {
  BranchUpdateError,
  closeInProgress,
  listChangeRequestBranches,
  readBranchRemoteState,
  readChangeRequestBranch,
  readClosingsOf,
  readCommitsBehind,
  readNewChangeRequest,
  readProjectHosting,
  readProposedRanges,
  SpecificationError,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FOREIGN, gitAppFor, PROJECT, type GitFeatureOptions } from './app.test-support';
import { base, details, failedRun, HEAD, list, pull, run } from './github/answers.test-support';

vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  closeInProgress: vi.fn(),
  listChangeRequestBranches: vi.fn(),
  readBranchRemoteState: vi.fn(),
  readChangeRequestBranch: vi.fn(),
  readClosingsOf: vi.fn(),
  readCommitsBehind: vi.fn(),
  readNewChangeRequest: vi.fn(),
  readProjectHosting: vi.fn(),
  readProposedRanges: vi.fn(),
}));

const SPEC = '00000000-0000-4000-8000-000000000001';
const LIST = `/api/specs/${SPEC}/change-requests`;
const ONE = `${LIST}/540`;
const ALL = '/api/change-requests';
const TOKEN = 'token-nobody-may-see';
const engine = { context: { project: { projectId: PROJECT } } } as unknown as SpecFlowEngine;
const DEVELOPER = ['spec.view', 'repository.view'];
const fetched = vi.fn<typeof fetch>();

const appFor = (granted: readonly string[] = DEVELOPER, options: GitFeatureOptions = { engine }) =>
  gitAppFor(granted, options);

const answers = (body: object, init: ResponseInit = {}) =>
  fetched.mockImplementationOnce(() => Promise.resolve(Response.json(body, init)));

const onHost = (host: string, tokenEnv: Record<string, string> = { 'github.com': 'TEST_TOKEN' }) =>
  vi.mocked(readProjectHosting).mockResolvedValue({
    enabled: true,
    settings: { tokenEnv },
    repository: { host, path: 'team/app' },
  });

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  vi.stubEnv('TEST_TOKEN', TOKEN);
  onHost('github.com');
  vi.mocked(closeInProgress).mockResolvedValue(false);
  vi.mocked(readProposedRanges).mockResolvedValue([]);
  vi.mocked(readChangeRequestBranch).mockResolvedValue({
    root: 'C:/none',
    branch: 'feature/a',
    integration: 'main',
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

const MERGED_540 = {
  reference: '#540',
  headCommit: HEAD,
  headRef: 'refs/pull/540/head',
  mergeCommit: 'c'.repeat(40),
  base: 'main',
};

describe('the pull requests of a Specification', () => {
  it('are answered without what only SpecFlow uses, and never stored', async () => {
    answers(list([pull([run('build')], { baseRef: base.ruleset('build') })]));
    const range = { base: 'd'.repeat(40), head: HEAD };
    vi.mocked(readProposedRanges).mockResolvedValue([range]);
    const response = await appFor().inject(LIST);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({
      status: 'available',
      provider: { id: 'github', name: 'GitHub', term: 'pull-request' },
      readAt: expect.any(String) as string,
      integration: 'main',
      can: { push: false, merge: false },
      changeRequests: [
        {
          number: 540,
          reference: '#540',
          title: 'feat: add a page',
          url: 'https://github.com/team/app/pull/540',
          state: 'open',
          draft: false,
          base: 'main',
          headCommit: HEAD,
          range,
          commits: 5,
          openedAt: '2026-12-26T17:00:00.000Z',
          ci: { result: 'passed', required: true, passed: 1, total: 1, seconds: 300 },
          headline: 'ready',
          merge: {
            state: 'ready',
            blockers: [],
            headCommit: HEAD,
            base: 'main',
            methods: [{ method: 'squash' }],
            defaultMethod: 'squash',
            commits: 5,
            via: 'merge',
          },
        },
      ],
    });
  });

  it('are still those of its branch once the Specification is closed, and offer nothing', async () => {
    const closed = { specId: SPEC, closedAt: '2026-12-30T08:10:00Z', branch: 'feature/a' };
    vi.mocked(readClosingsOf).mockResolvedValue({ closed: { ...closed, integration: 'main' } });
    vi.mocked(readNewChangeRequest).mockResolvedValue('available');
    const may = [...DEVELOPER, 'spec.push-branch', 'spec.merge-change-request'];
    const read = async () => {
      answers(list([pull([], { state: 'MERGED', closedAt: closed.closedAt })]));

      return (await appFor(may).inject(LIST)).json<object>();
    };

    // The worktree is still there until the local branch has the archive.
    const withWorktree = await read();
    const unavailable = new BranchUpdateError('BRANCH_UPDATE_UNAVAILABLE', 'It is archived.');
    vi.mocked(readChangeRequestBranch).mockRejectedValue(unavailable);
    for (const shown of [withWorktree, await read()]) {
      expect(shown).toMatchObject({
        integration: 'main',
        can: { push: false, merge: false, withheld: 'closed' },
        changeRequests: [{ number: 540 }],
      });
      expect(shown).not.toHaveProperty('create');
    }

    // Any other archived one has none to ask for.
    vi.mocked(readClosingsOf).mockResolvedValue({});
    expect((await appFor(may).inject(LIST)).statusCode).toBe(422);
  });

  it('are shown and offer nothing while the Specification is being closed', async () => {
    vi.mocked(readClosingsOf).mockResolvedValue({});
    vi.mocked(closeInProgress).mockResolvedValue(true);
    vi.mocked(readNewChangeRequest).mockResolvedValue('available');
    answers(list([pull([], { state: 'MERGED', closedAt: '2026-12-30T08:10:00Z' })]));
    const may = [...DEVELOPER, 'spec.push-branch', 'spec.merge-change-request'];
    const shown = (await appFor(may).inject(LIST)).json<object>();

    expect(shown).toMatchObject({
      can: { push: false, merge: false, withheld: 'closing' },
      changeRequests: [{ number: 540 }],
    });
    expect(shown).not.toHaveProperty('create');
  });

  it('are offered after it was opened again, also when the Closes cannot be read', async () => {
    vi.mocked(readClosingsOf).mockResolvedValue({});
    // A damaged journal of any Specification.
    vi.mocked(closeInProgress).mockRejectedValue(new Error('CLOSE_JOURNAL_CORRUPT'));
    vi.mocked(readNewChangeRequest).mockResolvedValue('available');
    answers(list([pull([], { state: 'MERGED', closedAt: '2026-12-30T08:10:00Z' })]));
    const may = [...DEVELOPER, 'spec.push-branch', 'spec.merge-change-request'];

    expect((await appFor(may).inject(LIST)).json()).toMatchObject({
      can: { push: true, merge: true },
      create: 'available',
    });
  });

  it('link to the host alone when their commits cannot be read here', async () => {
    answers(list([pull([])]));
    vi.mocked(readProposedRanges).mockRejectedValue(new Error('Git failed.'));
    const response = await appFor().inject(LIST);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ changeRequests: [{ number: 540, headCommit: HEAD }] });
    expect(response.json()).not.toHaveProperty('changeRequests.0.range');
  });

  it('are none, without a request, on a branch of no Specification', async () => {
    vi.mocked(readChangeRequestBranch).mockResolvedValue({ root: 'C:/none', integration: 'main' });

    expect((await appFor().inject(LIST)).json()).toMatchObject({ changeRequests: [] });
    expect((await appFor().inject(ONE)).statusCode).toBe(404);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('refuse a checkout as the branch update does', async () => {
    vi.mocked(readChangeRequestBranch).mockRejectedValue(
      new BranchUpdateError('BRANCH_UPDATE_UNAVAILABLE', 'No checkout.'),
    );
    const response = await appFor().inject(LIST);

    expect([response.statusCode, response.json<{ code: string }>().code]).toEqual([
      422,
      'BRANCH_UPDATE_UNAVAILABLE',
    ]);
  });

  it.each([
    ['SPEC_NOT_FOUND', 404],
    ['SPEC_VALIDATION_ERROR', 400],
  ] as const)('refuse %s of an unknown or invalid id with %i', async (code, status) => {
    vi.mocked(readChangeRequestBranch).mockRejectedValue(new SpecificationError(code, 'No such.'));
    const response = await appFor().inject(LIST);

    expect([response.statusCode, response.json()]).toEqual([
      status,
      { error: code, code, message: 'No such.' },
    ]);
  });
});

describe('a new pull request', () => {
  const PUSHING = [...DEVELOPER, 'spec.push-branch'];
  const merged = pull([run('build')], {
    state: 'MERGED',
    closedAt: '2026-12-26T19:00:00Z',
    mergeCommit: { oid: 'c'.repeat(40) },
  });
  const createOf = async (body: object, granted: readonly string[] = PUSHING) => {
    answers(body);
    const response = await appFor(granted).inject(LIST);

    return response.json<{ readonly create?: string }>().create;
  };

  it('is offered as the Engine says, which learns what was merged', async () => {
    vi.mocked(readNewChangeRequest).mockResolvedValue('update-first');

    expect(await createOf(list([merged]))).toBe('update-first');
    expect(vi.mocked(readNewChangeRequest).mock.lastCall?.slice(1)).toEqual([SPEC, [MERGED_540]]);
    vi.mocked(readNewChangeRequest).mockResolvedValue(undefined);
    expect(await createOf(list([]))).toBeUndefined();
  });

  it('comes with how far the branch is behind, beside a merged one or when the host is down', async () => {
    vi.mocked(readNewChangeRequest).mockResolvedValue('nothing-new');
    vi.mocked(readCommitsBehind).mockResolvedValue(3);
    answers(list([merged]));
    const granted = [...PUSHING, 'spec.merge-change-request'];
    expect((await appFor(granted).inject(LIST)).json()).toMatchObject({
      changeRequests: [{ number: 540, state: 'merged' }],
      create: 'nothing-new',
      integration: 'main',
      behind: 3,
      can: { push: true, merge: true },
    });

    answers({}, { status: 502 });
    const failed = (await appFor(PUSHING).inject(LIST)).json<object>();
    expect(failed).toMatchObject({ integration: 'main', behind: 3 });
    expect(failed).not.toHaveProperty('create');
  });

  it('is not offered beside an open one, in a fork or to someone who may not push', async () => {
    vi.mocked(readNewChangeRequest).mockResolvedValue('available');
    const { data } = list([]);
    const fork = { data: { ...data, about: { ...data.about, isFork: true } } };

    expect(await createOf(list([]))).toBe('available');
    expect(await createOf(list([merged, pull([])]))).toBeUndefined();
    expect(await createOf(fork)).toBeUndefined();
    expect(await createOf(list([]), DEVELOPER)).toBeUndefined();
    expect(readNewChangeRequest).toHaveBeenCalledTimes(1);
  });

  it('is not offered, nor a merge, by an answer from before a failure', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.mocked(readNewChangeRequest).mockResolvedValue('available');
      const app = appFor(PUSHING);
      const read = async (body: object, init?: ResponseInit) => {
        answers(body, init);
        vi.setSystemTime(Date.now() + 60_000);

        return (await app.inject(LIST)).json<object>();
      };

      expect(await read(list([pull([run('build')])]))).toMatchObject({
        changeRequests: [{ headline: 'ready', merge: { state: 'ready' } }],
      });
      const stale = await read({}, { status: 502 });
      expect(stale).toMatchObject({
        failure: { kind: 'unreachable' },
        changeRequests: [{ number: 540, headline: 'ci-passed' }],
      });
      expect(stale).not.toHaveProperty('changeRequests.0.merge');

      expect(await read(list([]))).toMatchObject({ create: 'available' });
      expect(await read({}, { status: 502 })).not.toHaveProperty('create');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the text of a squash commit', () => {
  const SQUASH = `${ONE}/squash-message`;
  const answered = (headRefName = 'feature/a') => ({
    data: {
      repository: {
        pullRequest: {
          title: 'feat: add a page',
          body: 'Why',
          author: null,
          isCrossRepository: false,
          headRefName,
          headRefOid: HEAD,
          baseRefName: 'main',
          commits: {
            totalCount: 1,
            pageInfo: { hasPreviousPage: false, startCursor: null },
            nodes: [null],
          },
        },
        merged: null,
      },
    },
  });

  it('is answered with the rights of a read, and never stored', async () => {
    answers(answered());
    const response = await appFor().inject(SQUASH);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({
      status: 'available',
      provider: { id: 'github', name: 'GitHub', term: 'pull-request' },
      readAt: expect.any(String) as string,
      message: {
        headCommit: HEAD,
        commitTitle: 'feat: add a page (#540)',
        commitBody: 'Why',
        authorsIncomplete: true,
      },
    });
    for (const granted of [['spec.view'], ['repository.view']]) {
      expect((await appFor(granted).inject(SQUASH)).statusCode).toBe(403);
    }

    expect(fetched).toHaveBeenCalledOnce();
  });

  it('says why it cannot be read, and knows only a pull request of the branch', async () => {
    answers({}, { status: 502 });
    expect((await appFor().inject(SQUASH)).json()).toEqual({
      status: 'available',
      provider: { id: 'github', name: 'GitHub', term: 'pull-request' },
      failure: { kind: 'unreachable' },
    });
    answers(answered('feature/b'));
    expect((await appFor().inject(SQUASH)).statusCode).toBe(404);
    onHost('git.example.com');
    expect((await appFor().inject(SQUASH)).json()).toMatchObject({ status: 'unavailable' });
  });
});

it('the state of the branch on the remote learns what was merged', async () => {
  vi.mocked(readBranchRemoteState).mockResolvedValue({ remote: null });
  answers(
    list([
      pull([], { state: 'MERGED', mergeCommit: { oid: 'c'.repeat(40) } }),
      pull([], { number: 541 }),
    ]),
  );

  await appFor(['spec.view']).inject(`/api/specs/${SPEC}/branch/remote`);
  expect(vi.mocked(readBranchRemoteState).mock.lastCall?.[2]).toEqual({
    commits: false,
    merged: [MERGED_540],
  });
});

it('what was read before a fetch moved the integration branch is read again', async () => {
  const app = appFor();
  const read = async (integrationCommit: string) => {
    vi.mocked(readProjectHosting).mockResolvedValue({
      enabled: true,
      settings: { tokenEnv: { 'github.com': 'TEST_TOKEN' } },
      repository: { host: 'github.com', path: 'team/app' },
      integrationCommit,
    });
    await app.inject(LIST);

    return fetched.mock.calls.length;
  };

  fetched.mockImplementation(() => Promise.resolve(Response.json(list([]))));

  expect(await read('a'.repeat(40))).toBe(1);
  expect(await read('a'.repeat(40))).toBe(1);
  expect(await read('b'.repeat(40))).toBe(2);
});

describe('one pull request', () => {
  it('has its checks', async () => {
    answers(details(pull([failedRun('test')])));

    expect((await appFor().inject(ONE)).json()).toMatchObject({
      changeRequest: { number: 540, ci: { result: 'failed' } },
      checks: [{ name: 'test', state: 'failed', required: false }],
    });
  });

  it('is not found when another branch brings it', async () => {
    answers(details(pull([], { headRefName: 'feature/other' })));
    const response = await appFor().inject(ONE);

    expect([response.statusCode, response.json<object>()]).toEqual([
      404,
      { code: 'CHANGE_REQUEST_NOT_FOUND', error: 'CHANGE_REQUEST_NOT_FOUND' },
    ]);
  });
});

it('the overview asks about the Specifications the caller may see', async () => {
  vi.mocked(listChangeRequestBranches).mockImplementation((_, isIncluded) =>
    Promise.resolve(
      new Map(
        [SPEC, FOREIGN]
          .filter(isIncluded)
          .map((specId) => [specId, { branch: 'feature/a', integration: 'main' }]),
      ),
    ),
  );
  answers(list([pull([run('build')])]));

  expect((await appFor().inject(ALL)).json()).toMatchObject({
    status: 'available',
    specifications: [{ specId: SPEC, changeRequest: { number: 540 }, integration: 'main' }],
  });
});

describe('access', () => {
  it.each([
    ['repository.view', [LIST, ONE], ['spec.view']],
    ['spec.view', [LIST, ONE], ['repository.view']],
    ['repository.view', [ALL], ['spec.view']],
  ])('needs %s at %j', async (_, urls, granted) => {
    for (const url of urls) {
      expect((await appFor(granted).inject(url)).statusCode).toBe(403);
    }

    expect(readProjectHosting).not.toHaveBeenCalled();
    expect(fetched).not.toHaveBeenCalled();
  });

  it('is unavailable without an Engine', async () => {
    const app = appFor(DEVELOPER, {});

    expect((await app.inject(LIST)).statusCode).toBe(503);
  });
});

describe('a project without a Git host SpecFlow can read', () => {
  it.each([
    ['gitlab.com', { reason: 'unsupported', provider: { id: 'gitlab' } }],
    ['git.example.com', { reason: 'unknown-host' }],
  ])('sends nothing to %s and does not look at the checkout', async (host, answer) => {
    onHost(host, { [host]: 'TEST_TOKEN' });
    for (const url of [LIST, ONE, ALL]) {
      expect((await appFor().inject(url)).json()).toMatchObject({
        status: 'unavailable',
        ...answer,
      });
    }

    expect(fetched).not.toHaveBeenCalled();
    expect(readChangeRequestBranch).not.toHaveBeenCalled();
  });
});

describe('the token', () => {
  it('is in no answer and no log, whatever the host or the network says', async () => {
    const printed = (['log', 'info', 'warn', 'error'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    const bodies: string[] = [];
    const hostile: readonly (() => void)[] = [
      () => answers({ message: TOKEN }, { status: 401, headers: { 'x-echo': TOKEN } }),
      () => answers({ errors: [{ type: TOKEN, message: TOKEN }] }),
      () => answers({}, { status: 302, headers: { location: `https://evil.test/${TOKEN}` } }),
      () => fetched.mockRejectedValueOnce(new Error(TOKEN)),
      () => vi.stubEnv('TEST_TOKEN', `${TOKEN}\nx`),
    ];
    for (const arrange of hostile) {
      arrange();
      const response = await appFor().inject(LIST);
      expect(response.json()).toHaveProperty('failure');
      bodies.push(JSON.stringify([response.headers, response.body]));
    }

    expect(bodies.join()).not.toContain(TOKEN);
    expect(printed.flatMap((spy) => spy.mock.calls)).toEqual([]);
  });

  it('is looked up in the environment the Runtime was given', async () => {
    answers(list([]));
    const environment = { TEST_TOKEN: 'from-the-file' };
    await appFor(DEVELOPER, { engine, environment }).inject(LIST);

    const [, init] = fetched.mock.lastCall!;
    expect(new Headers(init!.headers).get('authorization')).toBe('Bearer from-the-file');
  });

  it('that is missing is named by its variable', async () => {
    vi.stubEnv('TEST_TOKEN', undefined);

    expect((await appFor().inject(LIST)).json()).toMatchObject({
      status: 'available',
      failure: { kind: 'no-credentials', signIn: { variable: 'TEST_TOKEN' } },
      changeRequests: [],
    });
    expect(fetched).not.toHaveBeenCalled();
  });
});
