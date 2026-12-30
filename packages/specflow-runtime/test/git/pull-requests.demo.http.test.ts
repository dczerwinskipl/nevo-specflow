import {
  BranchCommitPageSchema,
  BranchUpdateStatusSchema,
  ChangeRequestDetailsSchema,
  ChangeRequestOverviewSchema,
  SpecChangeRequestsSchema,
  SquashMessageSchema,
  type ChangeRequestDetails,
  type ChangeRequestOverview,
} from '@nevo/specflow-contracts/specs';
import type { FastifyInstance } from 'fastify';
import { Value } from 'typebox/value';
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
    // The demo has no files behind a commit or a comparison.
    expect(status).toMatchObject({ canCompare: false, preview: { relation: { behind: 0 } } });
    expect(commits).toMatchObject({ canViewChanges: false });
  });
});
