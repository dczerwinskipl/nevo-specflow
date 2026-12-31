// The routes that write to a branch by its name, over a mocked host and Engine (no Git, no network): who
// may, the refusals and what reaches the operations a Specification's branch has too. The operations:
// specflow-engine test/write-branch-by-name.test.ts and `hosting/writes`.
import {
  BranchRemoteError,
  BranchUpdateError,
  pullBranch,
  updateNamedBranch,
  type BranchRemoteState,
  type NamedUpdateResult,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { gitAppFor, PROJECT } from '../hosting/app.test-support';
import type { HostedChangeRequest } from '../hosting/port';
import type { ChangeRequestHost, ChangeRequestSource, NamedBranchWrites } from '../hosting/source';

vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  pullBranch: vi.fn(),
  updateNamedBranch: vi.fn(),
}));

const NAME = 'feature/one';
const ref = { branch: NAME };
const HEAD = 'a'.repeat(40);
const OPERATION = '00000000-0000-4000-8000-00000000000a';
const VIEW = 'repository.view';
const PUSH = 'spec.push-branch';
const UPDATE = 'spec.update-branch';
const MERGE = 'spec.merge-change-request';
const ALL = [VIEW, PUSH, UPDATE, MERGE];
const readAt = '2026-12-31T10:00:00.000Z';
const provider = { id: 'github', name: 'GitHub', term: 'pull-request' } as const;

const seen = { branch: NAME, head: HEAD };
const proposal = {
  ...seen,
  operationId: OPERATION,
  base: 'main',
  title: 'feat: one',
  description: '',
  draft: false,
};
const chosen = { previewFingerprint: 'f'.repeat(64), takenBack: 'keep' };
const decision = { headCommit: HEAD, base: 'main', via: 'merge', method: 'rebase' };
const state: BranchRemoteState = {
  remote: { name: 'origin' },
  fetch: { failure: { kind: 'other', detail: 'C:/work/app/.git is not there' } },
  integration: { branch: 'main', ref: 'origin/main' },
  branch: {
    name: NAME,
    head: HEAD,
    state: 'in-sync',
    remoteHead: HEAD,
    ahead: 0,
    outgoing: { code: 0, records: 0 },
    missing: { code: 1, records: 0 },
    incoming: { total: 0 },
  },
  blockers: [],
};
const blockers = [
  {
    kind: 'specification-branch' as const,
    summary: 'The branch belongs to a specification.',
    reason: 'Its own page checks what the specification needs.',
    remedy: 'Open the specification.',
  },
];

/** Every route that writes, or that is only for who may, with the right it needs. */
const ROUTES = {
  push: { method: 'POST', path: 'push', payload: seen, right: PUSH },
  pull: { method: 'POST', path: 'pull', payload: seen, right: UPDATE },
  update: { method: 'POST', path: 'update', payload: chosen, right: UPDATE },
  form: { method: 'GET', path: 'change-requests/new', right: PUSH },
  create: { method: 'POST', path: 'change-requests', payload: proposal, right: PUSH },
  stage: { method: 'GET', path: `change-requests/new/${OPERATION}/stage`, right: PUSH },
  ready: { method: 'POST', path: 'change-requests/7/ready', right: PUSH },
  merge: { method: 'POST', path: 'change-requests/7/merge', payload: decision, right: MERGE },
  close: {
    ...{ method: 'POST', path: 'change-requests/7/close', right: MERGE },
    payload: { headCommit: HEAD },
  },
} as const;
type Route = keyof typeof ROUTES;
const EVERY = Object.keys(ROUTES) as Route[];

afterEach(() => {
  vi.resetAllMocks();
});

function setUp(granted: readonly string[] = ALL, options: { readonly noEngine?: true } = {}) {
  const host = {
    status: 'ready' as const,
    provider,
    capabilities: { changeRequests: true, boundMerge: true, mergedHeads: true },
    repository: { host: 'github.com', path: 'team/app' },
    lastOfBranch: vi.fn(),
    ofBranch: vi.fn<ChangeRequestHost['ofBranch']>(() =>
      Promise.resolve({ value: { changes: [], fork: false }, readAt }),
    ),
    details: vi.fn<ChangeRequestHost['details']>(),
    squashMessage: vi.fn<ChangeRequestHost['squashMessage']>(),
    template: vi.fn<ChangeRequestHost['template']>(() => Promise.resolve({ readAt })),
    create: vi.fn<ChangeRequestHost['create']>(),
    markReady: vi.fn<ChangeRequestHost['markReady']>(),
    merge: vi.fn<ChangeRequestHost['merge']>(),
    close: vi.fn<ChangeRequestHost['close']>(),
    expire: vi.fn<ChangeRequestHost['expire']>(),
  };
  const named = {
    host: vi.fn<NamedBranchWrites['host']>(() =>
      Promise.resolve(host as unknown as ChangeRequestHost),
    ),
    branchOf: vi.fn<NamedBranchWrites['branchOf']>(() =>
      Promise.resolve({ branch: NAME, integration: 'main' }),
    ),
    behind: vi.fn<NamedBranchWrites['behind']>(),
    ranges: vi.fn<NamedBranchWrites['ranges']>(() => Promise.resolve([])),
    fetchHeads: vi.fn<NamedBranchWrites['fetchHeads']>(),
    creatable: vi.fn<NamedBranchWrites['creatable']>(),
    draft: vi.fn<NamedBranchWrites['draft']>(),
    push: vi.fn<NamedBranchWrites['push']>(),
    publish: vi.fn<NamedBranchWrites['publish']>(),
    fetch: vi.fn<NamedBranchWrites['fetch']>(() => Promise.resolve(undefined)),
    assertWritable: vi.fn<NamedBranchWrites['assertWritable']>(() => Promise.resolve()),
    assertNoSpecificationHere: vi.fn<NamedBranchWrites['assertNoSpecificationHere']>(() =>
      Promise.resolve(),
    ),
    whileNoSpecificationHere: vi.fn((_ref: unknown, action: () => Promise<unknown>) => action()),
    proposedWork: vi.fn<NamedBranchWrites['proposedWork']>(),
  };
  const engine = { context: { project: { projectId: PROJECT } } } as unknown as SpecFlowEngine;
  const app = gitAppFor(granted, {
    ...(options.noEngine ? {} : { engine }),
    changeRequests: { named } as unknown as ChangeRequestSource,
  });
  const send = (
    route: Route,
    more: { readonly payload?: object; readonly branch?: string } = {},
  ) => {
    const { method, path, ...rest } = ROUTES[route];
    const payload = more.payload ?? ('payload' in rest ? rest.payload : undefined);

    return app.inject({
      method,
      url: `/api/repository/branch/${path}?branch=${encodeURIComponent(more.branch ?? NAME)}`,
      ...(payload ? { payload } : {}),
    });
  };

  const untouched = () => {
    for (const write of [named.host, named.push, named.publish, pullBranch, updateNamedBranch]) {
      expect(write).not.toHaveBeenCalled();
    }
  };

  return { app, host, named, send, untouched };
}

describe('the rights', () => {
  it.each(EVERY)('to %s are asked for at the project', async (route) => {
    const { right } = ROUTES[route];
    const others = ALL.filter((one) => one !== right);
    for (const granted of [others, [right], [...others, `${right}@specification`]]) {
      const { send, untouched } = setUp(granted);
      expect([granted, (await send(route)).statusCode]).toEqual([granted, 403]);
      untouched();
    }

    // Enough: the route itself answers.
    const { send, named } = setUp([VIEW, right]);
    named.host.mockResolvedValue({
      status: 'no-remote',
      capabilities: { changeRequests: false, boundMerge: false, mergedHeads: false },
    });
    named.push.mockResolvedValue({ pushed: true, commit: HEAD, state });
    vi.mocked(pullBranch).mockResolvedValue({
      result: { moved: false, reason: 'up-to-date' },
      state,
    });
    vi.mocked(updateNamedBranch).mockResolvedValue({ updated: false, reason: 'up-to-date' });
    expect((await send(route)).statusCode).not.toBe(403);
  });
});

it('are unavailable without an Engine', async () => {
  const { send, untouched } = setUp(ALL, { noEngine: true });
  for (const route of EVERY.filter((one) => one !== 'stage')) {
    const response = await send(route);
    expect([route, response.statusCode, response.json<{ code: string }>().code]).toEqual([
      ...[route, 503, 'ENGINE_UNAVAILABLE'],
    ]);
  }

  untouched();
});

it.each(['push', 'pull', 'create'] as const)(
  '%s takes no body about another branch than the one asked for',
  async (route) => {
    const { send, untouched } = setUp();
    const response = await send(route, { branch: 'feature/two' });
    expect([response.statusCode, response.json<{ code: string }>().code]).toEqual([
      400,
      'BRANCH_UPDATE_INVALID',
    ]);
    untouched();
  },
);

it.each([
  ['create', 'assertWritable'],
  // Only the host acts: SpecFlow is not stricter than it is.
  ['ready', 'assertNoSpecificationHere'],
  ['merge', 'assertNoSpecificationHere'],
  ['close', 'assertNoSpecificationHere'],
] as const)('%s asks no host when %s refuses the branch', async (route, gate) => {
  const { send, named, untouched } = setUp();
  named[gate].mockRejectedValue(
    new BranchRemoteError('BRANCH_BLOCKED', blockers[0]!.summary, { blockers }),
  );
  const response = await send(route);
  expect([response.statusCode, response.json()]).toEqual([
    409,
    {
      error: 'BRANCH_BLOCKED',
      code: 'BRANCH_BLOCKED',
      message: blockers[0]!.summary,
      blockers,
    },
  ]);
  expect(named[gate]).toHaveBeenCalledWith(ref);
  untouched();

  named[gate].mockRejectedValue(
    new BranchUpdateError('BRANCH_UPDATE_NOT_FOUND', 'There is no such branch.'),
  );
  expect((await send(route)).statusCode).toBe(404);
  untouched();
});

describe('push and pull', () => {
  it('get the branch by its name, and the state goes out as this caller may see it', async () => {
    const { send, named } = setUp();
    named.push.mockResolvedValue({ pushed: true, commit: HEAD, state });
    const pushed = await send('push', { payload: { ...seen, publish: true } });
    const shown = {
      ...state,
      fetch: { failure: { kind: 'other' } },
      can: { fetch: false, push: true, pull: true, pullIntegration: false },
    };
    expect([pushed.statusCode, pushed.json()]).toEqual([
      200,
      { pushed: true, commit: HEAD, state: shown },
    ]);
    expect(named.push).toHaveBeenCalledExactlyOnceWith({ ...seen, publish: true, merged: [] });

    const result = { moved: true, from: HEAD, to: 'b'.repeat(40) } as const;
    vi.mocked(pullBranch).mockResolvedValue({ result, state });
    const pulled = await send('pull');
    expect([pulled.statusCode, pulled.json()]).toEqual([200, { result, state: shown }]);
    expect(vi.mocked(pullBranch).mock.calls.map(([, request]) => request)).toEqual([
      { ...seen, merged: [] },
    ]);
  });

  it.each([
    ['push', 'PUSH_BLOCKED', 409],
    ['push', 'PUSH_STALE', 409],
    ['push', 'PUSH_CONFIRMATION_REQUIRED', 409],
    ['push', 'PUSH_FAILED', 503],
    ['pull', 'BRANCH_BLOCKED', 409],
    ['pull', 'PULL_STALE', 409],
  ] as const)('%s is refused with %s, and says why', async (route, code, status) => {
    const { send, named } = setUp();
    const refusal = new BranchRemoteError(code, 'Why.', { blockers, state });
    named.push.mockRejectedValue(refusal);
    vi.mocked(pullBranch).mockRejectedValue(refusal);
    const response = await send(route);
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({
      ...{ code, message: 'Why.', blockers },
      state: { fetch: { failure: { kind: 'other' } }, can: { push: true, pull: true } },
    });
    expect(response.body).not.toContain('C:/work');
  });
});

describe('an update from the integration branch', () => {
  it('gets what the user confirmed, and names uncommitted files to nobody', async () => {
    const { send } = setUp();
    const conflicts = {
      ...({ updated: false, reason: 'conflicts' } as const),
      ...{ paths: ['a.txt'], total: 1 },
    };
    const answers: readonly (readonly [NamedUpdateResult, object])[] = [
      [
        { updated: true, from: HEAD, to: 'b'.repeat(40) },
        { updated: true, from: HEAD, to: 'b'.repeat(40) },
      ],
      [conflicts, conflicts],
      [
        { updated: false, reason: 'dirty', paths: ['secret.txt'] },
        { updated: false, reason: 'dirty' },
      ],
    ];
    for (const [result, shown] of answers) {
      vi.mocked(updateNamedBranch).mockResolvedValueOnce(result);
      const response = await send('update');
      expect([response.statusCode, response.json()]).toEqual([200, shown]);
    }

    expect(vi.mocked(updateNamedBranch).mock.lastCall?.[1]).toEqual({
      ...{ ...ref, ...chosen, merged: [] },
    });
  });

  it.each(['BLOCKED', 'STALE', 'CONFIRMATION_REQUIRED'] as const)(
    'is refused as %s, and says why',
    async (reason) => {
      const code = `BRANCH_UPDATE_${reason}` as const;
      const { send } = setUp();
      const settings = [{ ...blockers[0]!, kind: 'merge-settings' as const, settings: ['x.y'] }];
      vi.mocked(updateNamedBranch).mockRejectedValue(
        new BranchUpdateError(code, 'Why.', { blockers: settings }),
      );
      const response = await send('update');
      expect([response.statusCode, response.json()]).toMatchObject([
        409,
        { code, message: 'Why.', blockers: settings },
      ]);
    },
  );
});

describe('a new pull request', () => {
  const draft = {
    ...{ branch: NAME, head: HEAD, base: 'main' },
    push: { kind: 'new-branch', commits: 2 },
    tasks: [],
    next: false,
    typedTitles: true,
    commits: ['fix: keep the order', 'Add a test'],
  } as const;

  it('starts with the commits of the branch', async () => {
    const { send, named } = setUp();
    named.draft.mockResolvedValue(draft);
    expect((await send('form')).json()).toMatchObject({
      create: 'available',
      form: {
        ...{ branch: NAME, head: HEAD, base: 'main', push: draft.push },
        title: 'feat: one',
        description: '- fix: keep the order\n- Add a test',
      },
    });
    expect(named.draft).toHaveBeenCalledWith(ref, []);

    named.draft.mockResolvedValue(undefined);
    expect((await send('form')).json()).toEqual({ status: 'available', provider, readAt });
  });

  it('is created with the push of the branch by its name, and has a stage meanwhile', async () => {
    const { app, send, host, named } = setUp();
    const push = Promise.withResolvers<{ readonly pushed: boolean }>();
    const reference = { number: 7, reference: '#7', title: 'feat: one', url: 'https://h/7' };
    named.publish.mockImplementation((_publication, onPush) => {
      onPush?.();

      return push.promise;
    });
    host.create.mockResolvedValue({ ok: true, value: { outcome: 'done', value: reference } });

    const created = send('create', { payload: { ...proposal, push: 'new-branch' } });
    const stageOf = async (branch?: string) =>
      (await send('stage', branch === undefined ? {} : { branch })).json<{ stage: string }>().stage;
    await vi.waitFor(async () => expect(await stageOf()).toBe('pushing'));
    // Of another branch, and of a Specification: they do not run it.
    expect(await stageOf('Feature/one')).toBe('unknown');
    push.resolve({ pushed: true });
    const response = await created;
    expect([response.statusCode, response.json()]).toEqual([
      200,
      { result: 'created', pushed: true, changeRequest: reference },
    ]);
    expect(named.publish.mock.lastCall?.[0]).toEqual({
      ...{ branch: NAME, head: HEAD, base: 'main', push: 'new-branch', merged: [] },
    });
    expect(await stageOf()).toBe('unknown');
    await app.close();
  });

  it('says with the refusal of the push what stands in its way', async () => {
    const { send, host, named } = setUp();
    named.publish.mockRejectedValue(new BranchRemoteError('PUSH_BLOCKED', 'Busy.', { blockers }));
    const response = await send('create');
    expect([response.statusCode, response.json()]).toMatchObject([
      409,
      { code: 'PUSH_BLOCKED', blockers },
    ]);
    expect(host.create).not.toHaveBeenCalled();
  });
});

describe('a pull request of the branch', () => {
  it('is made ready, and another number is none of it', async () => {
    const { send, host } = setUp();
    host.markReady.mockResolvedValueOnce({ ok: true, value: { outcome: 'done', value: 'ready' } });
    expect((await send('ready')).json()).toEqual({ result: 'ready' });
    expect(host.markReady).toHaveBeenCalledWith(7, NAME);

    host.markReady.mockResolvedValueOnce({ ok: true, value: undefined });
    const none = await send('ready');
    expect([none.statusCode, none.json<{ code: string }>().code]).toEqual([
      404,
      'CHANGE_REQUEST_NOT_FOUND',
    ]);
  });

  it('is merged only as the user saw it: new commits send nothing', async () => {
    const { send, host, named } = setUp();
    const change = {
      ...{ number: 7, state: 'open', reference: '#7', title: 'feat: one', base: 'main' },
      ...{ url: 'https://h/7', branch: NAME, headCommit: 'b'.repeat(40), draft: false },
      openedAt: readAt,
    } as unknown as HostedChangeRequest;
    host.details.mockResolvedValue({ value: { change }, readAt });
    expect((await send('merge')).json()).toMatchObject({
      result: 'not-merged',
      reason: 'new-commits',
    });
    expect(host.details).toHaveBeenCalledWith(7, NAME, { fresh: true });
    expect(host.merge).not.toHaveBeenCalled();
    expect(named.fetch).not.toHaveBeenCalled();
  });

  it('that was merged already brings a fetch and nothing else', async () => {
    const { send, host, named } = setUp();
    const change = {
      ...{ number: 7, state: 'merged', reference: '#7', title: 'feat: one', base: 'main' },
      ...{ url: 'https://h/7', branch: NAME, headCommit: HEAD, draft: false },
      mergeCommit: 'c'.repeat(40),
    } as unknown as HostedChangeRequest;
    host.details.mockResolvedValue({ value: { change }, readAt });
    expect((await send('merge')).json()).toMatchObject({ result: 'merged' });
    expect(named.fetch).toHaveBeenCalledOnce();
    expect(host.merge).not.toHaveBeenCalled();
  });

  describe('whose work is in the integration branch', () => {
    const at = (more: Partial<HostedChangeRequest> = {}) => ({
      value: {
        change: {
          ...{ number: 7, state: 'open', reference: '#7', title: 'feat: one', base: 'main' },
          ...{ url: 'https://h/7', branch: NAME, headCommit: HEAD, draft: false },
          ...{ baseCommit: 'c'.repeat(40), openedAt: readAt, ...more },
        } as unknown as HostedChangeRequest,
      },
      readAt,
    });
    const integrated = {
      ...({ state: 'integrated', headCommit: HEAD } as const),
      ...{ tip: 'd'.repeat(40), localCommits: 0 },
    };

    /** Everything says that it can be closed. */
    function closing() {
      const all = setUp();
      all.host.details.mockResolvedValue(at());
      all.named.proposedWork.mockResolvedValue(integrated);
      all.host.close.mockResolvedValue({ ok: true, value: { outcome: 'done', value: 'closed' } });

      return all;
    }

    it('is compared under the lock after a fetch, and read again before it is closed', async () => {
      const { send, host, named } = closing();
      const steps: string[] = [];
      const inOrder = (name: string) => () => void steps.push(name);
      named.fetch.mockImplementation(() => Promise.resolve(inOrder('fetch')()));
      host.details.mockImplementation(() => {
        steps.push('look');

        return Promise.resolve(at());
      });
      named.whileNoSpecificationHere.mockImplementation(async (_ref, action) => {
        steps.push('lock');
        const result = await action();
        steps.push('unlock');

        return result;
      });
      named.proposedWork.mockImplementation(() => {
        steps.push('compare');

        return Promise.resolve(integrated);
      });
      host.close.mockImplementation(() => {
        steps.push('close');

        return Promise.resolve({ ok: true, value: { outcome: 'done', value: 'closed' } });
      });

      const response = await send('close');
      expect([response.statusCode, response.json()]).toEqual([200, { result: 'closed' }]);
      expect(steps).toEqual(['look', 'fetch', 'lock', 'compare', 'unlock', 'look', 'close']);
      expect(host.close).toHaveBeenCalledExactlyOnceWith(7, HEAD);
      expect(host.details).toHaveBeenCalledWith(7, NAME, { fresh: true });
      expect(host.expire).toHaveBeenCalled();
    });

    it.each(['closed', 'merged'] as const)('is said to be %s when it is already', async (is) => {
      const { send, host, named } = closing();
      host.details.mockResolvedValueOnce(at({ state: is }));
      expect((await send('close')).json()).toEqual({ result: is });
      expect(named.fetch).not.toHaveBeenCalled();
      // Meanwhile, and at the last moment.
      host.details.mockResolvedValueOnce(at()).mockResolvedValueOnce(at({ state: is }));
      expect((await send('close')).json()).toEqual({ result: is });
      expect(host.close).not.toHaveBeenCalled();
      host.close.mockResolvedValue({ ok: true, value: { outcome: 'done', value: is } });
      expect((await send('close')).json()).toEqual({ result: is });
    });

    it.each([
      ['other-base', 'other-base'],
      ['empty', 'empty'],
      ['work-missing', 'work-missing'],
      ['unknown', 'not-confirmed'],
    ] as const)('stays open when Git says %s', async (reason, said) => {
      const { send, host, named } = closing();
      named.proposedWork.mockResolvedValue({ state: 'not-integrated', reason });
      expect((await send('close')).json()).toEqual({ result: 'not-closed', reason: said });
      expect(host.close).not.toHaveBeenCalled();
    });

    it('stays open when it got commits, or the host or the remote does not answer', async () => {
      const { send, host, named } = closing();
      const failure = { kind: 'unreachable' } as const;
      const pushed = at({ headCommit: 'b'.repeat(40) });
      host.details.mockResolvedValueOnce(pushed);
      const newCommits = { result: 'not-closed', reason: 'new-commits' };
      expect((await send('close')).json()).toEqual(newCommits);
      host.details.mockResolvedValueOnce(at()).mockResolvedValueOnce(pushed);
      expect((await send('close')).json()).toEqual(newCommits);

      host.details.mockResolvedValueOnce(at()).mockResolvedValueOnce(at({ base: 'release' }));
      expect((await send('close')).json()).toEqual({ result: 'not-closed', reason: 'other-base' });

      const hostFailure = { result: 'not-closed', reason: 'host-failure', failure };
      host.details.mockResolvedValueOnce({ failure });
      expect((await send('close')).json()).toEqual(hostFailure);
      host.ofBranch.mockResolvedValueOnce({ failure });
      expect((await send('close')).json()).toEqual(hostFailure);
      named.fetch.mockResolvedValueOnce({ kind: 'other', detail: '' });
      expect((await send('close')).json()).toEqual({ result: 'not-closed', reason: 'not-fetched' });
      expect(host.close).not.toHaveBeenCalled();

      for (const [sent, answer] of [
        [{ ok: false, failure }, hostFailure],
        [{ ok: true, value: { outcome: 'unknown' } }, { result: 'unknown' }],
        [{ ok: true, value: { outcome: 'done', value: 'other-commit' } }, newCommits],
      ] as const) {
        host.close.mockResolvedValueOnce(sent);
        expect((await send('close')).json()).toEqual(answer);
      }

      host.details.mockResolvedValueOnce({ readAt });
      expect((await send('close')).statusCode).toBe(404);
    });

    it('is not closed twice at once', async () => {
      const { send, host } = closing();
      const sent = Promise.withResolvers<Awaited<ReturnType<ChangeRequestHost['close']>>>();
      host.close.mockReturnValue(sent.promise);
      const first = send('close');
      await vi.waitFor(() => expect(host.close).toHaveBeenCalled());
      for (const route of ['close', 'merge'] as const) {
        const second = await send(route);
        expect([second.statusCode, second.json<{ code: string }>().code]).toEqual([
          ...[409, 'CHANGE_REQUEST_BUSY'],
        ]);
      }

      sent.resolve({ ok: true, value: { outcome: 'done', value: 'closed' } });
      expect((await first).json()).toEqual({ result: 'closed' });
    });
  });

  it('is not asked about when the text of the squash is too long', async () => {
    const { send, untouched } = setUp();
    const response = await send('merge', {
      payload: {
        ...decision,
        method: 'squash',
        commitTitle: 'feat: one (#7)',
        commitBody: 'ż'.repeat(40_000),
      },
    });
    expect([response.statusCode, response.json<{ code: string }>().code]).toEqual([
      400,
      'COMMIT_MESSAGE_TOO_LONG',
    ]);
    untouched();
  });

  it('has the text of its squash for everybody who may read it', async () => {
    const { app, host } = setUp([VIEW]);
    const message = { headCommit: HEAD, commitTitle: 'feat: one (#7)', commitBody: '' };
    const url = `/api/repository/branch/change-requests/7/squash-message?branch=${NAME}`;
    host.squashMessage.mockResolvedValueOnce({ value: message, readAt });
    expect((await app.inject(url)).json()).toEqual({
      ...{ status: 'available', provider, readAt, message },
    });
    host.squashMessage.mockResolvedValueOnce({ readAt });
    expect((await app.inject(url)).statusCode).toBe(404);
  });
});
