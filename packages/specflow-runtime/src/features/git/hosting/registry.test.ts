import type { ProjectHosting } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { mergeStateOf } from './merge-rule';
import type { GitHostingProvider, HostedChangeRequest } from './port';
import { createHostingReads } from './reads';
import { chooseHosting, HOSTING_PROVIDERS, NO_CAPABILITIES } from './registry';

const project = (
  host: string | undefined,
  settings: ProjectHosting['settings'] = {},
): ProjectHosting => ({
  enabled: true,
  settings,
  ...(host === undefined ? {} : { repository: { host, path: 'team/app' } }),
});

/** The status with the host, and the provider of a host that can be read. */
function chosen(hosting: ProjectHosting) {
  const choice = chooseHosting(hosting);

  return choice.status === 'ready'
    ? [choice.status, choice.repository.host, choice.provider.identity.id]
    : [choice.status, choice.host, choice.provider?.id];
}

describe('the provider of a project', () => {
  it.each([
    ['github.com', 'github.com'],
    ['ssh.github.com', 'github.com'],
    ['company.ghe.com', 'company.ghe.com'],
  ])('is recognised by the public host %s', (remote, host) => {
    expect(chosen(project(remote))).toEqual(['ready', host, 'github']);
  });

  it.each(['gitlab.com', 'altssh.gitlab.com'])('is not supported yet on %s', (remote) => {
    expect(chosen(project(remote))).toEqual(['unsupported', 'gitlab.com', 'gitlab']);
  });

  it.each([
    'git.example.com',
    'github.com.example.com',
    'evil-github.com',
    'github.com:8443',
    'a.b.ghe.com',
    'ghe.com',
  ])('is unknown for %s', (remote) => {
    expect(chosen(project(remote))).toEqual(['unknown-host', remote, undefined]);
  });

  it('is the configured one on an own host', () => {
    expect(chosen(project('git.example.com', { provider: 'github' }))).toEqual([
      'ready',
      'git.example.com',
      'github',
    ]);
    expect(
      chosen(project('ssh.example.com', { provider: 'github', host: 'git.example.com:8443' })),
    ).toEqual(['ready', 'git.example.com:8443', 'github']);
    expect(chosen(project('git.example.com', { provider: 'gitlab' }))).toEqual([
      'unsupported',
      'git.example.com',
      'gitlab',
    ]);
  });

  it('is absent without Git, a remote or the wish for one', () => {
    expect(chooseHosting({ ...project('github.com'), enabled: false })).toEqual({
      status: 'git-off',
      capabilities: NO_CAPABILITIES,
    });
    expect(chooseHosting(project('github.com', { provider: 'none' }))).toEqual({
      status: 'switched-off',
      capabilities: NO_CAPABILITIES,
    });
    expect(chooseHosting(project(undefined, { provider: 'github' }))).toEqual({
      status: 'no-remote',
      capabilities: NO_CAPABILITIES,
    });
  });
});

describe('what the host can do', () => {
  const all = { changeRequests: true, boundMerge: true, mergedHeads: true };

  it.each([
    ['github.com', {}, all],
    ['git.example.com', { provider: 'github' }, all],
    ['gitlab.com', {}, NO_CAPABILITIES],
    ['git.example.com', {}, NO_CAPABILITIES],
    ['github.com', { provider: 'none' }, NO_CAPABILITIES],
  ] as const)('on %s with %j', (host, settings, capabilities) => {
    expect(chooseHosting(project(host, settings)).capabilities).toEqual(capabilities);
  });

  it('is what its provider declares, also when that is not everything', () => {
    const { capabilities } = chooseHosting(project('gitlab.com'), [gitLab]);

    expect(capabilities).toEqual({ changeRequests: true, boundMerge: false, mergedHeads: true });
  });

  it('stays the same without a sign-in, which is a request that fails', async () => {
    const choice = chooseHosting(project('github.com'));
    if (choice.status !== 'ready') {
      throw new Error(choice.status);
    }

    const reads = createHostingReads({ credential: () => Promise.resolve({ kind: 'program' }) });
    const target = { ...choice, settings: {} };
    const signedOut = { failure: { kind: 'no-credentials' } };

    expect(choice.capabilities).toEqual(all);
    expect(await reads.ofBranch(target, 'feature/a')).toMatchObject(signedOut);
    expect(
      await reads.write(target, (provider, request) => provider.close(request, 12, 'a'.repeat(40))),
    ).toMatchObject({ ok: false, ...signedOut });
  });
});

/**
 * GitLab as the port would take it: groups in the path, `!12`, stages, a manual job. Only this test
 * has it; it fails to compile or to read when the port fits GitHub alone.
 */
const gitLab: GitHostingProvider = {
  identity: { id: 'gitlab', name: 'GitLab', term: 'merge-request' },
  recognises: (host) => (host === 'gitlab.com' ? host : undefined),
  // As if the user had to merge there.
  capabilities: { changeRequests: true, boundMerge: false, mergedHeads: true },
  program: {
    command: 'glab',
    name: 'GitLab CLI',
    tokenArguments: (host) => ['config', 'get', 'token', '--host', host],
    signInCommand: (host) => `glab auth login --hostname ${host}`,
    tokenVariables: ['GITLAB_TOKEN', 'GITLAB_ACCESS_TOKEN', 'OAUTH_TOKEN'],
  },
  list: ({ repository }, branches) =>
    Promise.resolve({
      ok: true,
      value: {
        fork: false,
        moved: false,
        heads: new Map(),
        branches: new Map(branches.map((branch) => [branch, [mergeRequest(repository, branch)]])),
      },
    }),
  project: ({ repository }) => {
    const { baseCommit: _base, state: _state, ...change } = mergeRequest(repository, 'feature/a');

    return Promise.resolve({
      ok: true,
      value: {
        changes: [{ ...change, author: 'ann', fork: false, merge: 'refused' }],
        more: false,
        fork: false,
        // The newest pipeline of the branch.
        integration: { headCommit: 'c'.repeat(40), ...(change.ci ? { ci: change.ci } : {}) },
      },
    });
  },
  merged: ({ repository }, branches) =>
    Promise.resolve({
      ok: true,
      value: new Map(
        branches.map((branch) => [
          branch,
          { changes: [mergeRequest(repository, branch)], more: false },
        ]),
      ),
    }),
  read: ({ repository }) =>
    Promise.resolve({
      ok: true,
      value: {
        change: mergeRequest(repository, 'feature/a'),
        checks: [
          { id: '1', name: 'unit', group: 'test', required: true, state: 'passed' },
          { id: '2', name: 'production', group: 'deploy', required: false, state: 'waiting' },
        ],
      },
    }),
  squashMessage: () => Promise.resolve({ ok: true, value: undefined }),
  template: () => Promise.resolve({ ok: true, value: undefined }),
  create: ({ repository }, { branch }) =>
    Promise.resolve({
      ok: true,
      value: { outcome: 'done', value: mergeRequest(repository, branch) },
    }),
  markReady: () => Promise.resolve({ ok: true, value: { outcome: 'done', value: 'ready' } }),
  // GitLab answers when it is merged.
  merge: () =>
    Promise.resolve({ ok: true, value: { outcome: 'done', value: { state: 'merged' } } }),
  mergeResult: () => Promise.resolve({ ok: true, value: { outcome: 'unknown' } }),
  close: () => Promise.resolve({ ok: true, value: { outcome: 'done', value: 'closed' } }),
};

function mergeRequest(
  { host, path }: { readonly host: string; readonly path: string },
  branch: string,
): HostedChangeRequest {
  const change = {
    number: 12,
    reference: '!12',
    title: 'Add a page',
    url: `https://${host}/${path}/-/merge_requests/12`,
    state: 'open',
    draft: false,
    base: 'main',
    openedAt: '2026-12-26T10:00:00.000Z',
    branch,
    headCommit: 'a'.repeat(40),
    baseCommit: 'b'.repeat(40),
    ci: { result: 'passed', required: true, passed: 1, total: 1 },
  } as const;
  // `detailed_merge_status: not_approved`, in a project with a merge train.
  const merge = mergeStateOf(
    change,
    {
      headCommit: change.headCommit,
      methods: [],
      commits: 2,
      via: 'queue',
      verdict: 'refused',
      stacked: false,
      auto: false,
      conflict: false,
      changesRequested: false,
      review: { given: 0, required: 1 },
      unresolved: 0,
    },
    [],
  );

  return { ...change, ...(merge ? { merge } : {}) };
}

it('a provider for GitLab fits the port', async () => {
  const hosting: ProjectHosting = {
    enabled: true,
    settings: {},
    repository: { host: 'gitlab.com', path: 'group/team/app' },
  };
  const choice = chooseHosting(hosting, [...HOSTING_PROVIDERS, gitLab]);
  if (choice.status !== 'ready') {
    throw new Error(choice.status);
  }

  const reads = createHostingReads({
    credential: () => Promise.resolve({ kind: 'program', token: 'token' }),
  });
  const target = { ...choice, settings: {} };

  expect((await reads.ofBranch(target, 'feature/a')).value?.changes).toMatchObject([
    {
      reference: '!12',
      url: 'https://gitlab.com/group/team/app/-/merge_requests/12',
      merge: { state: 'blocked', blockers: [{ kind: 'review' }], via: 'queue' },
    },
  ]);
  expect((await reads.details(target, 12, 'feature/a')).value?.checks).toHaveLength(2);
  expect((await reads.project(target, 'main')).value).toMatchObject({
    changes: [{ reference: '!12', merge: 'refused' }],
    integration: { ci: { result: 'passed' } },
  });
  expect((await reads.merged(target, ['feature/a'])).value?.get('feature/a')?.changes).toHaveLength(
    1,
  );
});
