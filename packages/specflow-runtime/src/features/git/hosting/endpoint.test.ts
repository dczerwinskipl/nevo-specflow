import {
  BranchUpdateError,
  listChangeRequestBranches,
  readBranchRemoteState,
  readChangeRequestBranch,
  readNewChangeRequest,
  readProjectHosting,
  SpecificationError,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { registerSharedContracts } from '../../../server/shared-contracts';
import { AuthorizationForbiddenError } from '../../auth/authorization/errors';
import type { RequestAuthorization } from '../../auth/authorization/request-authorization';
import { createGitFeature } from '../feature';
import { base, details, failedRun, HEAD, list, pull, run } from './github/answers.test-support';

vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  listChangeRequestBranches: vi.fn(),
  readBranchRemoteState: vi.fn(),
  readChangeRequestBranch: vi.fn(),
  readNewChangeRequest: vi.fn(),
  readProjectHosting: vi.fn(),
}));

const PROJECT = 'project-1';
const SPEC = '00000000-0000-4000-8000-000000000001';
/** A Specification the caller has no capability on. */
const FOREIGN = '00000000-0000-4000-8000-000000000002';
const LIST = `/api/specs/${SPEC}/change-requests`;
const ONE = `${LIST}/540`;
const ALL = '/api/change-requests';
const TOKEN = 'token-nobody-may-see';
const engine = { context: { project: { projectId: PROJECT } } } as unknown as SpecFlowEngine;
const DEVELOPER = ['spec.view', 'repository.view'];
const fetched = vi.fn<typeof fetch>();

interface Check {
  readonly capability: string;
  readonly scope: Readonly<Record<string, string>>;
}

function appFor(
  granted: readonly string[] = DEVELOPER,
  options: Parameters<typeof createGitFeature>[0] = { engine },
) {
  const holds = ({ capability, scope }: Check) =>
    scope.specId !== FOREIGN &&
    granted.includes(capability) &&
    (!capability.startsWith('repository.') ||
      JSON.stringify(scope) === JSON.stringify({ projectId: PROJECT }));
  const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () =>
      ({
        requireAccess: () => undefined,
        requireCapabilityInAnyScope: () => undefined,
        require: (check: Check) => {
          if (!holds(check)) {
            throw new AuthorizationForbiddenError();
          }
        },
        can: holds,
      }) as unknown as RequestAuthorization,
  });
  void createGitFeature({ ...options, projectId: () => PROJECT }).register?.(app);

  return app;
}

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

describe('the pull requests of a Specification', () => {
  it('are answered without what only SpecFlow uses, and never stored', async () => {
    answers(list([pull([run('build')], { baseRef: base.ruleset('build') })]));
    const response = await appFor().inject(LIST);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({
      status: 'available',
      provider: { id: 'github', name: 'GitHub', term: 'pull-request' },
      readAt: expect.any(String) as string,
      integration: 'main',
      changeRequests: [
        {
          number: 540,
          reference: '#540',
          title: 'feat: add a page',
          url: 'https://github.com/team/app/pull/540',
          state: 'open',
          draft: false,
          base: 'main',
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
    expect(vi.mocked(readNewChangeRequest).mock.lastCall?.slice(1)).toEqual([
      SPEC,
      [{ reference: '#540', headCommit: HEAD, mergeCommit: 'c'.repeat(40), base: 'main' }],
    ]);
    vi.mocked(readNewChangeRequest).mockResolvedValue(undefined);
    expect(await createOf(list([]))).toBeUndefined();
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
    merged: [{ reference: '#540', headCommit: HEAD, mergeCommit: 'c'.repeat(40), base: 'main' }],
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
