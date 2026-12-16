import {
  BranchUpdateError,
  continueBranchUpdate,
  readBranchUpdateStatus,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { registerSharedContracts } from '../../../server/shared-contracts';
import type { RequestAuthorization } from '../../auth/authorization/request-authorization';
import { specsBranchUpdateEndpoint } from './endpoint';

// Only the Engine operations are replaced: the routes' capability and refusal mapping are under test.
vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  continueBranchUpdate: vi.fn(),
  readBranchUpdateStatus: vi.fn(),
  resumeBranchUpdates: vi.fn(() => Promise.resolve([])),
}));

const SPEC = '00000000-0000-4000-8000-000000000001';
const OPERATION = '00000000-0000-4000-8000-000000000002';
const engine = { context: { project: { projectId: 'project-1' } } } as unknown as SpecFlowEngine;

function appWithEngine(require: RequestAuthorization['require']) {
  const app = Fastify({ ajv: RUNTIME_FASTIFY_OPTIONS.ajv });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () =>
      ({
        requireAccess: () => undefined,
        require,
        readContext: () => ({ subject: 'owner' }),
      }) as unknown as RequestAuthorization,
  });
  void app.register(specsBranchUpdateEndpoint, { engine });

  return app;
}

afterEach(() => {
  vi.mocked(continueBranchUpdate).mockReset();
  vi.mocked(readBranchUpdateStatus).mockReset();
});

describe('branch update routes', () => {
  it('require spec.update-branch at the Specification scope', async () => {
    const require = vi.fn();
    vi.mocked(readBranchUpdateStatus).mockRejectedValue(
      new BranchUpdateError('BRANCH_UPDATE_GIT_OFF', 'Git is off for this project.'),
    );
    const app = appWithEngine(require);
    try {
      const response = await app.inject({ method: 'GET', url: `/api/specs/${SPEC}/branch-update` });
      expect(response.statusCode).toBe(422);
      const [check] = require.mock.calls[0] as [
        { readonly capability: string; readonly scope: Readonly<Record<string, string>> },
      ];
      expect(check.capability).toBe('spec.update-branch');
      expect(check.scope.specId).toBe(SPEC);
    } finally {
      await app.close();
    }
  });

  it('answer a refusal with its code, message, reason and the details that name it', async () => {
    vi.mocked(continueBranchUpdate).mockRejectedValue(
      new BranchUpdateError('BRANCH_UPDATE_CONTINUE_BLOCKED', 'Markers remain in 1 file.', {
        reason: 'markers-remaining',
        paths: ['src/a.ts'],
        internal: 'never sent',
      }),
    );
    const app = appWithEngine(() => undefined);
    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/branch-update/${OPERATION}/continue`,
        payload: { reviewFingerprint: 'f'.repeat(64) },
      });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({
        error: 'BRANCH_UPDATE_CONTINUE_BLOCKED',
        code: 'BRANCH_UPDATE_CONTINUE_BLOCKED',
        message: 'Markers remain in 1 file.',
        reason: 'markers-remaining',
        paths: ['src/a.ts'],
      });
    } finally {
      await app.close();
    }
  });
});
