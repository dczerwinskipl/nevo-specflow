import {
  fetchProjectRemote,
  readBranchRemoteState,
  type BranchRemoteState,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { registerSharedContracts } from '../../../server/shared-contracts';
import { AuthorizationForbiddenError } from '../../auth/authorization/errors';
import type { RequestAuthorization } from '../../auth/authorization/request-authorization';
import { createGitFeature } from '../feature';

vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  fetchProjectRemote: vi.fn(),
  readBranchRemoteState: vi.fn(),
}));

const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;
const PROJECT = 'project-1';
const SPEC = '00000000-0000-4000-8000-000000000001';
const REMOTE_URL = `/api/specs/${SPEC}/branch/remote`;
const engine = { context: { project: { projectId: PROJECT } } } as unknown as SpecFlowEngine;

interface Check {
  readonly capability: string;
  readonly scope: Readonly<Record<string, string>>;
}

/** A caller who holds `granted`, each repository capability only at the project scope. */
function appFor(granted: readonly string[]) {
  const holds = ({ capability, scope }: Check) =>
    granted.includes(capability) &&
    (!capability.startsWith('repository.') ||
      JSON.stringify(scope) === JSON.stringify({ projectId: PROJECT }));
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () =>
      ({
        requireAccess: () => undefined,
        requireCapabilityInAnyScope: () => undefined,
        require: (check: Check) => {
          if (!holds(check)) {
            throw new AuthorizationForbiddenError();
          }
        },
        can: holds,
      }) as unknown as RequestAuthorization,
  });
  void createGitFeature({ engine }).register?.(app);

  return app;
}

const state: BranchRemoteState = {
  remote: { name: 'origin', host: 'example.org' },
  fetch: { failure: { kind: 'unreachable', detail: 'Could not resolve host' } },
  integration: { branch: 'main', ref: 'origin/main', local: { ahead: 1, behind: 2 } },
  branch: {
    name: 'feature/a',
    head: 'a'.repeat(40),
    state: 'to-push',
    outgoing: { code: 1, records: 2 },
    incoming: { total: 0 },
  },
};

afterEach(() => {
  vi.mocked(fetchProjectRemote).mockReset();
  vi.mocked(readBranchRemoteState).mockReset();
});

describe('the project remote', () => {
  it('lists commits, offers fetch and shows what Git printed only with the repository capabilities', async () => {
    vi.mocked(readBranchRemoteState).mockResolvedValue(state);

    const viewer = await appFor(['spec.view']).inject(REMOTE_URL);
    expect(viewer.json()).toEqual({
      ...state,
      fetch: { failure: { kind: 'unreachable' } },
      can: { fetch: false },
    });
    expect(vi.mocked(readBranchRemoteState).mock.lastCall?.[2]).toEqual({ commits: false });

    const developer = await appFor(['spec.view', 'repository.view', 'repository.fetch']).inject(
      REMOTE_URL,
    );
    expect(developer.json()).toEqual({ ...state, can: { fetch: true } });
    expect(vi.mocked(readBranchRemoteState).mock.lastCall?.[2]).toEqual({ commits: true });
  });

  it('answers remote: null without a remote', async () => {
    vi.mocked(readBranchRemoteState).mockResolvedValue({ remote: null });

    expect((await appFor(['spec.view']).inject(REMOTE_URL)).json()).toEqual({ remote: null });
  });

  it('fetches with repository.fetch only, and answers a failed fetch as a state', async () => {
    const fetched = {
      remote: { name: 'origin' },
      fetch: state.remote === null ? {} : state.fetch!,
    };
    vi.mocked(fetchProjectRemote).mockResolvedValue(fetched);
    const request = {
      method: 'POST',
      url: '/api/repository/fetch',
      payload: { ifOlderThanSeconds: 60 },
    } as const;

    expect((await appFor(['spec.view', 'repository.view']).inject(request)).statusCode).toBe(403);
    expect(fetchProjectRemote).not.toHaveBeenCalled();

    const response = await appFor(['repository.fetch']).inject(request);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(fetched);
    expect(fetchProjectRemote).toHaveBeenCalledWith(engine, { ifOlderThanSeconds: 60 });
  });
});
