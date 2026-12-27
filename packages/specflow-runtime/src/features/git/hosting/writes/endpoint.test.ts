import { BranchUpdateError, type SpecFlowEngine } from '@nevo/specflow-engine';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FOREIGN, gitAppFor, PROJECT } from '../app.test-support';
import type { HostedChangeRequest } from '../port';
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
const body = {
  branch: 'feature/a',
  head: HEAD,
  base: 'main',
  title: 'feat: a page',
  description: '',
  draft: false,
};
const open = { number: 7, state: 'open', reference: '#7' } as HostedChangeRequest;

afterEach(() => {
  vi.resetAllMocks();
});

function setUp(granted: readonly string[] = DEVELOPER) {
  occupants.mockResolvedValue([{ specId: SPEC }]);
  const host = {
    status: 'ready' as const,
    provider,
    lastOfBranch: vi.fn(),
    details: vi.fn(),
    current: vi.fn(),
    ofBranch: vi.fn<ChangeRequestHost['ofBranch']>(() =>
      Promise.resolve({ value: { changes: [], fork: false }, readAt }),
    ),
    template: vi.fn<ChangeRequestHost['template']>(() =>
      Promise.resolve({ value: '## Summary\n', readAt }),
    ),
    create: vi.fn<ChangeRequestHost['create']>(),
    markReady: vi.fn<ChangeRequestHost['markReady']>(),
  };
  const source = {
    host: vi.fn<ChangeRequestSource['host']>(() => Promise.resolve(host)),
    branchOf: vi.fn<ChangeRequestSource['branchOf']>(() =>
      Promise.resolve({ branch: 'feature/a', integration: 'main' }),
    ),
    behind: vi.fn<ChangeRequestSource['behind']>(),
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
    publish: vi.fn<ChangeRequestSource['publish']>(),
  };
  const engine = { context: { project: { projectId: PROJECT } } } as unknown as SpecFlowEngine;
  const app = gitAppFor(granted, { engine, changeRequests: source });

  return {
    host,
    source,
    form: () => app.inject(`${ROUTE}/new`),
    create: (payload: object = body) => app.inject({ method: 'POST', url: ROUTE, payload }),
    ready: (number = '7') => app.inject({ method: 'POST', url: `${ROUTE}/${number}/ready` }),
  };
}

it.each([[['repository.view']], [['spec.push-branch']]])(
  'are not for a caller with only %j',
  async (granted) => {
    const { source, form, create, ready } = setUp(granted);

    for (const response of [await form(), await create(), await ready()]) {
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
    host.ofBranch.mockResolvedValueOnce({ value: { changes: [open], fork: false }, readAt });
    expect((await form()).json()).toEqual(none);
    host.ofBranch.mockResolvedValueOnce({ value: { changes: [], fork: true }, readAt });
    expect((await form()).json()).toEqual(none);
    const failure = { kind: 'timeout' } as const;
    host.ofBranch.mockResolvedValueOnce({ value: { changes: [], fork: false }, readAt, failure });
    expect((await form()).json()).toEqual({ ...none, failure });
    source.host.mockResolvedValueOnce({ status: 'no-remote' });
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
  ])('refuses the request with %j', async (fields) => {
    const { source, create } = setUp();

    expect((await create({ ...body, ...fields })).statusCode).toBe(400);
    expect(source.host).not.toHaveBeenCalled();
  });

  it('answers what is missing with a code, before anything is sent', async () => {
    const { host, source, create } = setUp();
    source.host.mockResolvedValueOnce({ status: 'switched-off' });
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
