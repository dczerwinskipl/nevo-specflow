// The routes of the uncommitted files over a fake source (no Git): who may read them with the
// built-in roles, the request at the boundary and the shapes. The Engine reads behind them:
// specflow-engine test/git/worktree-changes.test.ts.
import { createAuthorization } from '@nevo/authorization';
import {
  RepositoryCapabilities,
  type WorktreeChanges,
  type WorktreePatches,
} from '@nevo/specflow-contracts/documents';
import { DocsCapabilities } from '@nevo/specflow-contracts/docs';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import { SettingsCapabilities } from '@nevo/specflow-contracts/settings';
import { ProjectGitCapabilities, SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { WorkspaceCapabilities } from '@nevo/specflow-contracts/workspaces';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { specFlowRoleCapabilities } from '../../../server/roles';
import { registerSharedContracts } from '../../../server/shared-contracts';
import { createRequestAuthorization } from '../../auth/authorization/request-authorization';
import type { CheckoutGitSource } from '../source';
import { worktreeChangesEndpoint } from './endpoint';

const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

const PROJECT = 'project-1';
const SPEC = '00000000-0000-4000-8000-000000000001';
const KEY = 'c'.repeat(32);
const CONTENT = 'd'.repeat(64);
const CHANGES_URL = `/api/specs/${SPEC}/git/worktree/changes`;
const PATCHES_URL = `/api/specs/${SPEC}/git/worktree/patches`;

const changes: WorktreeChanges = {
  repository: 'repo-1',
  readKey: KEY,
  readAt: '2026-12-30T10:00:00.000Z',
  totals: { files: 1, additions: 3, deletions: 1 },
  files: [
    {
      path: 'src/Program.cs',
      status: 'M',
      additions: 3,
      deletions: 1,
      binary: false,
      oldMode: '100644',
      newMode: '100644',
      object: 'file',
      kind: 'code',
      content: CONTENT,
      unmerged: true,
    },
  ],
};
const patches: WorktreePatches = {
  files: [
    { path: 'src/Program.cs', state: 'patch', patch: 'diff --git a/x b/x\n', bytes: 19 },
    { path: 'moved.txt', state: 'stale' },
  ],
};
const request = {
  readKey: KEY,
  files: [{ path: 'src/Program.cs', content: CONTENT }, { path: 'moved.txt' }],
};

type Source = Pick<CheckoutGitSource, 'worktreeChanges' | 'worktreePatches'>;

const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

function listenAs(role: string, scope: Readonly<Record<string, string>>) {
  const subject = { kind: 'user' as const, id: 'someone' };
  const authorization = createAuthorization({
    resources: [
      SpecCapabilities,
      SessionCapabilities,
      DocsCapabilities,
      WorkspaceCapabilities,
      SettingsCapabilities,
      ProjectGitCapabilities,
      RepositoryCapabilities,
    ],
    roles: specFlowRoleCapabilities(),
    assignments: [{ subject, role, scope }],
  });
  const source = {
    worktreeChanges: vi.fn<Source['worktreeChanges']>(() => Promise.resolve(changes)),
    worktreePatches: vi.fn<Source['worktreePatches']>(() => Promise.resolve(patches)),
  };
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () => createRequestAuthorization({ mode: 'subject', subject }, authorization),
  });
  void app.register(worktreeChangesEndpoint, { source, projectId: () => PROJECT });
  apps.push(app);

  return { app, source };
}

describe('the routes of the uncommitted files', () => {
  it('answer who may read the repository of the project', async () => {
    const { app, source } = listenAs('developer', { projectId: PROJECT });

    const manifest = await app.inject(CHANGES_URL);
    const batch = await app.inject({ method: 'POST', url: PATCHES_URL, payload: request });

    expect(manifest.statusCode, manifest.body).toBe(200);
    expect(manifest.json()).toEqual(changes);
    expect(batch.statusCode, batch.body).toBe(200);
    expect(batch.json()).toEqual(patches);
    expect(source.worktreePatches).toHaveBeenCalledWith(SPEC, request);
  });

  it.each([
    ['viewer', { projectId: PROJECT }],
    ['developer', { projectId: PROJECT, specId: SPEC }],
  ])('refuse a %s of %j before anything is read', async (role, scope) => {
    const { app, source } = listenAs(role, scope);

    const manifest = await app.inject(CHANGES_URL);
    const batch = await app.inject({ method: 'POST', url: PATCHES_URL, payload: request });

    expect([manifest.statusCode, batch.statusCode]).toEqual([403, 403]);
    expect(source.worktreeChanges).not.toHaveBeenCalled();
    expect(source.worktreePatches).not.toHaveBeenCalled();
  });

  it('refuse a batch over 15 files and a content that is no digest', async () => {
    const { app, source } = listenAs('developer', { projectId: PROJECT });
    const sixteen = Array.from({ length: 16 }, (_, index) => ({ path: `f${String(index)}.txt` }));

    for (const files of [sixteen, [], [{ path: 'a.txt', content: 'HEAD' }]]) {
      const batch = await app.inject({
        method: 'POST',
        url: PATCHES_URL,
        payload: { readKey: KEY, files },
      });
      expect(batch.statusCode).toBe(400);
    }

    expect(source.worktreePatches).not.toHaveBeenCalled();
  });
});
