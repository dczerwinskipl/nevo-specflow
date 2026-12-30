import {
  CommitChangesSchema,
  CommitPatchesSchema,
  RangeChangesSchema,
  WorktreeChangesSchema,
  type CheckoutGitState,
  type CommitChanges,
  type CommitPatches,
  type RangeChanges,
  type WorktreeChanges,
} from '@nevo/specflow-contracts/documents';
import {
  BranchCommitPageSchema,
  BranchComparisonSchema,
  BranchRemoteStateSchema,
  BranchUpdateStatusSchema,
  ChangeRequestDetailsSchema,
  ChangeRequestOverviewSchema,
  SpecChangeRequestsSchema,
  SquashMessageSchema,
  type BranchCommitPage,
  type BranchComparison,
  type BranchRemoteState,
  type ChangeRequestDetails,
  type ChangeRequestOverview,
  type SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import type { FastifyInstance } from 'fastify';
import { Value } from 'typebox/value';
import type { TSchema } from 'typebox';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

const network = vi.fn<typeof fetch>();
let app: FastifyInstance;

beforeEach(async () => {
  vi.stubGlobal('fetch', network);
  const base = passwordConfig();
  app = await createRuntimeApp(
    {
      ...base,
      authentication: { ...base.authentication, mode: 'none', localUserId: 'demo-user' },
      authorization: {
        assignments: [{ userId: 'demo-user', role: 'developer', scope: {} }],
      },
    },
    { dataMode: 'demo' },
  );
});

afterEach(async () => {
  await app.close();
  vi.unstubAllGlobals();
});

async function read<T>(url: string): Promise<T> {
  const answer = await app.inject(url);
  expect(answer.statusCode, answer.body).toBe(200);

  return answer.json<T>();
}

describe('the pull requests of the demo', () => {
  it('come with their checks, without a request to any host', async () => {
    const all = await read<ChangeRequestOverview>('/api/change-requests');
    expect(Value.Check(ChangeRequestOverviewSchema, all)).toBe(true);
    const results = all.status === 'available' ? all.specifications : [];
    // Not started yet: its branch has none.
    expect(results.map(({ specId }) => specId)).toEqual([
      'admission',
      'security',
      'review',
      'packaging',
      'providers',
    ]);
    expect(new Set(results.map(({ changeRequest }) => changeRequest.ci?.result))).toEqual(
      new Set(['failed', 'running', 'passed']),
    );

    for (const { specId, changeRequest } of results) {
      const list = `/api/specs/${specId}/change-requests`;
      const listed = await read(list);
      expect(Value.Check(SpecChangeRequestsSchema, listed)).toBe(true);
      expect(listed).toHaveProperty('changeRequests.0.number', changeRequest.number);

      const one = await read<ChangeRequestDetails>(`${list}/${changeRequest.number}`);
      expect(Value.Check(ChangeRequestDetailsSchema, one)).toBe(true);
      const text = await read(`${list}/${changeRequest.number}/squash-message`);
      expect(Value.Check(SquashMessageSchema, text)).toBe(true);
      expect(text).toHaveProperty('message.commitTitle');
    }

    expect(network).not.toHaveBeenCalled();
  });

  it('are another Specification’s on another branch', async () => {
    expect((await app.inject('/api/specs/review/change-requests/82')).statusCode).toBe(404);
    expect((await app.inject('/api/specs/nobody/change-requests')).statusCode).toBe(422);
  });

  it('stand on a Repository page with its branch and commits', async () => {
    expect(await read('/api/specs/admission/workspace')).toMatchObject({
      checkout: { kind: 'linked', integrationBranch: { branch: 'develop' } },
    });
    expect(await read('/api/specs/admission/git')).toMatchObject({
      git: 'on',
      branch: 'feature/platform',
      files: [],
    });

    const status = await read('/api/specs/admission/branch-update');
    expect(Value.Check(BranchUpdateStatusSchema, status)).toBe(true);
    const operationId = '00000000-0000-4000-8000-000000000001';
    expect(await read(`/api/specs/admission/branch-update/${operationId}/stage`)).toEqual({
      operationId,
      running: false,
    });
    // Nothing is created in the demo, so no creation runs.
    expect(await read(`/api/specs/admission/change-requests/new/${operationId}/stage`)).toEqual({
      operationId,
      stage: 'unknown',
    });
    const commits = await read('/api/specs/admission/branch/commits?range=branch');
    expect(Value.Check(BranchCommitPageSchema, commits)).toBe(true);
    expect(status).toMatchObject({ canCompare: true, preview: { relation: { behind: 0 } } });
    expect(commits).toMatchObject({ canViewChanges: true });
  });
});

describe('the repository of the demo', () => {
  it.each(['admission', 'security', 'review', 'packaging', 'providers', 'localization'])(
    'is one of %s: its branch, commits, remote, pull requests and files',
    async (specId) => {
      const spec = `/api/specs/${specId}`;
      const valid = async <T>(schema: TSchema, url: string) => {
        const answer = await read<T>(`${spec}${url}`);
        expect(Value.Check(schema, answer), url).toBe(true);

        return answer;
      };

      const git = await read<Extract<CheckoutGitState, { git: 'on' }>>(`${spec}/git`);
      const remote = await valid<BranchRemoteState>(BranchRemoteStateSchema, '/branch/remote');
      const comparison = await valid<BranchComparison>(
        BranchComparisonSchema,
        '/branch/comparison',
      );
      const { commits } = await valid<BranchCommitPage>(
        BranchCommitPageSchema,
        '/branch/commits?range=branch',
      );
      const { head, tip } = comparison;
      expect(remote).toMatchObject({ branch: { name: git.branch, head, remoteHead: head } });
      expect([git.head, commits[0]?.sha, commits.at(-1)?.parents[0]]).toEqual([head, head, tip]);

      // An open pull request is of the branch as it was pushed.
      const pulls = await read<SpecChangeRequests>(`${spec}/change-requests`);
      for (const pull of pulls.status === 'available' ? pulls.changeRequests : []) {
        expect(pull.range).toEqual(pull.state === 'open' ? { base: tip, head } : undefined);
      }

      // The branch brings what its commits change, and the comparison names it.
      const branch = await valid<RangeChanges>(
        RangeChangesSchema,
        `/git/compare/${tip}/${head}/changes`,
      );
      expect(comparison.integration).toMatchObject({
        state: 'changes',
        paths: branch.files.map(({ path }) => path),
      });
      const ofCommits: string[] = [];
      for (const { sha } of commits) {
        const { files, readKey } = await valid<CommitChanges>(
          CommitChangesSchema,
          `/git/commits/${sha}/changes`,
        );
        ofCommits.push(...files.map(({ path }) => path));
        const answer = await app.inject({
          method: 'POST',
          url: `${spec}/git/commits/${sha}/patches`,
          payload: { readKey, files: files.map(({ path }) => ({ path })) },
        });
        const patches = answer.json<CommitPatches>();
        expect(Value.Check(CommitPatchesSchema, patches), answer.body).toBe(true);
        expect(patches.files.every(({ state }) => state === 'patch')).toBe(true);
      }

      expect(ofCommits.sort()).toEqual(branch.files.map(({ path }) => path));

      const uncommitted = await valid<WorktreeChanges>(
        WorktreeChangesSchema,
        '/git/worktree/changes',
      );
      expect(uncommitted.files.map(({ path }) => path).sort()).toEqual(
        git.files.map(({ path }) => path).sort(),
      );
    },
  );

  it('has uncommitted files in the checkout that the registry calls dirty', async () => {
    expect(await read('/api/specs/review/git')).toMatchObject({
      files: [{ kind: 'outside' }, { kind: 'outside' }],
      canViewWorktree: true,
      waits: { close: 'uncommitted-files' },
    });
  });

  it('answers a fetch, and no commit of another branch', async () => {
    const { fetch } = await read<{ fetch: { at: string } }>('/api/specs/review/branch/remote');
    const answer = await app.inject({
      method: 'POST',
      url: '/api/repository/fetch',
      payload: {},
    });
    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json<{ fetch: { at: string } }>().fetch.at > fetch.at).toBe(true);

    const { head } = await read<BranchComparison>('/api/specs/review/branch/comparison');
    expect((await app.inject(`/api/specs/admission/git/commits/${head}/changes`)).statusCode).toBe(
      404,
    );
  });
});
