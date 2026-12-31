import {
  ProjectChangeRequestsSchema,
  ProjectRepositorySchema,
} from '@nevo/specflow-contracts/specs';
import { BranchUpdateError, type ProjectRepository } from '@nevo/specflow-engine';
import { Value } from 'typebox/value';
import { describe, expect, it, vi } from 'vitest';

import { FOREIGN, gitAppFor } from '../hosting/app.test-support';
import type { HostedProject } from '../hosting/port';
import type { ChangeRequestHost, ChangeRequestSource } from '../hosting/source';
import type { ProjectRepositoryReads } from './reads';

const GIT = '/api/repository';
const HOST = '/api/repository/change-requests';
const OWN = '00000000-0000-4000-8000-000000000001';
const VIEW = ['repository.view', 'spec.view'];
const [TIP, HEAD, MAIN] = ['a', 'b', 'c'].map((digit) => digit.repeat(40)) as [
  string,
  string,
  string,
];
const PATH = '/home/somebody/work';
const READ_AT = '2026-12-31T12:00:00.000Z';
const failure = { kind: 'unreachable' } as const;

const state: ProjectRepository = {
  remote: { name: 'origin', host: 'host.example' },
  fetch: { at: READ_AT, failure: { kind: 'other', detail: `fatal: cannot open ${PATH}` } },
  integration: {
    branch: 'main',
    head: HEAD,
    remote: { ref: 'origin/main', head: MAIN },
    comparison: {
      behind: 0,
      ahead: 1,
      commits: [
        {
          sha: HEAD,
          shortSha: HEAD.slice(0, 7),
          subject: 'docs: a page',
          author: { name: 'Ann', email: 'ann@example.com' },
          authoredAt: READ_AT,
          parents: [MAIN],
          merge: false,
          recordsOnly: true,
          specflow: { task: { taskId: 'task-1', specId: FOREIGN }, resolvers: [] },
        },
      ],
    },
  },
  branches: {
    total: 1,
    entries: [
      {
        name: 'feature',
        head: TIP,
        committedAt: READ_AT,
        subject: 'feat: a page',
        notOnRemote: { unknown: true },
        upstream: { ref: 'origin/feature', gone: true },
        worktree: { name: 'work', kind: 'linked', managed: false, rebasing: true },
        specifications: [OWN, FOREIGN].map((specId) => ({
          specId,
          record: { slug: 'a-page', title: `Of ${specId}`, location: 'active' },
        })),
      },
    ],
  },
  detached: [],
  specificationsUnknown: true,
};

const reads: ProjectRepositoryReads = {
  repository: () => Promise.resolve(state),
  heads: () =>
    Promise.resolve({
      integration: { branch: 'main', head: MAIN },
      branches: [
        { name: 'feature', head: TIP },
        { name: 'main', head: MAIN },
      ],
    }),
  commitsMove: () => Promise.reject(new Error('not asked for')),
  contain: (questions) => Promise.resolve(questions.map(() => 'contained')),
};

const open: HostedProject['changes'][number] = {
  number: 7,
  reference: '#7',
  title: 'A page',
  url: 'https://host.example/pull/7',
  draft: false,
  branch: 'feature',
  fork: false,
  base: 'main',
  headCommit: HEAD,
  openedAt: READ_AT,
  merge: 'allowed',
};
const hosted: HostedProject = {
  changes: [
    open,
    { ...open, number: 6, branch: 'feature', fork: true, base: 'main\u202e' },
    { ...open, number: 5, branch: 'feature\u202e' },
  ],
  more: true,
  fork: false,
  integration: { headCommit: MAIN },
};
const { number, reference, title, url } = open;
const merged = new Map([
  [
    'feature',
    {
      changes: [
        { number, reference, title, url, base: 'main', headCommit: HEAD, mergeCommit: MAIN },
      ],
      more: false,
    },
  ],
]);

const host = {
  status: 'ready',
  provider: { id: 'github', name: 'GitHub', term: 'pull-request' },
  project: vi.fn<ChangeRequestHost['project']>(() =>
    Promise.resolve({ value: hosted, readAt: READ_AT }),
  ),
  merged: vi.fn<ChangeRequestHost['merged']>(() =>
    Promise.resolve({ value: merged, readAt: READ_AT }),
  ),
};

const sourceOf = (answer: () => Promise<unknown>) =>
  ({ host: answer }) as unknown as ChangeRequestSource;

const appFor = (granted: readonly string[], project: Partial<ProjectRepositoryReads> = {}) =>
  gitAppFor(granted, {
    changeRequests: sourceOf(() => Promise.resolve(host)),
    project: { ...reads, ...project },
  });

describe('the branches of the project', () => {
  it('are given with what the caller may see and do, and nothing Git printed', async () => {
    const answer = await appFor([...VIEW, 'repository.fetch']).inject(GIT);
    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(Value.Check(ProjectRepositorySchema, answer.json())).toBe(true);
    const [branch] = state.branches.entries;
    const { specflow: _specflow, ...commit } = state.integration!.comparison!.commits[0]!;
    expect(answer.json()).toEqual({
      ...state,
      fetch: { at: READ_AT, failure: { kind: 'other' } },
      integration: {
        ...state.integration,
        comparison: { behind: 0, ahead: 1, commits: [commit] },
      },
      branches: {
        total: 1,
        entries: [
          {
            ...branch,
            specifications: [branch!.specifications[0]],
            specificationsHidden: true,
          },
        ],
      },
      can: { fetch: true, pullIntegration: false },
    });
    expect(answer.body).not.toContain(PATH);
    expect(answer.body).not.toContain(FOREIGN);
  });

  it('do not wait for a host that does not answer', async () => {
    const app = gitAppFor(VIEW, {
      changeRequests: sourceOf(() => new Promise(() => undefined)),
      project: reads,
    });

    expect((await app.inject(GIT)).statusCode).toBe(200);
  });

  it('are refused with Git off, and an unexpected error says nothing', async () => {
    const off = () =>
      Promise.reject(
        new BranchUpdateError('BRANCH_UPDATE_GIT_OFF', 'Git is off for this project.'),
      );
    expect((await appFor(VIEW, { repository: off }).inject(GIT)).statusCode).toBe(422);

    const broken = () => Promise.reject(new Error(`cannot read ${PATH}`));
    const answer = await appFor(VIEW, { repository: broken }).inject(GIT);
    expect(answer.statusCode).toBe(500);
    expect(answer.body).not.toContain(PATH);
  });
});

describe('the pull requests of the project', () => {
  it('are joined with the local branches by their raw names', async () => {
    const answer = await appFor(VIEW).inject(HOST);
    expect(answer.statusCode, answer.body).toBe(200);
    expect(Value.Check(ProjectChangeRequestsSchema, answer.json())).toBe(true);
    expect(host.project).toHaveBeenLastCalledWith('main');
    expect(host.merged).toHaveBeenLastCalledWith(['feature']);
    const { fork: _fork, ...shown } = open;
    expect(answer.json()).toEqual({
      status: 'available',
      provider: host.provider,
      readAt: READ_AT,
      integration: { branch: 'main', headCommit: MAIN },
      changeRequests: [
        { ...shown, localBranch: 'feature', intoIntegration: true },
        // Of a fork, and into a branch that only looks like the integration branch.
        { ...shown, number: 6, fork: true },
        { ...shown, number: 5, intoIntegration: true },
      ],
      more: true,
      merges: {
        readAt: READ_AT,
        branches: [
          {
            name: 'feature',
            head: TIP,
            state: 'merged',
            changeRequest: { number, reference, title, url },
          },
        ],
      },
    });
  });

  it('keep what was read before, without whether it can be merged, when the host fails', async () => {
    host.project.mockResolvedValueOnce({ value: hosted, readAt: READ_AT, failure });
    host.merged.mockResolvedValueOnce({ failure });
    const answer = (await appFor(VIEW).inject(HOST)).json<Record<string, unknown>>();

    expect(answer).toMatchObject({
      readAt: READ_AT,
      failure,
      changeRequests: [{ number: 7 }, {}, {}],
      merges: { failure, branches: [{ name: 'feature', state: 'unknown' }] },
    });
    expect(answer).not.toHaveProperty('changeRequests.0.merge');
    expect(answer).not.toHaveProperty('merges.readAt');
  });

  it.each([
    ['a fork', { ...hosted, fork: true }],
    ['a project the host said nothing of', undefined],
  ])('do not call a branch of %s not merged', async (_name, value) => {
    host.project.mockResolvedValueOnce(value ? { value } : { failure });
    host.merged.mockResolvedValueOnce({
      value: new Map([['feature', { changes: [], more: false }]]),
    });

    expect((await appFor(VIEW).inject(HOST)).json()).toMatchObject({
      merges: { branches: [{ name: 'feature', state: 'unknown' }] },
    });
  });

  it('are asked for without an integration branch, and nothing is asked of what was merged', async () => {
    host.merged.mockClear();
    const heads = () => Promise.resolve({ branches: [{ name: 'feature', head: TIP }] });
    const answer = (await appFor(VIEW, { heads }).inject(HOST)).json<object>();

    expect(host.project).toHaveBeenLastCalledWith(undefined);
    expect(host.merged).not.toHaveBeenCalled();
    expect(answer).toMatchObject({ merges: { branches: [{ state: 'unknown' }] } });
    expect(answer).not.toHaveProperty('integration');
    expect(answer).not.toHaveProperty('changeRequests.0.intoIntegration');
  });

  it('are not there without a host, and Git is not asked then', async () => {
    const heads = vi.fn<ProjectRepositoryReads['heads']>();
    const app = gitAppFor(VIEW, {
      changeRequests: sourceOf(() => Promise.resolve({ status: 'no-remote' })),
      project: { ...reads, heads },
    });

    expect((await app.inject(HOST)).json()).toEqual({ status: 'unavailable', reason: 'no-remote' });
    expect(heads).not.toHaveBeenCalled();
  });
});

it.each([GIT, HOST])('needs `repository.view` for %s, and an Engine', async (url) => {
  expect((await appFor(['spec.view', 'repository.fetch']).inject(url)).statusCode).toBe(403);
  const answer = await gitAppFor(VIEW, {}).inject(url);
  expect(answer.statusCode).toBe(503);
  expect(answer.json()).toEqual({ code: 'ENGINE_UNAVAILABLE', error: 'ENGINE_UNAVAILABLE' });
});
