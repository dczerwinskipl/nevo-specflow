import {
  cancelCloseOperation,
  CloseOperationError,
  DocumentError,
  inspectPublicCloseOperation,
  pendingCloseOperation,
  previewPublicCloseOperation,
  previewPublicWorkspaceCloseOperation,
  readBranchComparison,
  resumeCloseOperation,
  type MergedChange,
  type PublicClosePreview,
  type PublicClosing,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import {
  ProjectGitCapabilities,
  type CloseError,
  type ClosePreview,
} from '@nevo/specflow-contracts/specs';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { registerSharedContracts } from '../../../server/shared-contracts';
import { AuthorizationForbiddenError } from '../../auth';
import type { RequestAuthorization } from '../../auth/authorization/request-authorization';
import { createClosings } from '../closing/closings';
import { requestToClose } from './open-request';
import { specsCloseEndpoint, WorkspaceBusyError, type SpecsCloseEndpointOptions } from './endpoint';

// Only the Close operations of the Engine are replaced: the routes are the unit under test.
vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  cancelCloseOperation: vi.fn(),
  inspectPublicCloseOperation: vi.fn(),
  pendingCloseOperation: vi.fn(),
  planPublicCloseOperation: vi.fn(),
  previewPublicCloseOperation: vi.fn(),
  previewPublicWorkspaceCloseOperation: vi.fn(),
  readBranchComparison: vi.fn(),
  resumeCloseOperation: vi.fn(),
}));

// The Runtime's validator options and serializer factory. Fastify's default serializer resolves
// every shared contract for every route and status, which takes seconds for each app a test builds.
const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

const SPEC = '00000000-0000-4000-8000-000000000001';
const WORKSPACE = '00000000-0000-4000-8000-000000000002';
const engine = { context: { project: { projectId: 'project-1' } } } as unknown as SpecFlowEngine;

function appWithEngine(
  denied: readonly string[] = [],
  sessions: Partial<SpecsCloseEndpointOptions> = {},
) {
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () =>
      ({
        requireAccess: () => undefined,
        readContext: () => ({ subject: 'owner', policy: {} }),
        can: ({ capability }: { capability: string }) => !denied.includes(capability),
        require: ({ capability }: { capability: string }) => {
          if (denied.includes(capability)) {
            throw new AuthorizationForbiddenError();
          }
        },
      }) as unknown as RequestAuthorization,
  });
  void app.register(specsCloseEndpoint, { engine, ...sessions });

  return app;
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('Close preview routes', () => {
  it('answer document commits that hold the checkout as the Close would (409 DOCUMENT_COMMITS_PENDING)', async () => {
    const held = () =>
      new DocumentError('DOCUMENT_COMMITS_PENDING', 'Document commits are not finished.', {
        cause: 'commit-uncommitted',
      });
    vi.mocked(previewPublicCloseOperation).mockRejectedValue(held());
    vi.mocked(previewPublicWorkspaceCloseOperation).mockRejectedValue(held());
    const app = appWithEngine();
    const expected = {
      error: 'DOCUMENT_COMMITS_PENDING',
      code: 'DOCUMENT_COMMITS_PENDING',
      details: { cause: 'commit-uncommitted' },
    };
    try {
      for (const url of [
        `/api/specs/${SPEC}/close/preview`,
        `/api/workspaces/${WORKSPACE}/close/preview`,
      ]) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode, `${url}: ${response.body}`).toBe(409);
        expect(response.json()).toMatchObject(expected);
      }
    } finally {
      await app.close();
    }
  });

  it('serve the merge facts of a Specification Close preview', async () => {
    const merge = {
      status: 'integrates',
      sourceBranch: 'feature/nevo-1-sso',
      targetBranch: 'develop',
      commitsAhead: 0,
    } as const;
    vi.mocked(previewPublicCloseOperation).mockResolvedValue({
      operationId: '00000000-0000-4000-8000-000000000003',
      specId: SPEC,
      kind: 'specification-close',
      location: 'active',
      integrationRequired: true,
      sourceWorkspace: { workspaceId: WORKSPACE, kind: 'linked' },
      merge,
    });
    const app = appWithEngine();
    try {
      const response = await app.inject({ method: 'GET', url: `/api/specs/${SPEC}/close/preview` });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({ integrationRequired: true, merge });
      expect(response.json()).not.toHaveProperty('sourceWorkspace');
    } finally {
      await app.close();
    }
  });

  it('name the open pull request the Close closes only once all of the work is integrated', async () => {
    vi.mocked(previewPublicCloseOperation).mockResolvedValue({
      operationId: '00000000-0000-4000-8000-000000000003',
      specId: SPEC,
      kind: 'specification-close',
      location: 'active',
      via: 'pull-request',
      integrationRequired: true,
      sourceWorkspace: { workspaceId: WORKSPACE, kind: 'linked' },
      merge: { status: 'integrates', sourceBranch: 'a', targetBranch: 'main', commitsAhead: 0 },
    });
    const open = { number: 5, url: 'https://host.example/shop/pull/5' };
    const named = async (state: 'integrated' | 'changes', denied: readonly string[] = []) => {
      vi.mocked(readBranchComparison).mockResolvedValue({
        integration: { state },
      } as Awaited<ReturnType<typeof readBranchComparison>>);
      const app = appWithEngine(denied, { openChangeRequest: () => Promise.resolve(open) });
      try {
        const response = await app.inject({
          method: 'GET',
          url: `/api/specs/${SPEC}/close/preview`,
        });
        expect(response.statusCode, response.body).toBe(200);

        return response.json<ClosePreview>().openChangeRequest;
      } finally {
        await app.close();
      }
    };

    expect(await named('integrated')).toEqual(open);
    expect(await named('changes')).toBeUndefined();
    expect(await named('integrated', ['repository.view'])).toBeUndefined();
  });

  it('name the merged pull request only to a person who may see the repository', async () => {
    vi.mocked(previewPublicCloseOperation).mockResolvedValue({
      operationId: '00000000-0000-4000-8000-000000000003',
      specId: SPEC,
      kind: 'specification-close',
      location: 'active',
      via: 'pull-request',
      integrationRequired: true,
      sourceWorkspace: { workspaceId: WORKSPACE, kind: 'linked' },
      merge: { status: 'integrates', sourceBranch: 'a', targetBranch: 'main', commitsAhead: 0 },
    });
    const merged = [{ reference: '#4' }] as unknown as readonly MergedChange[];
    for (const [denied, expected] of [
      [[], { reference: '#4' }],
      [['repository.view'], undefined],
    ] as const) {
      const app = appWithEngine(denied, { lastMergedChanges: () => Promise.resolve(merged) });
      try {
        const response = await app.inject(`/api/specs/${SPEC}/close/preview`);
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json<ClosePreview>().mergedRequest).toEqual(expected);
      } finally {
        await app.close();
      }
    }
  });

  it('name the pull request to merge first only to a person who may see the repository', async () => {
    const changeRequest = { number: 5, url: 'https://host.example/shop/pull/5' };
    const facts = { reason: 'request-open', branch: 'main' } as const;
    vi.mocked(previewPublicCloseOperation).mockRejectedValue(
      new CloseOperationError('CLOSE_PREFLIGHT', 'It is not merged.', {
        notIntegrated: { ...facts, changeRequest },
      }),
    );
    for (const [denied, expected] of [
      [[], { ...facts, changeRequest }],
      [['repository.view'], facts],
    ] as const) {
      const app = appWithEngine(denied);
      try {
        const response = await app.inject(`/api/specs/${SPEC}/close/preview`);
        expect(response.statusCode, response.body).toBe(422);
        expect(response.json<CloseError>().notIntegrated).toEqual(expected);
      } finally {
        await app.close();
      }
    }
  });

  it('do not wait for a slow comparison to name it', async () => {
    vi.mocked(readBranchComparison).mockReturnValue(new Promise(() => undefined));
    const open = { number: 5, url: 'https://host.example/shop/pull/5' };
    expect(
      await requestToClose(engine, { specId: SPEC } as PublicClosePreview, open, [], 5),
    ).toBeUndefined();
  });

  it('take the archive-only choice of a Specification Close as text', async () => {
    vi.mocked(previewPublicCloseOperation).mockResolvedValue({
      operationId: '00000000-0000-4000-8000-000000000003',
      specId: SPEC,
      kind: 'specification-close',
      location: 'active',
      integrationRequired: false,
      sourceWorkspace: { workspaceId: WORKSPACE, kind: 'linked' },
      merge: { status: 'not-integrated', reason: 'archive-only', sourceBranch: 'feature/a' },
    });
    const app = appWithEngine();
    const url = `/api/specs/${SPEC}/close/preview`;
    try {
      for (const [query, asked] of [
        ['?integrateToTargetBranch=false', false],
        ['?integrateToTargetBranch=true', true],
        ['', undefined],
      ] as const) {
        const response = await app.inject(url + query);
        expect(response.statusCode, response.body).toBe(200);
        const input = vi.mocked(previewPublicCloseOperation).mock.lastCall?.[1];
        expect(input).toMatchObject({ kind: 'specification-close', specId: SPEC });
        expect((input as { integrateToTargetBranch?: boolean }).integrateToTargetBranch).toBe(
          asked,
        );
      }

      const refused = await app.inject(`${url}?integrateToTargetBranch=maybe`);
      expect(refused.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('name the agents at work, only the Sessions the caller may view', async () => {
    vi.mocked(previewPublicCloseOperation).mockRejectedValue(
      new CloseOperationError('CLOSE_CONFLICT', 'claimed', {
        heldBy: { kind: 'external', operationId: 'turn', ownerId: 'shown', phase: 'dispatched' },
      }),
    );
    vi.mocked(previewPublicWorkspaceCloseOperation).mockRejectedValue(
      new WorkspaceBusyError(['shown', 'hidden']),
    );
    const named = async (sessions: Partial<SpecsCloseEndpointOptions>) => {
      const app = appWithEngine([], sessions);
      try {
        const urls = [
          `/api/specs/${SPEC}/close/preview`,
          `/api/workspaces/${WORKSPACE}/close/preview`,
        ];
        const answers = await Promise.all(urls.map((url) => app.inject({ method: 'GET', url })));

        return answers.map((answer) => {
          const { reason, blockers } = answer.json<CloseError>();

          return { reason, subjectIds: blockers?.map((blocker) => blocker.subjectIds) };
        });
      } finally {
        await app.close();
      }
    };

    const shown = { reason: 'agent-working', subjectIds: [['shown']] };
    const none = { reason: 'agent-working', subjectIds: [[]] };
    expect(
      await named({
        viewableSessions: (_authz, ids) => Promise.resolve(ids.filter((id) => id === 'shown')),
      }),
    ).toEqual([shown, shown]);
    expect(await named({})).toEqual([none, none]);
    expect(await named({ viewableSessions: () => Promise.reject(new Error('store')) })).toEqual([
      none,
      none,
    ]);
  });

  it('answer a missing integration branch with its candidates, none chosen (422 CLOSE_PREFLIGHT)', async () => {
    const blocker = {
      kind: 'integration-target-missing',
      sourceCheckout: 'linked',
      candidates: [
        { branch: 'release/2026.11', facts: ['remote-default', 'started-from'], remote: 'origin' },
        { branch: 'develop', facts: ['primary-checkout'] },
      ],
      otherBranches: ['hotfix'],
      otherBranchCount: 1,
    } as const;
    vi.mocked(previewPublicCloseOperation).mockRejectedValue(
      new CloseOperationError('CLOSE_PREFLIGHT', 'No integration branch.', {
        repository: [blocker],
      }),
    );
    const app = appWithEngine();
    try {
      const response = await app.inject({ method: 'GET', url: `/api/specs/${SPEC}/close/preview` });
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toEqual({
        code: 'CLOSE_PREFLIGHT',
        error: 'CLOSE_PREFLIGHT',
        reason: 'repository',
        message: 'No integration branch.',
        repository: [blocker],
      });
    } finally {
      await app.close();
    }
  });
});

describe('Routes of a started Close', () => {
  const OPERATION = '00000000-0000-4000-8000-000000000004';
  const resumeUrl = `/api/specs/${SPEC}/worktree/close/operations/${OPERATION}/resume`;
  const pending = {
    operationId: OPERATION,
    specId: SPEC,
    kind: 'worktree-close',
    status: 'cleanup-pending',
    mergeState: 'done',
    cleanup: { reason: 'files-in-use', worktree: 'sso' },
  } as const;
  const recorded = {
    ...pending,
    integrationRequired: true,
    sourceWorkspace: { workspaceId: WORKSPACE, kind: 'linked' },
  } as const;

  it('name the unfinished Close of a Specification, or none', async () => {
    const app = appWithEngine();
    const url = `/api/specs/${SPEC}/close/pending`;
    try {
      const none = await app.inject({ method: 'GET', url });
      expect(none.statusCode, none.body).toBe(200);
      expect(none.json()).toEqual({});
      vi.mocked(pendingCloseOperation).mockResolvedValue(recorded);
      const found = await app.inject({ method: 'GET', url });
      expect(found.statusCode, found.body).toBe(200);
      expect(found.json()).toEqual({ operation: pending });
      const { cleanup: _cleanup, ...inspection } = recorded;
      const notMerged = {
        kind: 'specification-close',
        status: 'requires-resolution',
        reason: 'archived-not-merged',
        mergeState: 'pending',
        outcome: 'archived-linked-awaiting-integration',
      } as const;
      vi.mocked(pendingCloseOperation).mockResolvedValue({ ...inspection, ...notMerged });
      expect((await app.inject({ method: 'GET', url })).json()).toEqual({
        operation: { operationId: OPERATION, specId: SPEC, ...notMerged },
      });
    } finally {
      await app.close();
    }
  });

  it('hide a Close from a person who may not run it', async () => {
    vi.mocked(pendingCloseOperation).mockResolvedValue(recorded);
    vi.mocked(inspectPublicCloseOperation).mockResolvedValue(recorded);
    const app = appWithEngine([ProjectGitCapabilities.capabilities.Integrate]);
    try {
      const read = await app.inject({ method: 'GET', url: `/api/specs/${SPEC}/close/pending` });
      const resumed = await app.inject({ method: 'POST', url: resumeUrl, payload: {} });
      expect([read.statusCode, resumed.statusCode]).toEqual([403, 403]);
      expect(read.body + resumed.body).not.toContain('sso');
      expect(resumeCloseOperation).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('continue a Close with the decision about its files; a kept removal is still a success', async () => {
    vi.mocked(inspectPublicCloseOperation).mockResolvedValue(recorded);
    vi.mocked(resumeCloseOperation).mockResolvedValue(pending);
    const app = appWithEngine();
    const files = { worktree: 'remove', delete: ['notes.txt'], seen: 'a'.repeat(64) } as const;
    try {
      const resumed = await app.inject({ method: 'POST', url: resumeUrl, payload: { files } });
      expect(resumed.statusCode, resumed.body).toBe(200);
      expect(resumed.json()).toEqual(pending);
      expect(resumeCloseOperation).toHaveBeenCalledWith(engine, OPERATION, files, 'owner');
      const other = await app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/close/operations/${OPERATION}/resume`,
        payload: {},
      });
      expect(other.statusCode, other.body).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('answer without the diagnostic text of an error, which may hold a path', async () => {
    vi.mocked(inspectPublicCloseOperation).mockResolvedValue(recorded);
    vi.mocked(resumeCloseOperation).mockRejectedValue(
      new CloseOperationError('CLOSE_CONFLICT', 'C:\\home\\project moved.'),
    );
    const app = appWithEngine();
    try {
      const refused = await app.inject({ method: 'POST', url: resumeUrl, payload: {} });
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json()).toEqual({
        error: 'CLOSE_CONFLICT',
        code: 'CLOSE_CONFLICT',
        reason: 'changed-meanwhile',
        message: 'The repository changed meanwhile. Check again.',
      });
    } finally {
      await app.close();
    }
  });
});

describe('Routes of a Close through a pull request', () => {
  const OPERATION = '00000000-0000-4000-8000-000000000005';
  const url = `/api/specs/${SPEC}/close/operations/${OPERATION}`;
  const closing: PublicClosing = {
    operationId: OPERATION,
    specId: SPEC,
    step: 'local-branch',
    isCancelling: false,
    startedAt: '2026-12-30T08:00:00.000Z',
    startedBy: 'owner',
    closedAt: '2026-12-30T08:10:00.000Z',
    changeRequest: { number: 81, url: 'https://host.example/shop/pull/81' },
    standing: {
      kind: 'main-not-level',
      at: '2026-12-30T08:11:00.000Z',
      reason: 'dirty',
      paths: ['notes.txt'],
      count: 1,
      retryAt: '2026-12-30T08:20:00.000Z',
    },
    workspaceId: WORKSPACE,
  };
  const operation = {
    operationId: OPERATION,
    specId: SPEC,
    kind: 'specification-close',
    status: 'main-pending',
    closing,
  } as const;
  const recorded = {
    ...operation,
    integrationRequired: true,
    sourceWorkspace: { workspaceId: WORKSPACE, kind: 'linked' },
  } as const;
  const cancelling = {
    ...operation,
    status: 'in-progress',
    closing: { ...closing, step: 'waiting', isCancelling: true },
  } as const;

  function appWithClosings(denied: readonly string[] = []) {
    vi.mocked(inspectPublicCloseOperation).mockResolvedValue(recorded);
    const closings = createClosings({ engine, log: Fastify().log });
    const lookAfterCancel = vi.fn();

    return {
      app: appWithEngine(denied, { closings: { ...closings, lookAfterCancel } }),
      lookAfterCancel,
    };
  }

  it('tell how it stands, with the files in the way only to whoever may close', async () => {
    vi.mocked(resumeCloseOperation).mockResolvedValue(operation);
    const { paths: _paths, ...standing } = closing.standing!;
    const {
      workspaceId: _workspace,
      specId: _spec,
      isCancelling: _is,
      startedBy: _by,
      ...shown
    } = closing;
    const { app } = appWithClosings();
    const { changeRequest: _request, ...withoutRequest } = shown;
    const { app: withoutRepository } = appWithClosings([RepositoryCapabilities.capabilities.View]);
    try {
      const resumed = await app.inject({ method: 'POST', url: `${url}/resume`, payload: {} });
      expect(resumed.statusCode, resumed.body).toBe(200);
      expect(resumed.json()).toEqual({
        operationId: OPERATION,
        specId: SPEC,
        kind: 'specification-close',
        status: 'main-pending',
        closing: { ...shown, standing },
        obstacle: { paths: ['notes.txt'] },
      });
      const read = await withoutRepository.inject(url);
      expect(read.json()).toMatchObject({ closing: { ...withoutRequest, standing } });
      expect(read.body).not.toContain('host.example');
    } finally {
      await app.close();
      await withoutRepository.close();
    }
  });

  it('tell whether the removal of the worktree was cut off, or goes on in this request', async () => {
    const at = (attempt: string): PublicClosing => {
      const { standing: _standing, ...rest } = closing;

      return { ...rest, step: 'worktree', removal: { attempt } };
    };

    const { app } = appWithClosings();
    try {
      vi.mocked(inspectPublicCloseOperation).mockResolvedValue({
        ...recorded,
        status: 'cleanup-pending',
        closing: at('first'),
      });
      expect((await app.inject(url)).json()).toMatchObject({ closing: { cleanup: 'interrupted' } });

      // Another call took it over.
      vi.mocked(resumeCloseOperation).mockResolvedValue({
        ...operation,
        status: 'cleanup-pending',
        closing: at('second'),
      });
      const resumed = await app.inject({ method: 'POST', url: `${url}/resume`, payload: {} });
      expect(resumed.json()).toHaveProperty('closing.step', 'worktree');
      expect(resumed.json()).not.toHaveProperty('closing.cleanup');
    } finally {
      await app.close();
    }
  });

  it('cancel it, and look again soon while the host has not confirmed it', async () => {
    const { app, lookAfterCancel } = appWithClosings();
    const cancel = () => app.inject({ method: 'POST', url: `${url}/cancel` });
    try {
      vi.mocked(cancelCloseOperation).mockResolvedValueOnce(cancelling);
      const asked = await cancel();
      expect(asked.statusCode, asked.body).toBe(202);
      expect(asked.json()).toMatchObject({ closing: { cancelling: true } });
      expect(cancelCloseOperation).toHaveBeenCalledWith(engine, OPERATION, 'owner');
      expect(lookAfterCancel).toHaveBeenCalledExactlyOnceWith(OPERATION);

      const { closing: _closing, ...over } = { ...operation, status: 'cancelled' as const };
      vi.mocked(cancelCloseOperation).mockResolvedValueOnce(over);
      const done = await cancel();
      expect([done.statusCode, done.json()]).toEqual([200, over]);

      vi.mocked(cancelCloseOperation).mockRejectedValueOnce(
        new CloseOperationError('CLOSE_ALREADY_MERGING', 'The merge runs.', { explained: true }),
      );
      const late = await cancel();
      expect(late.statusCode, late.body).toBe(409);
      expect(late.json()).toMatchObject({ code: 'CLOSE_ALREADY_MERGING' });
      expect(lookAfterCancel).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });
});
