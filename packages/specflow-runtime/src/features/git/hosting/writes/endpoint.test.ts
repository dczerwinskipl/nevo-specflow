import type { AddressInfo } from 'node:net';

import { BranchUpdateError, type SpecFlowEngine } from '@nevo/specflow-engine';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FOREIGN, gitAppFor, PROJECT } from '../app.test-support';
import type { HostedChangeRequest } from '../port';
import { NO_CAPABILITIES } from '../registry';
import type { ChangeRequestHost, ChangeRequestSource } from '../source';

const occupants = vi.hoisted(() => vi.fn<() => Promise<readonly { readonly specId: string }[]>>());

vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  readBranchUpdateOccupants: occupants,
}));

const SPEC = '00000000-0000-4000-8000-000000000001';
const ROUTE = `/api/specs/${SPEC}/change-requests`;
const DEVELOPER = ['spec.push-branch', 'repository.view'];
const HEAD = 'a'.repeat(40);
const provider = { id: 'github', name: 'GitHub', term: 'pull-request' } as const;
const readAt = '2026-12-26T18:00:00.000Z';
const OPERATION = '00000000-0000-4000-8000-00000000000a';
const body = {
  operationId: OPERATION,
  branch: 'feature/a',
  head: HEAD,
  base: 'main',
  title: 'feat: a page',
  description: '',
  draft: false,
};
const decision = { headCommit: HEAD, base: 'main', via: 'merge', method: 'rebase' };
const open = {
  number: 7,
  state: 'open',
  reference: '#7',
  title: 'feat: a page',
  url: 'https://github.com/team/app/pull/7',
  base: 'main',
} as HostedChangeRequest;

afterEach(() => {
  vi.resetAllMocks();
});

function setUp(granted: readonly string[] = DEVELOPER) {
  occupants.mockResolvedValue([{ specId: SPEC }]);
  const host = {
    status: 'ready' as const,
    provider,
    capabilities: { changeRequests: true, boundMerge: true, mergedHeads: true },
    repository: { host: 'github.com', path: 'team/app' },
    lastOfBranch: vi.fn(),
    details: vi.fn<ChangeRequestHost['details']>(),
    squashMessage: vi.fn(),
    current: vi.fn(),
    project: vi.fn(),
    merged: vi.fn(),
    ofBranch: vi.fn<ChangeRequestHost['ofBranch']>(() =>
      Promise.resolve({ value: { changes: [], fork: false }, readAt }),
    ),
    template: vi.fn<ChangeRequestHost['template']>(() =>
      Promise.resolve({ value: '## Summary\n', readAt }),
    ),
    create: vi.fn<ChangeRequestHost['create']>(),
    markReady: vi.fn<ChangeRequestHost['markReady']>(),
    merge: vi.fn<ChangeRequestHost['merge']>(),
    mergeResult: vi.fn<ChangeRequestHost['mergeResult']>(),
    close: vi.fn<ChangeRequestHost['close']>(),
    expire: vi.fn<ChangeRequestHost['expire']>(),
  };
  const source = {
    host: vi.fn<ChangeRequestSource['host']>(() => Promise.resolve(host)),
    closedBranchOf: () => Promise.resolve(undefined),
    isBeingClosed: vi.fn<ChangeRequestSource['isBeingClosed']>(() => Promise.resolve(false)),
    branchOf: vi.fn<ChangeRequestSource['branchOf']>(() =>
      Promise.resolve({ branch: 'feature/a', integration: 'main' }),
    ),
    behind: vi.fn<ChangeRequestSource['behind']>(),
    ranges: vi.fn<ChangeRequestSource['ranges']>(() => Promise.resolve([])),
    creatable: vi.fn<ChangeRequestSource['creatable']>(),
    branches: vi.fn<ChangeRequestSource['branches']>(),
    draft: vi.fn<ChangeRequestSource['draft']>(() =>
      Promise.resolve({
        branch: 'feature/a',
        head: HEAD,
        base: 'main',
        push: { kind: 'new-branch', commits: 4 },
        specification: 'Calendar',
        tasks: ['Add a page'],
        next: false,
        typedTitles: true,
      }),
    ),
    push: vi.fn<ChangeRequestSource['push']>(),
    publish: vi.fn<ChangeRequestSource['publish']>(),
    fetch: vi.fn<ChangeRequestSource['fetch']>(() => Promise.resolve(undefined)),
    fetchHeads: vi.fn<ChangeRequestSource['fetchHeads']>(),
  };
  const engine = { context: { project: { projectId: PROJECT } } } as unknown as SpecFlowEngine;
  const foreign = new Set([FOREIGN]);
  const app = gitAppFor(granted, { engine, changeRequests: source }, foreign);

  return {
    app,
    host,
    source,
    foreign,
    stage: (specId = SPEC, operationId = OPERATION) =>
      app.inject(`/api/specs/${specId}/change-requests/new/${operationId}/stage`),
    form: () => app.inject(`${ROUTE}/new`),
    create: (payload: object = body) => app.inject({ method: 'POST', url: ROUTE, payload }),
    merge: (payload: object = decision) =>
      app.inject({ method: 'POST', url: `${ROUTE}/7/merge`, payload }),
    ready: (number = '7') => app.inject({ method: 'POST', url: `${ROUTE}/${number}/ready` }),
  };
}

it.each([[['repository.view']], [['spec.push-branch']]])(
  'are not for a caller with only %j',
  async (granted) => {
    const { source, form, create, ready, stage } = setUp(granted);

    for (const response of [await form(), await create(), await ready(), await stage()]) {
      expect(response.statusCode).toBe(403);
    }

    expect(source.host).not.toHaveBeenCalled();
  },
);

it('need the capability on every Specification of the checkout', async () => {
  const { source, form, create, ready } = setUp();
  occupants.mockResolvedValue([{ specId: SPEC }, { specId: FOREIGN }]);

  for (const response of [await form(), await create(), await ready()]) {
    expect(response.statusCode).toBe(403);
  }

  expect(source.host).not.toHaveBeenCalled();
});

it('are refused while the Specification is being closed, before the host is asked', async () => {
  const { source, host, form, create, ready, merge } = setUp([
    ...DEVELOPER,
    'spec.merge-change-request',
  ]);
  source.isBeingClosed.mockResolvedValue(true);

  for (const response of [await create(), await ready(), await merge()]) {
    expect([response.statusCode, response.json()]).toEqual([
      409,
      { error: 'CHANGE_REQUEST_BUSY', code: 'CHANGE_REQUEST_BUSY', reason: 'closing' },
    ]);
  }

  expect(source.host).not.toHaveBeenCalled();
  expect((await form()).json()).toEqual({ status: 'available', provider, readAt });

  // Cancelled: every one gets to the host again.
  source.isBeingClosed.mockResolvedValue(false);
  const failure = { kind: 'timeout' } as const;
  host.ofBranch.mockResolvedValue({ failure });
  host.markReady.mockResolvedValue({ ok: false, failure });
  host.details.mockResolvedValue({ failure });
  for (const response of [await create(), await ready(), await merge()]) {
    expect([response.statusCode, response.json()]).toMatchObject([200, { failure }]);
  }
});

describe('the form of a new pull request', () => {
  it('starts with the branch, what a push sends and the texts', async () => {
    const response = await setUp().form();

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({
      status: 'available',
      provider,
      readAt,
      create: 'available',
      form: {
        branch: 'feature/a',
        head: HEAD,
        base: 'main',
        push: { kind: 'new-branch', commits: 4 },
        title: 'feat: calendar',
        description: '- Add a page\n\n## Summary\n\nCalendar',
      },
    });
  });

  it('says that the template is missing', async () => {
    const { host, form } = setUp();
    host.template.mockResolvedValue({ failure: { kind: 'timeout' } });

    expect((await form()).json()).toMatchObject({
      failure: { kind: 'timeout' },
      form: { description: '- Add a page' },
    });
  });

  it('is absent when no new one can be created, or it is not known', async () => {
    const { host, source, form } = setUp();
    source.draft.mockResolvedValueOnce('update-first');
    expect((await form()).json()).toEqual({
      status: 'available',
      provider,
      readAt,
      create: 'update-first',
    });

    const none = { status: 'available', provider, readAt };
    host.ofBranch.mockResolvedValueOnce({
      value: { changes: [], fork: false, moved: true },
      readAt,
    });
    expect((await form()).json()).toEqual({ ...none, failure: { kind: 'moved' } });
    host.ofBranch.mockResolvedValueOnce({ value: { changes: [open], fork: false }, readAt });
    expect((await form()).json()).toEqual(none);
    host.ofBranch.mockResolvedValueOnce({ value: { changes: [], fork: true }, readAt });
    expect((await form()).json()).toEqual(none);
    const failure = { kind: 'timeout' } as const;
    host.ofBranch.mockResolvedValueOnce({ value: { changes: [], fork: false }, readAt, failure });
    expect((await form()).json()).toEqual({ ...none, failure });
    source.host.mockResolvedValueOnce({
      status: 'no-remote',
      capabilities: NO_CAPABILITIES,
    });
    expect((await form()).json()).toEqual({ status: 'unavailable', reason: 'no-remote' });
  });
});

describe('creating', () => {
  it.each([
    { title: '  ' },
    { title: 'two\nlines' },
    { title: 'x'.repeat(257) },
    { head: 'main' },
    { bypass: true },
    { operationId: 'one' },
    { operationId: undefined },
  ])('refuses the request with %j', async (fields) => {
    const { source, create } = setUp();

    expect((await create({ ...body, ...fields })).statusCode).toBe(400);
    expect(source.host).not.toHaveBeenCalled();
  });

  it('answers what is missing with a code, before anything is sent', async () => {
    const { host, source, create } = setUp();
    source.host.mockResolvedValueOnce({ status: 'switched-off', capabilities: NO_CAPABILITIES });
    const unavailable = await create();
    expect([unavailable.statusCode, unavailable.json()]).toEqual([
      409,
      {
        error: 'CHANGE_REQUEST_UNAVAILABLE',
        code: 'CHANGE_REQUEST_UNAVAILABLE',
        reason: 'switched-off',
      },
    ]);

    source.publish.mockRejectedValueOnce(
      new BranchUpdateError('BRANCH_UPDATE_UNAVAILABLE', 'No checkout.'),
    );
    const refused = await create();
    expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([
      422,
      'BRANCH_UPDATE_UNAVAILABLE',
    ]);
    expect(host.create).not.toHaveBeenCalled();
  });

  it('says with each refusal after the push that commits were pushed', async () => {
    const { host, source, create } = setUp();
    const at = (head: string) => ({ value: { changes: [], fork: false, head }, readAt });
    const theirs = 'f'.repeat(40);
    const failure = { kind: 'unreachable', detail: '' } as const;
    const refuseAfter = async (pushed: boolean) => {
      // Somebody pushed: just after this push, or since the last fetch.
      host.ofBranch.mockResolvedValueOnce(at(pushed ? HEAD : theirs));
      host.ofBranch.mockResolvedValueOnce(at(theirs));
      source.publish.mockResolvedValueOnce({ pushed });
      const response = await create();
      host.ofBranch.mockReset();
      const { code, reason, ...body } = response.json<Record<string, unknown>>();

      return { status: response.statusCode, code, reason, pushed: body.pushed };
    };

    const refusals = async (pushed: boolean) => {
      const answers: unknown[] = [];
      source.fetch.mockResolvedValueOnce(failure);
      answers.push(await refuseAfter(pushed));
      source.creatable.mockResolvedValueOnce('pull-first');
      answers.push(await refuseAfter(pushed));
      source.creatable.mockResolvedValueOnce('available');
      answers.push(await refuseAfter(pushed));
      source.creatable.mockRejectedValueOnce(
        new BranchUpdateError('BRANCH_UPDATE_UNAVAILABLE', 'No checkout.'),
      );
      answers.push(await refuseAfter(pushed));

      return answers;
    };

    const expected = (pushed?: true) => [
      { status: 503, code: 'PUSH_FAILED', reason: undefined, pushed },
      { status: 409, code: 'CHANGE_REQUEST_UNAVAILABLE', reason: 'pull-first', pushed },
      { status: 409, code: 'CHANGE_REQUEST_STALE', reason: undefined, pushed },
      { status: 422, code: 'BRANCH_UPDATE_UNAVAILABLE', reason: undefined, pushed },
    ];
    expect(await refusals(true)).toEqual(expected(true));
    expect(await refusals(false)).toEqual(expected());
    expect(host.create).not.toHaveBeenCalled();
  });
});

it('goes on without its client, and no other request pushes or creates meanwhile', async () => {
  const { app, host, source, create, stage } = setUp();
  const push = Promise.withResolvers<{ readonly pushed: boolean }>();
  source.publish.mockReturnValueOnce(push.promise);
  host.create.mockResolvedValueOnce({ ok: true, value: { outcome: 'done', value: open } });
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    const gone = new Promise<void>((resolve) => {
      app.server.once('connection', (socket) => socket.once('close', () => resolve()));
    });
    const client = new AbortController();
    const left = fetch(`http://127.0.0.1:${String(port)}${ROUTE}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: client.signal,
    }).catch((error: unknown) => (error as Error).name);
    await vi.waitFor(() => {
      expect(source.publish).toHaveBeenCalledOnce();
    });
    client.abort();
    expect(await left).toBe('AbortError');
    await gone;

    // The same request again, and one of another window.
    for (const operationId of [OPERATION, '00000000-0000-4000-8000-00000000000b']) {
      const second = await create({ ...body, operationId });
      expect([second.statusCode, second.json<{ code: string }>().code]).toEqual([
        409,
        'CHANGE_REQUEST_BUSY',
      ]);
    }

    expect((await stage()).json()).toMatchObject({ stage: 'checking' });
    push.resolve({ pushed: true });
    await vi.waitFor(async () => {
      expect((await stage()).json()).toMatchObject({ stage: 'unknown' });
    });
    expect(source.publish).toHaveBeenCalledOnce();
    expect(host.create).toHaveBeenCalledOnce();

    // Whoever asks after it gets the one that was created.
    host.ofBranch.mockResolvedValue({ value: { changes: [open], fork: false }, readAt });
    expect((await create()).json()).toMatchObject({
      result: 'exists',
      changeRequest: { number: 7 },
    });
    expect(host.create).toHaveBeenCalledOnce();
  } finally {
    await app.close();
  }
});

describe('the stage of a creation', () => {
  const OTHER = '00000000-0000-4000-8000-000000000003';

  /** A creation that waits in its push, or before it, until it is let go. */
  const start = (setup: ReturnType<typeof setUp>) => {
    const push = Promise.withResolvers<void>();
    const end = Promise.withResolvers<{ readonly pushed: boolean }>();
    setup.source.publish.mockImplementationOnce(async (_publication, onPush) => {
      await push.promise;
      onPush?.();

      return end.promise;
    });
    const answer = setup.create();

    return { answer: answer.then((response) => response), push, end };
  };

  const isAt = (setup: ReturnType<typeof setUp>, stage: string) =>
    vi.waitFor(async () => {
      expect((await setup.stage()).json()).toEqual({ operationId: OPERATION, stage });
    });

  it('follows the creation and is unknown before and after it', async () => {
    const setup = setUp();
    const sent = Promise.withResolvers<Awaited<ReturnType<ChangeRequestHost['create']>>>();
    setup.host.create.mockReturnValueOnce(sent.promise);
    const before = await setup.stage();
    expect([before.statusCode, before.headers['cache-control']]).toEqual([200, 'no-store']);
    expect(before.json()).toEqual({ operationId: OPERATION, stage: 'unknown' });
    expect(setup.source.host).not.toHaveBeenCalled();

    const { answer, push, end } = start(setup);
    await isAt(setup, 'checking');
    push.resolve();
    await isAt(setup, 'pushing');

    // The same request again is refused and takes nothing away from the first one.
    expect((await setup.create()).json()).toMatchObject({ code: 'CHANGE_REQUEST_BUSY' });
    await isAt(setup, 'pushing');

    end.resolve({ pushed: true });
    await isAt(setup, 'creating');
    // The host was asked by the creation and by the refused one, never for a stage.
    expect(setup.source.host).toHaveBeenCalledTimes(2);
    sent.resolve({ ok: false, failure: { kind: 'forbidden' } });
    expect((await answer).json()).toMatchObject({ result: 'not-created' });
    await isAt(setup, 'unknown');
  });

  it('is unknown after a refusal, also of a host that cannot be read', async () => {
    const setup = setUp();
    const { answer, push, end } = start(setup);
    push.resolve();
    await isAt(setup, 'pushing');
    end.reject(new BranchUpdateError('BRANCH_UPDATE_UNAVAILABLE', 'No checkout.'));
    expect((await answer).statusCode).toBe(422);
    await isAt(setup, 'unknown');

    setup.source.host.mockRejectedValueOnce(new Error('no repository'));
    expect((await setup.create()).statusCode).toBe(500);
    await isAt(setup, 'unknown');
  });

  it('is only of its Specification, for who may create in the whole checkout', async () => {
    const setup = setUp();
    occupants.mockResolvedValue([{ specId: SPEC }, { specId: OTHER }]);
    const { answer, push, end } = start(setup);
    await isAt(setup, 'checking');
    expect((await setup.stage(OTHER)).json()).toEqual({ operationId: OPERATION, stage: 'unknown' });
    expect((await setup.stage(FOREIGN)).statusCode).toBe(403);
    expect((await setup.stage(SPEC, 'one')).statusCode).toBe(400);

    setup.foreign.add(OTHER);
    expect((await setup.stage()).statusCode).toBe(403);

    push.resolve();
    end.reject(new BranchUpdateError('BRANCH_UPDATE_UNAVAILABLE', 'No checkout.'));
    await answer;
  });
});

describe('ready for review', () => {
  it('answers each result of the host', async () => {
    const { host, ready } = setUp();
    const results: unknown[] = [];
    for (const answer of [
      { ok: true, value: { outcome: 'done', value: 'ready' } },
      { ok: true, value: { outcome: 'refused', reason: 'not-open' } },
      { ok: true, value: { outcome: 'unknown' } },
      { ok: false, failure: { kind: 'forbidden' } },
    ] as const) {
      host.markReady.mockResolvedValueOnce(answer);
      results.push((await ready()).json());
    }

    expect(results).toEqual([
      { result: 'ready' },
      { result: 'not-changed', reason: 'not-open' },
      { result: 'unknown' },
      { result: 'not-changed', reason: 'host-failure', failure: { kind: 'forbidden' } },
    ]);
    expect(host.markReady).toHaveBeenCalledWith(7, 'feature/a');
  });

  it('knows only the ones of the branch', async () => {
    const { host, source, ready } = setUp();
    host.markReady.mockResolvedValueOnce({ ok: true, value: undefined });
    const other = await ready();
    expect([other.statusCode, other.json<{ code: string }>().code]).toEqual([
      404,
      'CHANGE_REQUEST_NOT_FOUND',
    ]);
    source.branchOf.mockResolvedValueOnce({});
    expect((await ready()).statusCode).toBe(404);
    expect((await ready('0')).statusCode).toBe(400);
    expect(host.markReady).toHaveBeenCalledOnce();
  });
});

describe('merging', () => {
  const MERGER = ['spec.merge-change-request', 'repository.view'];
  const merged: HostedChangeRequest = {
    number: 7,
    reference: '#7',
    title: 'feat: a page',
    url: 'https://github.com/team/app/pull/7',
    state: 'merged',
    draft: false,
    base: 'main',
    openedAt: readAt,
    branch: 'feature/a',
    headCommit: HEAD,
    baseCommit: 'b'.repeat(40),
  };

  it('needs a capability of its own, on every Specification of the checkout', async () => {
    const { source, merge } = setUp(DEVELOPER);
    expect((await merge()).statusCode).toBe(403);
    const shared = setUp(MERGER);
    occupants.mockResolvedValue([{ specId: SPEC }, { specId: FOREIGN }]);
    expect((await shared.merge()).statusCode).toBe(403);
    expect(source.host).not.toHaveBeenCalled();
    expect(shared.source.host).not.toHaveBeenCalled();
  });

  it('makes every read new and fetches when it is merged, and only then', async () => {
    const { host, source, merge } = setUp(MERGER);
    host.details.mockResolvedValue({ value: { change: merged }, readAt });
    source.fetch.mockImplementation(() => {
      expect(host.expire).toHaveBeenCalledOnce();

      return Promise.reject(new Error('no network'));
    });
    expect((await merge()).json()).toEqual({ result: 'merged' });
    expect(source.fetch).toHaveBeenCalledOnce();

    host.details.mockResolvedValue({ value: { change: { ...merged, state: 'closed' } }, readAt });
    expect((await merge()).json()).toMatchObject({ result: 'not-merged', reason: 'not-open' });
    expect(source.fetch).toHaveBeenCalledOnce();
  });

  it('answers 409 while it is merged and 404 for one of another branch', async () => {
    const { host, merge } = setUp(MERGER);
    let answer: (() => void) | undefined;
    host.details.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => {
            resolve({ readAt });
          };
        }),
    );
    const first = merge();
    await vi.waitFor(() => {
      expect(answer).toBeDefined();
    });
    const second = await merge();
    expect([second.statusCode, second.json<{ code: string }>().code]).toEqual([
      409,
      'CHANGE_REQUEST_BUSY',
    ]);
    answer!();
    expect((await first).statusCode).toBe(404);
  });

  it('gives the host the text as it is, and none that the host would cut', async () => {
    const { host, merge } = setUp(MERGER);
    host.details.mockResolvedValue({ value: { change: { ...merged, state: 'closed' } }, readAt });
    const text = (commitBody: string) => ({
      ...decision,
      method: 'squash',
      commitTitle: 'feat: a page (#7)',
      commitBody,
    });

    expect((await merge(text('\tWhy\n\nCloses #12'))).statusCode).toBe(200);
    // The first ones have two bytes each.
    for (const long of ['ż'.repeat(33_000), 'x'.repeat(70_000)]) {
      const refused = await merge(text(long));
      expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([
        400,
        'COMMIT_MESSAGE_TOO_LONG',
      ]);
    }

    expect(host.details).toHaveBeenCalledOnce();
  });

  it.each([
    { bypassRules: true },
    { method: 'octopus' },
    { commitTitle: 'only for a squash' },
    { via: 'queue' },
    { withoutCi: 'passed' },
    { headCommit: 'main' },
    { method: 'squash', commitTitle: 'without a body' },
    { method: 'squash', commitBody: 'without a title' },
    { method: 'squash', commitTitle: 'a\u0007', commitBody: '' },
    { method: 'squash', commitTitle: 'a', commitBody: 'one\r\ntwo' },
  ])('refuses a request with %j', async (fields) => {
    const { source, merge } = setUp(MERGER);
    expect((await merge({ ...decision, ...fields })).statusCode).toBe(400);
    expect(source.host).not.toHaveBeenCalled();
  });
});
