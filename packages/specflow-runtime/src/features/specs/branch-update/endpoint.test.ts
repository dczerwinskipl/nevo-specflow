import { createAuthorization } from '@nevo/authorization';
import { DocsCapabilities } from '@nevo/specflow-contracts/docs';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import { SettingsCapabilities } from '@nevo/specflow-contracts/settings';
import { ProjectGitCapabilities, SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { WorkspaceCapabilities } from '@nevo/specflow-contracts/workspaces';
import {
  BranchUpdateError,
  continueBranchUpdate,
  readBranchCommits,
  readBranchUpdateOccupants,
  readBranchUpdateProgress,
  readBranchUpdateStatus,
  readCheckoutSpecifications,
  readContinueReadiness,
  resolveSpecificationForRead,
  SpecificationError,
  WorkspaceRegistryError,
  updateBranch,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import Fastify from 'fastify';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { specFlowRoleCapabilities } from '../../../server/roles';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { registerSharedContracts } from '../../../server/shared-contracts';
import { AuthorizationForbiddenError } from '../../auth/authorization/errors';
import {
  createRequestAuthorization,
  type RequestAuthorization,
} from '../../auth/authorization/request-authorization';
import type { SessionCoordinator } from '../../sessions';
import { hiddenCommitPaths } from '../../workspaces/files/hidden-commit-paths';
import { specsBranchUpdateEndpoint } from './endpoint';
import type { MergedChangesOf } from './reads';
import type { BranchUpdateResolver } from './resolver';

// The Runtime's validator options and serializer factory. Fastify's default serializer resolves
// every shared contract for every route and status, which takes seconds for each app a test builds.
const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

// Only the Engine operations are replaced: the routes' capability and refusal mapping are under test.
vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  continueBranchUpdate: vi.fn(),
  readBranchCommits: vi.fn(),
  readBranchUpdateOccupants: vi.fn(),
  readBranchUpdateProgress: vi.fn(),
  readBranchUpdateStatus: vi.fn(),
  readCheckoutSpecifications: vi.fn(() => Promise.resolve([SPEC])),
  readContinueReadiness: vi.fn(),
  resolveSpecificationForRead: vi.fn(),
  updateBranch: vi.fn(),
  resumeBranchUpdates: vi.fn(() => Promise.resolve([])),
}));

// The rules for hidden files are read for real; one case fails that read.
vi.mock('../../workspaces/files/hidden-commit-paths', async (original) => {
  const actual = await original<typeof import('../../workspaces/files/hidden-commit-paths')>();

  return { hiddenCommitPaths: vi.fn(actual.hiddenCommitPaths) };
});

const PROJECT = 'project-1';
const SPEC = '00000000-0000-4000-8000-000000000001';
const OPERATION = '00000000-0000-4000-8000-000000000002';
const OTHER_SPEC = '00000000-0000-4000-8000-000000000003';
const SESSION = 'session-1';
const REQUEST = '00000000-0000-4000-8000-000000000004';
const MERGED = {
  reference: '#1',
  headCommit: 'c'.repeat(40),
  mergeCommit: 'd'.repeat(40),
  base: 'main',
};
const OPEN_OPERATION = {
  operationId: OPERATION,
  specId: SPEC,
  occupants: [SPEC],
  stage: 'conflicts',
  branch: 'feature/x',
  head: 'a'.repeat(40),
  integration: { branch: 'main', source: 'configured', commit: 'b'.repeat(40) },
  base: 'git',
  conflicts: [],
  resolvers: [],
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
};
const occupant = (specId: string) => ({ specId, directory: 'specs/active/' + specId });
const engine = { context: { project: { projectId: PROJECT } } } as unknown as SpecFlowEngine;

interface Check {
  readonly capability: string;
  readonly scope: Readonly<Record<string, string>>;
}

/** Records every capability check; `refuse` names the one that is forbidden. */
function authz(refuse?: (check: Check) => boolean) {
  const checks: Check[] = [];
  const require = vi.fn((check: Check) => {
    checks.push(check);
    if (refuse?.(check) === true) {
      throw new AuthorizationForbiddenError();
    }
  });

  return { checks, require: require as unknown as RequestAuthorization['require'] };
}

function resolverMock() {
  const resolveWithAgent = vi.fn(() => Promise.reject(new Error('not expected')));
  const stopAndAbort = vi.fn(
    async (request: { readonly authorizeHolder?: (id: string) => Promise<void> }) => {
      await request.authorizeHolder?.(SESSION);

      throw new BranchUpdateError('BRANCH_UPDATE_NOT_FOUND', 'There is no such open update.');
    },
  );
  const resolver = {
    resolveWithAgent,
    stopAndAbort,
    assertNotStopping: () => undefined,
  } as unknown as BranchUpdateResolver;

  return { resolver, resolveWithAgent };
}

const coordinator = {
  // The store-derived identity of a Session of this Specification.
  store: {
    call: () => Promise.resolve({ projectId: PROJECT, sessionId: SESSION, specId: SPEC }),
  },
} as unknown as SessionCoordinator;

const mergedChanges = vi.fn<MergedChangesOf>();

beforeEach(() => {
  mergedChanges.mockReset().mockResolvedValue([MERGED]);
});

function appWithEngine(
  require: RequestAuthorization['require'],
  resolver: BranchUpdateResolver = resolverMock().resolver,
  can: RequestAuthorization['can'] = () => true,
) {
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () =>
      ({
        requireAccess: () => undefined,
        requireCapabilityInAnyScope: () => undefined,
        require,
        can,
        readContext: () => ({ subject: 'owner' }),
      }) as unknown as RequestAuthorization,
  });
  void app.register(specsBranchUpdateEndpoint, {
    engine,
    resolver,
    sessions: () => coordinator,
    mergedChanges,
  });

  return app;
}

afterEach(() => {
  vi.mocked(continueBranchUpdate).mockReset();
  vi.mocked(readBranchUpdateStatus).mockReset();
  vi.mocked(readBranchUpdateOccupants).mockReset();
});

describe('branch update routes', () => {
  it('read with spec.view and change with spec.update-branch at the Specification scope', async () => {
    const { checks, require } = authz();
    vi.mocked(readBranchUpdateStatus).mockRejectedValue(
      new BranchUpdateError('BRANCH_UPDATE_GIT_OFF', 'Git is off for this project.'),
    );
    vi.mocked(readBranchUpdateOccupants).mockResolvedValue([occupant(SPEC)]);
    vi.mocked(continueBranchUpdate).mockRejectedValue(
      new BranchUpdateError('BRANCH_UPDATE_NOT_FOUND', 'There is no such open update.'),
    );
    const app = appWithEngine(require);
    try {
      const read = await app.inject({ method: 'GET', url: `/api/specs/${SPEC}/branch-update` });
      expect(read.statusCode).toBe(422);
      expect(checks.map((check) => [check.capability, check.scope])).toEqual([
        ['spec.view', { projectId: PROJECT, specId: SPEC }],
      ]);
      checks.length = 0;
      const change = await app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/branch-update/${OPERATION}/continue`,
        payload: { reviewFingerprint: 'f'.repeat(64), reviewed: [] },
      });
      expect(change.statusCode).toBe(404);
      expect(checks.map((check) => check.capability)).toEqual(['spec.update-branch']);
    } finally {
      await app.close();
    }
  });

  it('answers the stage of one update with spec.view, apart from the status', async () => {
    const { checks, require } = authz();
    const progress = { operationId: OPERATION, stage: 'merge-initiated', running: true } as const;
    vi.mocked(readBranchUpdateProgress).mockResolvedValue(progress);
    const app = appWithEngine(require);
    try {
      const url = `/api/specs/${SPEC}/branch-update/${OPERATION}/stage`;
      const read = await app.inject({ method: 'GET', url });
      expect([read.statusCode, read.json()]).toEqual([200, progress]);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(checks.map((check) => [check.capability, check.scope])).toEqual([
        ['spec.view', { projectId: PROJECT, specId: SPEC }],
      ]);
      expect(readBranchUpdateStatus).not.toHaveBeenCalled();
      expect(mergedChanges).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('update with what the host says was merged, never with what the caller says', async () => {
    vi.mocked(readBranchUpdateOccupants).mockResolvedValue([occupant(SPEC)]);
    vi.mocked(updateBranch).mockResolvedValue({ kind: 'up-to-date' });
    const app = appWithEngine(authz().require);
    const update = async (fields: object) => {
      const { statusCode } = await app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/branch-update`,
        payload: { operationId: OPERATION, previewFingerprint: 'f'.repeat(64), ...fields },
      });

      return [statusCode, vi.mocked(updateBranch).mock.lastCall?.[1]];
    };

    try {
      expect(await update({ takenBack: 'keep' })).toEqual([
        200,
        expect.objectContaining({ takenBack: 'keep', merged: [MERGED] }),
      ]);
      expect(mergedChanges).toHaveBeenLastCalledWith(SPEC, { fresh: true });
      expect(await update({ from: 'upstream' })).toEqual([
        200,
        expect.objectContaining({ from: 'upstream', merged: [] }),
      ]);
      expect((await update({ takenBack: 'drop' }))[0]).toBe(400);
      expect((await update({ merged: [MERGED] }))[0]).toBe(400);
      expect(updateBranch).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });

  it('tell a reader whether they may change the branch', async () => {
    const { require } = authz();
    const merged = {
      references: ['#1'],
      takenBack: {
        references: ['#1'],
        count: 1,
        paths: ['app.txt'],
        canKeep: true,
        remove: { bothSides: { count: 0, paths: [] }, consequences: [] },
      },
    };
    vi.mocked(readBranchUpdateStatus).mockResolvedValue({
      kind: 'preview',
      preview: {
        specId: SPEC,
        workspaceId: 'workspace-1',
        checkout: 'linked',
        branch: 'feature/x',
        head: 'a'.repeat(40),
        integration: { branch: 'main', source: 'configured', commit: 'b'.repeat(40) },
        relation: {
          ahead: 1,
          behind: 1,
          upToDate: false,
          bothSides: { count: 0, paths: [] },
        },
        merged,
        blockers: [],
        consequences: [],
        fingerprint: 'f'.repeat(64),
      },
    } as unknown as Awaited<ReturnType<typeof readBranchUpdateStatus>>);
    const asked: unknown[] = [];
    const app = appWithEngine(require, undefined, (check) => {
      asked.push(check);

      return false;
    });
    try {
      const read = await app.inject({ method: 'GET', url: `/api/specs/${SPEC}/branch-update` });
      expect(read.json()).toMatchObject({
        canUpdate: false,
        canCompare: false,
        preview: { merged },
      });
      expect(asked).toMatchObject([
        { capability: 'spec.update-branch', scope: { projectId: PROJECT, specId: SPEC } },
        { capability: 'repository.view', scope: { projectId: PROJECT } },
      ]);

      const url = `/api/specs/${SPEC}/branch-update?from=upstream`;
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(200);
      const { calls } = vi.mocked(readBranchUpdateStatus).mock;
      expect(calls.map((call) => call.slice(0, 3))).toEqual([
        [engine, SPEC, undefined],
        [engine, SPEC, 'upstream'],
      ]);
      // Only the Engine knows whether an update is open: then the host is not asked.
      expect(mergedChanges).not.toHaveBeenCalled();
      expect(await Promise.all(calls.map(async (call) => call[3]?.()))).toEqual([[MERGED], []]);
      expect(mergedChanges).toHaveBeenCalledExactlyOnceWith(SPEC, { fresh: false });
    } finally {
      await app.close();
    }
  });

  it('name the content of a file only to who may read it, and never of a hidden one', async () => {
    const root = await mkdtemp(join(tmpdir(), 'readiness-content-'));
    await mkdir(join(root, 'private'));
    await writeFile(join(root, '.nevoignore'), 'private/\n');
    await writeFile(join(root, 'private/was.txt'), 'a text that Git finds again\n');
    const git = (...args: readonly string[]) => execFileSync('git', args, { cwd: root });
    git('init', '-q');
    git('add', '-A');
    git('-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'base');
    git('mv', 'private/was.txt', 'renamed.txt');
    const content = 'c'.repeat(64);
    const conflict = (path: string) => ({
      ...{ path, kind: 'content', resolution: 'open', content },
      ...{ markers: true, unmerged: true, present: true, edited: false },
    });
    const outside = (path: string) => ({ path, change: 'untracked', present: true, content });
    const readiness = {
      conflicts: [conflict('app.txt'), conflict('private/a.txt')],
      markersRemaining: ['app.txt', 'private/a.txt'],
      choiceRequired: [],
      acceptedAsIs: [],
      invalidAccept: [],
      outsideChanges: [outside('.env'), outside('new.txt'), outside('renamed.txt')],
      included: [outside('private/b.txt'), outside('also.txt')],
      invalidInclude: [],
      turnRunning: false,
      ready: false,
      reviewFingerprint: 'f'.repeat(64),
    };
    vi.mocked(readContinueReadiness).mockResolvedValue(readiness as never);
    vi.mocked(readBranchUpdateStatus).mockResolvedValue({
      kind: 'operation',
      operation: OPEN_OPERATION,
      readiness,
    } as never);
    vi.mocked(resolveSpecificationForRead).mockResolvedValue({
      status: 'available',
      workspaceRoot: root,
    } as never);
    vi.mocked(readBranchUpdateOccupants).mockResolvedValue([occupant(SPEC)]);
    vi.mocked(continueBranchUpdate).mockResolvedValue(OPEN_OPERATION as never);
    const everyRight = ['repository.view', 'repository.view-worktree', 'spec.view'];
    const reviewed = [{ path: 'app.txt', shown: content }];
    let unshown: string[] = [];
    const read = async (rights: readonly string[], others = true) => {
      const app = appWithEngine(
        authz().require,
        undefined,
        ({ capability, scope }) =>
          rights.includes(capability) && (others || (scope?.specId ?? SPEC) === SPEC),
      );
      const base = `/api/specs/${SPEC}/branch-update`;
      try {
        const own = await app.inject({ url: `${base}/${OPERATION}/readiness` });
        const status = await app.inject({ url: base });
        expect([own.statusCode, status.statusCode], own.body + status.body).toEqual([200, 200]);

        const confirmed = await app.inject({
          method: 'POST',
          url: `${base}/${OPERATION}/continue`,
          payload: { reviewFingerprint: readiness.reviewFingerprint, reviewed },
        });
        expect(confirmed.statusCode, confirmed.body).toBe(200);
        // Continue is told of the same files that the reads gave without their content.
        const request = vi.mocked(continueBranchUpdate).mock.lastCall![1];
        expect(request.reviewed).toEqual(reviewed);
        const { conflicts, outsideChanges, included } = readiness;
        const paths = [...conflicts, ...outsideChanges, ...included].map(({ path }) => path);
        unshown = paths.filter((path) => request.cannotShow?.(path));

        return [own.json<object>(), status.json<{ readiness: object }>().readiness];
      } finally {
        await app.close();
      }
    };

    try {
      for (const answer of await read(everyRight)) {
        expect(answer).toMatchObject({ reviewFingerprint: readiness.reviewFingerprint });
        const { conflicts, outsideChanges, included } = answer as typeof readiness;
        const named = [...conflicts, ...outsideChanges, ...included].map((file) => [
          file.path,
          file.content,
        ]);
        expect(named).toEqual([
          ['app.txt', content],
          ['private/a.txt', undefined],
          ['.env', undefined],
          ['new.txt', content],
          // Listed as renamed from a hidden file, so without its content.
          ['renamed.txt', undefined],
          ['private/b.txt', undefined],
          ['also.txt', content],
        ]);
      }

      expect(unshown).toEqual(['private/a.txt', '.env', 'renamed.txt', 'private/b.txt']);

      const withoutRight = [];
      for (const right of everyRight) {
        withoutRight.push(...(await read(everyRight.filter((other) => other !== right))));
        expect(unshown).toHaveLength(7);
      }

      // A checkout that holds the work of another Specification, which the caller may not see.
      vi.mocked(readCheckoutSpecifications).mockResolvedValue([SPEC, OTHER_SPEC]);
      withoutRight.push(...(await read(everyRight, false)));
      expect(unshown).toHaveLength(7);
      vi.mocked(readCheckoutSpecifications).mockResolvedValue([SPEC]);
      // Continue and Abort need the status also when the rules cannot be read.
      const denied = Object.assign(new Error('permission denied'), { code: 'EACCES' });
      vi.mocked(hiddenCommitPaths)
        .mockRejectedValueOnce(denied)
        .mockRejectedValueOnce(denied)
        .mockRejectedValueOnce(denied);
      const withoutRules = await read(everyRight);
      expect(unshown).toHaveLength(7);
      expect(hiddenCommitPaths).toHaveBeenCalledTimes(6);
      for (const answer of [...withoutRight, ...withoutRules]) {
        expect(answer).toMatchObject({ reviewFingerprint: readiness.reviewFingerprint });
        expect(JSON.stringify(answer)).not.toContain(content);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuse a change of a shared checkout without spec.update-branch on every Specification in it', async () => {
    const { checks, require } = authz((check) => check.scope.specId === OTHER_SPEC);
    vi.mocked(readBranchUpdateOccupants).mockResolvedValue([occupant(SPEC), occupant(OTHER_SPEC)]);
    const app = appWithEngine(require);
    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/branch-update/${OPERATION}/continue`,
        payload: { reviewFingerprint: 'f'.repeat(64), reviewed: [] },
      });
      expect(response.statusCode).toBe(403);
      expect(checks.at(-1)).toMatchObject({
        capability: 'spec.update-branch',
        scope: { specId: OTHER_SPEC },
      });
      expect(continueBranchUpdate).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('refuse Resolve with agent in a new Session without project-wide session.execute-write', async () => {
    const { checks, require } = authz((check) => check.capability === 'session.execute-write');
    vi.mocked(readBranchUpdateOccupants).mockResolvedValue([occupant(SPEC)]);
    const { resolver, resolveWithAgent } = resolverMock();
    const app = appWithEngine(require, resolver);
    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/branch-update/${OPERATION}/resolver`,
        payload: { requestId: REQUEST, session: { kind: 'fresh' }, provider: 'codex' },
      });
      expect(response.statusCode).toBe(403);
      expect(checks.map((check) => check.capability)).toEqual([
        'spec.update-branch',
        'spec.start-session',
        'session.create',
        'session.execute-write',
      ]);
      // Never at the Specification's scope.
      expect(checks.at(-1)!.scope).toEqual({ projectId: PROJECT });
      expect(resolveWithAgent).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('refuse Resolve with agent in a chosen Session without session.manage on it', async () => {
    const { checks, require } = authz((check) => check.capability === 'session.manage');
    vi.mocked(readBranchUpdateOccupants).mockResolvedValue([occupant(SPEC)]);
    const { resolver, resolveWithAgent } = resolverMock();
    const app = appWithEngine(require, resolver);
    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/branch-update/${OPERATION}/resolver`,
        payload: { requestId: REQUEST, session: { kind: 'reuse', sessionId: SESSION } },
      });
      expect(response.statusCode).toBe(403);
      expect(checks.at(-1)).toMatchObject({
        capability: 'session.manage',
        scope: { projectId: PROJECT, specId: SPEC, sessionId: SESSION },
      });
      expect(resolveWithAgent).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("refuse Stop agent & abort without session.manage on the agent's Session", async () => {
    const { checks, require } = authz((check) => check.capability === 'session.manage');
    vi.mocked(readBranchUpdateOccupants).mockResolvedValue([occupant(SPEC)]);
    const app = appWithEngine(require);
    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/branch-update/${OPERATION}/stop-and-abort`,
        payload: { requestId: REQUEST },
      });
      expect(response.statusCode).toBe(403);
      expect(checks.at(-1)).toMatchObject({
        capability: 'session.manage',
        scope: { sessionId: SESSION },
      });
    } finally {
      await app.close();
    }
  });

  it('answer a refusal with its code, message, reason and the details that name it', async () => {
    vi.mocked(readBranchUpdateOccupants).mockResolvedValue([occupant(SPEC)]);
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
        payload: { reviewFingerprint: 'f'.repeat(64), reviewed: [] },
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

  it.each([
    ['SPEC_NOT_FOUND', 404],
    ['SPEC_VALIDATION_ERROR', 400],
  ] as const)('answer %s of an unknown or invalid id with %i', async (code, status) => {
    vi.mocked(readBranchUpdateStatus).mockRejectedValue(new SpecificationError(code, 'No such.'));
    const app = appWithEngine(() => undefined);
    try {
      const response = await app.inject(`/api/specs/${SPEC}/branch-update`);
      expect(response.statusCode).toBe(status);
      expect(response.json()).toEqual({ error: code, code, message: 'No such.' });
    } finally {
      await app.close();
    }
  });

  it.each([
    new SpecificationError('SPEC_SOURCE_INVALID', 'No manifest: /private/path'),
    new WorkspaceRegistryError('REGISTRY_WORKSPACE_MISMATCH', 'Not it: /private/path'),
  ])('answer $code of a checkout that cannot be used as its unavailable source', async (error) => {
    vi.mocked(readBranchUpdateStatus).mockRejectedValue(error);
    const app = appWithEngine(() => undefined);
    try {
      const response = await app.inject(`/api/specs/${SPEC}/branch-update`);
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ code: 'SPEC_SOURCE_UNAVAILABLE' });
      expect(response.body).not.toContain('private');
    } finally {
      await app.close();
    }
  });
});

describe('the commit list tells a reader whether they may open each commit (#428)', () => {
  type Range = Parameters<typeof readBranchCommits>[1]['range'];
  const page = (range: Range) => ({
    range,
    integration: { branch: 'main', commit: 'b'.repeat(40) },
    head: 'a'.repeat(40),
    total: 0,
    commits: [],
  });

  /** The real authorization with the built-in roles: one developer or viewer at the given scope. */
  async function askFor(
    role: 'viewer' | 'developer',
    scope: Readonly<Record<string, string>>,
    query: string,
  ) {
    const subject = { kind: 'user' as const, id: role };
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
    vi.mocked(readBranchCommits).mockReset().mockResolvedValue(page('branch'));
    const app = Fastify({ ajv, schemaController });
    registerSharedContracts(app);
    registerRuntimeErrorHandler(app);
    app.decorateRequest('authz', {
      getter: () => createRequestAuthorization({ mode: 'subject', subject }, authorization),
    });
    void app.register(specsBranchUpdateEndpoint, {
      engine,
      resolver: resolverMock().resolver,
      lastMergedChanges: () => Promise.resolve([MERGED]),
    });
    try {
      return await app.inject({
        method: 'GET',
        url: `/api/specs/${SPEC}/branch/commits?${query}`,
      });
    } finally {
      await app.close();
    }
  }

  const listFor = async (
    role: 'viewer' | 'developer',
    scope: Readonly<Record<string, string>>,
    range: Range = 'branch',
  ) => {
    const list = await askFor(role, scope, `range=${range}`);
    expect(list.statusCode, list.body).toBe(200);

    return list.json<{ readonly canViewChanges: boolean }>().canViewChanges;
  };

  it('is false for a viewer, true for a developer at the project, false for a developer at the Specification', async () => {
    expect(await listFor('viewer', { projectId: PROJECT })).toBe(false);
    expect(await listFor('developer', { projectId: PROJECT })).toBe(true);
    expect(await listFor('developer', { projectId: PROJECT, specId: SPEC })).toBe(false);
    expect(await listFor('developer', { specId: SPEC })).toBe(false);
  });

  it('is true for the incoming commits too, and only for who reads the repository', async () => {
    expect(await listFor('developer', { projectId: PROJECT }, 'incoming')).toBe(true);
    expect(await listFor('viewer', { projectId: PROJECT }, 'incoming')).toBe(false);
  });

  it('lists what a push or a pull moves only for who reads the repository, with the search', async () => {
    for (const range of ['outgoing', 'origin'] as const) {
      const query = `range=${range}`;
      const viewer = await askFor('viewer', { projectId: PROJECT }, query);
      expect(viewer.statusCode).toBe(403);
      const narrow = await askFor('developer', { projectId: PROJECT, specId: SPEC }, query);
      expect(narrow.statusCode).toBe(403);
      expect(readBranchCommits).not.toHaveBeenCalled();
    }

    const found = await askFor(
      'developer',
      { projectId: PROJECT },
      'range=outgoing&q=booking&limit=5',
    );
    expect(found.statusCode, found.body).toBe(200);
    expect(readBranchCommits).toHaveBeenCalledExactlyOnceWith(engine, {
      specId: SPEC,
      range: 'outgoing',
      search: 'booking',
      limit: 5,
      merged: [MERGED],
    });
  });
});

describe('the status tells a reader whether they may compare the branch (#428 B4)', () => {
  /** The real authorization with the built-in roles: one developer or viewer at the given scope. */
  async function canCompareFor(
    role: 'viewer' | 'developer',
    scope: Readonly<Record<string, string>>,
  ) {
    const subject = { kind: 'user' as const, id: role };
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
    vi.mocked(readBranchUpdateStatus).mockResolvedValue({
      kind: 'preview',
      preview: {
        specId: SPEC,
        workspaceId: 'workspace-1',
        checkout: 'linked',
        blockers: [],
        consequences: [],
        fingerprint: 'f'.repeat(64),
      },
    } as unknown as Awaited<ReturnType<typeof readBranchUpdateStatus>>);
    const app = Fastify({ ajv, schemaController });
    registerSharedContracts(app);
    registerRuntimeErrorHandler(app);
    app.decorateRequest('authz', {
      getter: () => createRequestAuthorization({ mode: 'subject', subject }, authorization),
    });
    void app.register(specsBranchUpdateEndpoint, { engine, resolver: resolverMock().resolver });
    try {
      const read = await app.inject({ method: 'GET', url: `/api/specs/${SPEC}/branch-update` });
      expect(read.statusCode, read.body).toBe(200);

      return read.json<{ readonly canCompare: boolean }>().canCompare;
    } finally {
      await app.close();
    }
  }

  it('is true only for repository.view at the project', async () => {
    expect(await canCompareFor('viewer', { projectId: PROJECT })).toBe(false);
    expect(await canCompareFor('developer', { projectId: PROJECT })).toBe(true);
    expect(await canCompareFor('developer', { projectId: PROJECT, specId: SPEC })).toBe(false);
    expect(await canCompareFor('developer', { specId: SPEC })).toBe(false);
  });
});
