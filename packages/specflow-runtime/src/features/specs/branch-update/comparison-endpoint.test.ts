import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import { BranchUpdateError } from '@nevo/specflow-engine';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { registerSharedContracts } from '../../../server/shared-contracts';
import { AuthorizationForbiddenError } from '../../auth/authorization/errors';
import type { RequestAuthorization } from '../../auth/authorization/request-authorization';
import { specsBranchComparisonEndpoint } from './comparison-endpoint';
import type { BranchReads } from './reads';

const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

const PROJECT = 'project-1';
const SPEC = '00000000-0000-4000-8000-000000000001';
const URL = `/api/specs/${SPEC}/branch/comparison`;
const head = 'a'.repeat(40);
const tip = 'b'.repeat(40);
const MERGED = { reference: '#1', headCommit: head, mergeCommit: tip, base: 'main' };
const COMPARISON = {
  head,
  tip,
  conflicts: { state: 'exact', paths: ['a.txt'], total: 1 },
  commits: { total: 3, merged: [{ reference: '#1', count: 2 }], rest: 1 },
  integration: {
    state: 'changes',
    base: tip,
    paths: ['a.txt', 'b.txt'],
    total: 2,
    takenBack: { references: ['#1'], base: tip, paths: ['b.txt'], total: 1 },
  },
};

function setUp({ canReadRepository = true } = {}) {
  const checks: unknown[] = [];
  const reads = {
    comparison: vi.fn(() => Promise.resolve(COMPARISON)),
    conflictPatches: vi.fn(() =>
      Promise.resolve({ head, tip, files: [{ path: 'a.txt', state: 'missing' }] }),
    ),
  };
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () =>
      ({
        requireAccess: () => undefined,
        require: ({ capability, scope }: { capability: string; scope: unknown }) => {
          checks.push([capability, scope]);
          if (!canReadRepository && capability === RepositoryCapabilities.capabilities.View) {
            throw new AuthorizationForbiddenError();
          }
        },
      }) as unknown as RequestAuthorization,
  });
  const mergedChanges = vi.fn(() => Promise.resolve([MERGED]));
  void app.register(specsBranchComparisonEndpoint, {
    reads: reads as unknown as BranchReads,
    projectId: () => PROJECT,
    mergedChanges,
  });
  const patches = (payload: object) =>
    app.inject({ method: 'POST', url: `${URL}/conflict-patches`, payload });

  return { app, checks, reads, patches, mergedChanges };
}

describe('the comparison of a branch', () => {
  it('is read with spec.view, whole and with what the host merged', async () => {
    const { app, checks, reads, mergedChanges } = setUp({ canReadRepository: false });
    const response = await app.inject({ method: 'GET', url: URL });

    expect(response.json()).toEqual(COMPARISON);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(checks).toEqual([['spec.view', { projectId: PROJECT, specId: SPEC }]]);
    expect(reads.comparison).toHaveBeenCalledWith(SPEC, [MERGED]);
    // A host that cannot be read is not one where nothing was merged.
    expect(mergedChanges).toHaveBeenCalledWith(SPEC, { fresh: false, strict: true });
  });

  it('shows the content of the conflicts only with repository.view at the project', async () => {
    const request = { head, tip, paths: ['a.txt'] };
    const allowed = setUp();
    expect((await allowed.patches(request)).json()).toMatchObject({ files: [{ path: 'a.txt' }] });
    expect(allowed.checks).toContainEqual(['repository.view', { projectId: PROJECT }]);
    expect(allowed.reads.conflictPatches).toHaveBeenCalledWith(SPEC, [MERGED], request);

    const refused = setUp({ canReadRepository: false });
    expect((await refused.patches(request)).statusCode).toBe(403);
    expect(refused.reads.conflictPatches).not.toHaveBeenCalled();
  });

  it('says that the branch moved on', async () => {
    const { patches, reads } = setUp();
    reads.conflictPatches.mockRejectedValue(new BranchUpdateError('BRANCH_UPDATE_STALE', 'Moved.'));
    const response = await patches({ head, tip, paths: ['a.txt'] });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'BRANCH_UPDATE_STALE' });
    expect((await patches({ head: 'main', tip, paths: ['a.txt'] })).statusCode).toBe(400);
    expect((await patches({ head, tip, paths: ['a\0.txt'] })).statusCode).toBe(400);
  });
});
