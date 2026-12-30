import {
  BranchRemoteError,
  fetchProjectRemote,
  pullBranch,
  pullIntegrationBranch,
  pushBranch,
  readBranchRemoteState,
  readBranchUpdateOccupants,
  SpecificationError,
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
  pullBranch: vi.fn(),
  pullIntegrationBranch: vi.fn(),
  pushBranch: vi.fn(),
  readBranchRemoteState: vi.fn(),
  readBranchUpdateOccupants: vi.fn(),
}));

const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;
const PROJECT = 'project-1';
const SPEC = '00000000-0000-4000-8000-000000000001';
/** A Specification the caller has no capability on. */
const FOREIGN = '00000000-0000-4000-8000-000000000002';
const REMOTE_URL = `/api/specs/${SPEC}/branch/remote`;
const engine = { context: { project: { projectId: PROJECT } } } as unknown as SpecFlowEngine;

interface Check {
  readonly capability: string;
  readonly scope: Readonly<Record<string, string>>;
}

/** A caller who holds `granted`, each repository capability only at the project scope. */
function appFor(granted: readonly string[]) {
  const holds = ({ capability, scope }: Check) =>
    scope.specId !== FOREIGN &&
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
    ahead: 4,
    outgoing: { code: 1, records: 2 },
    missing: { code: 2, records: 2 },
    incoming: { total: 0 },
  },
  blockers: [],
};
const nothing = { fetch: false, push: false, pull: false, pullIntegration: false };

afterEach(() => {
  vi.resetAllMocks();
});

describe('the project remote', () => {
  it('lists commits, offers fetch and shows what Git printed only with the repository capabilities', async () => {
    vi.mocked(readBranchRemoteState).mockResolvedValue(state);

    const viewer = await appFor(['spec.view']).inject(REMOTE_URL);
    expect(viewer.json()).toEqual({
      ...state,
      fetch: { failure: { kind: 'unreachable' } },
      can: nothing,
    });
    expect(vi.mocked(readBranchRemoteState).mock.lastCall?.[2]).toEqual({
      commits: false,
      merged: [],
    });

    const developer = await appFor(['spec.view', 'repository.view', 'repository.fetch']).inject(
      REMOTE_URL,
    );
    expect(developer.json()).toEqual({ ...state, can: { ...nothing, fetch: true } });
    expect(vi.mocked(readBranchRemoteState).mock.lastCall?.[2]).toEqual({
      commits: true,
      merged: [],
    });
  });

  it('offers no pull of an integration branch the Specification is pinned to', async () => {
    const integration = { branch: 'feature/parent', ref: 'origin/feature/parent' };
    const offered = async (pinned: object) => {
      vi.mocked(readBranchRemoteState).mockResolvedValue({
        ...state,
        integration: { ...integration, ...pinned },
      });
      const response = await appFor(['spec.view', 'project-git.integrate']).inject(REMOTE_URL);

      return response.json<object>();
    };

    expect(await offered({})).toMatchObject({ can: { pullIntegration: true } });
    expect(await offered({ pinned: true })).toMatchObject({
      integration: { pinned: true },
      can: { pullIntegration: false },
    });
  });

  it('answers remote: null without a remote', async () => {
    vi.mocked(readBranchRemoteState).mockResolvedValue({ remote: null });

    expect((await appFor(['spec.view']).inject(REMOTE_URL)).json()).toEqual({ remote: null });
  });

  it.each([
    ['SPEC_NOT_FOUND', 404],
    ['SPEC_VALIDATION_ERROR', 400],
  ] as const)('answers %s of an unknown or invalid id with %i', async (code, status) => {
    vi.mocked(readBranchRemoteState).mockRejectedValue(new SpecificationError(code, 'No such.'));
    const response = await appFor(['spec.view']).inject(REMOTE_URL);

    expect([response.statusCode, response.json()]).toEqual([
      status,
      { error: code, code, message: 'No such.' },
    ]);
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

describe('push and pull', () => {
  const head = 'a'.repeat(40);
  const seen = { branch: 'feature/a', head };
  const post = (path: string, payload?: object) =>
    ({ method: 'POST', url: path, ...(payload ? { payload } : {}) }) as const;
  const push = post(`/api/specs/${SPEC}/branch/push`, { ...seen, publish: true });
  const pull = post(`/api/specs/${SPEC}/branch/pull`, seen);
  const occupants = (...specIds: string[]) =>
    vi
      .mocked(readBranchUpdateOccupants)
      .mockResolvedValue(specIds.map((specId) => ({ specId, directory: 'specs/active/a' })));

  it.each([
    ['push', push, 'spec.push-branch', 'spec.update-branch', pushBranch],
    ['pull', pull, 'spec.update-branch', 'spec.push-branch', pullBranch],
  ] as const)(
    '%s needs its own capability on every Specification of the checkout',
    async (_name, request, needed, other, operation) => {
      occupants(SPEC);
      expect((await appFor(['spec.view', other]).inject(request)).statusCode).toBe(403);
      occupants(SPEC, FOREIGN);
      expect((await appFor([needed]).inject(request)).statusCode).toBe(403);
      expect(operation).not.toHaveBeenCalled();
    },
  );

  it('answers the state with what the caller may do', async () => {
    occupants(SPEC);
    vi.mocked(pushBranch).mockResolvedValue({ pushed: true, commit: head, state });
    vi.mocked(pullBranch).mockResolvedValue({ result: { moved: false, reason: 'dirty' }, state });
    const shown = { ...state, fetch: { failure: { kind: 'unreachable' } } };

    expect((await appFor(['spec.push-branch']).inject(push)).json()).toEqual({
      pushed: true,
      commit: head,
      state: { ...shown, can: { ...nothing, push: true } },
    });
    expect(pushBranch).toHaveBeenCalledWith(engine, {
      specId: SPEC,
      ...seen,
      publish: true,
      merged: [],
    });
    expect((await appFor(['spec.update-branch']).inject(pull)).json()).toEqual({
      result: { moved: false, reason: 'dirty' },
      state: { ...shown, can: { ...nothing, pull: true } },
    });
  });

  it('answers a refusal with its code, what the hook printed and the state', async () => {
    occupants(SPEC);
    vi.mocked(pushBranch).mockRejectedValue(
      new BranchRemoteError('PUSH_REFUSED', 'The hook failed.', {
        refusedBy: 'pre-push-hook',
        detail: '2 tests failed',
        state,
      }),
    );
    const response = await appFor(['spec.push-branch']).inject(push);

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: 'PUSH_REFUSED',
      refusedBy: 'pre-push-hook',
      detail: '2 tests failed',
      state: { branch: { state: 'to-push' }, can: { push: true } },
    });
  });

  it('pulls the integration branch for who may integrate into it only', async () => {
    const pulled = {
      branch: 'main',
      result: { moved: true, from: head, to: 'b'.repeat(40) },
      state: { remote: { name: 'origin' } },
    } as const;
    vi.mocked(pullIntegrationBranch).mockResolvedValue(pulled);
    const request = post('/api/repository/integration-branch/pull', { branch: 'main' });

    expect((await appFor(['spec.update-branch']).inject(request)).statusCode).toBe(403);
    expect((await appFor(['project-git.integrate']).inject(request)).json()).toEqual(pulled);
    expect(pullIntegrationBranch).toHaveBeenCalledWith(engine, { branch: 'main' });
  });
});
