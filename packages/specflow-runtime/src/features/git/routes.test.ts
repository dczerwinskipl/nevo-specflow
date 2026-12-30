// What the read of the checkout says about its caller, over a fake source (no Git). The state itself:
// specflow-engine test/git.
import { createAuthorization } from '@nevo/authorization';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import { DocsCapabilities } from '@nevo/specflow-contracts/docs';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import { SettingsCapabilities } from '@nevo/specflow-contracts/settings';
import { ProjectGitCapabilities, SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { WorkspaceCapabilities } from '@nevo/specflow-contracts/workspaces';
import Fastify from 'fastify';
import { expect, it } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../server/app';
import { registerRuntimeErrorHandler } from '../../server/error-handler';
import { specFlowRoleCapabilities } from '../../server/roles';
import { registerSharedContracts } from '../../server/shared-contracts';
import { createRequestAuthorization } from '../auth/authorization/request-authorization';
import { checkoutGitRoutes } from './routes';
import type { CheckoutGitSource, CheckoutStateRead } from './source';

const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

const PROJECT = 'project-1';
const SPEC = '00000000-0000-4000-8000-000000000001';

const CHANGED: CheckoutStateRead = {
  git: 'on',
  branch: 'feature/booking',
  revision: 'r1',
  files: [{ path: 'src/a.ts', status: 'M', kind: 'outside' }],
  attempts: [],
  waits: {},
};

const AT_SPEC = { projectId: PROJECT, specId: SPEC };
const AT_PROJECT = { projectId: PROJECT };

async function stateFor(
  role: string,
  scope: Readonly<Record<string, string>>,
  state: CheckoutStateRead = CHANGED,
) {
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
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () => createRequestAuthorization({ mode: 'subject', subject }, authorization),
  });
  const source: Pick<CheckoutGitSource, 'specifications' | 'state'> = {
    specifications: () => Promise.resolve([SPEC]),
    state: () => Promise.resolve(state),
  };
  void app.register(checkoutGitRoutes, {
    source: source as CheckoutGitSource,
    projectId: () => PROJECT,
  });
  try {
    const read = await app.inject(`/api/specs/${SPEC}/git`);
    expect(read.statusCode, read.body).toBe(200);

    return read.json<unknown>();
  } finally {
    await app.close();
  }
}

it('says whether the caller may commit the files and read what they hold', async () => {
  const says = (canCommit: boolean, canViewWorktree: boolean) => ({
    ...CHANGED,
    canCommit,
    canViewWorktree,
  });

  expect(await stateFor('developer', AT_PROJECT)).toEqual(says(true, true));
  expect(await stateFor('developer', AT_SPEC)).toEqual(says(true, false));
  expect(await stateFor('viewer', AT_PROJECT)).toEqual(says(false, false));
});

it('says nothing of it while Git is off', async () => {
  expect(await stateFor('developer', AT_PROJECT, { git: 'off' })).toEqual({ git: 'off' });
});
