// The commit and range changes routes over a fake source (no Git): View at the Specification scope,
// the caller's read access (repository.view at the project scope only), the boundary validation,
// the document refusals and the shapes. The Engine reads behind them: specflow-engine
// test/git/commit-changes.test.ts, test/workflow/commit-read-access.git.test.ts and
// test/workflow/range-read-access.git.test.ts.
import { createAuthorization } from '@nevo/authorization';
import {
  RepositoryCapabilities,
  type CommitChanges,
  type CommitPatches,
  type RangeChanges,
  type RangePatches,
} from '@nevo/specflow-contracts/documents';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import { SettingsCapabilities } from '@nevo/specflow-contracts/settings';
import { ProjectGitCapabilities, SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { DocsCapabilities } from '@nevo/specflow-contracts/docs';
import { WorkspaceCapabilities } from '@nevo/specflow-contracts/workspaces';
import { DocumentError, type CommitReadAccess, type SpecFlowEngine } from '@nevo/specflow-engine';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { specFlowRoleCapabilities } from '../../../server/roles';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { registerSharedContracts } from '../../../server/shared-contracts';
import { AuthorizationForbiddenError } from '../../auth/authorization/errors';
import {
  createRequestAuthorization,
  type RequestAuthorization,
} from '../../auth/authorization/request-authorization';
import { createGitFeature } from '../feature';
import { createEngineCheckoutGitSource, type CheckoutGitSource } from '../source';

// The Runtime's validator options and serializer factory. Fastify's default serializer resolves
// every shared contract for every route and status, which takes seconds for each app a test builds.
const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

const PROJECT = 'project-1';
const SPEC = '00000000-0000-4000-8000-000000000001';
const SHA = 'a'.repeat(40);
const PARENT = 'b'.repeat(40);
const KEY = 'c'.repeat(32);
const changesUrl = (sha = SHA) => `/api/specs/${SPEC}/git/commits/${sha}/changes`;
const patchesUrl = (sha = SHA) => `/api/specs/${SPEC}/git/commits/${sha}/patches`;

const changes: CommitChanges = {
  repository: 'repo-1',
  readKey: KEY,
  sha: SHA,
  parent: PARENT,
  totals: { files: 2, additions: 3, deletions: 1 },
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
    },
    {
      path: 'specs/active/demo/state.yaml',
      status: 'A',
      additions: 0,
      deletions: 0,
      binary: false,
      newMode: '100644',
      object: 'file',
      kind: 'specflow-record',
    },
  ],
};

const patches: CommitPatches = {
  sha: SHA,
  files: [
    { path: 'src/Program.cs', state: 'patch', patch: 'diff --git a/x b/x\n', bytes: 19 },
    { path: 'big.txt', state: 'too-large', limit: 'threshold', limitBytes: 256 * 1024 },
    { path: 'gone.txt', state: 'missing' },
    { path: 'slow.bin', state: 'unavailable', cause: 'git-timeout' },
  ],
};

const BASE = 'd'.repeat(40);
const HEAD = 'e'.repeat(40);
const rangeChangesUrl = (base = BASE, head = HEAD) =>
  `/api/specs/${SPEC}/git/compare/${base}/${head}/changes`;
const rangePatchesUrl = (base = BASE, head = HEAD) =>
  `/api/specs/${SPEC}/git/compare/${base}/${head}/patches`;
const rangeChanges: RangeChanges = {
  repository: changes.repository,
  readKey: KEY,
  base: BASE,
  head: HEAD,
  totals: changes.totals,
  files: changes.files,
};
const rangePatches: RangePatches = { base: BASE, head: HEAD, files: patches.files };

type CommitSource = Pick<
  CheckoutGitSource,
  'commitChanges' | 'commitPatches' | 'rangeChanges' | 'rangePatches'
>;

function fakeSource(overrides: Partial<CommitSource> = {}) {
  const source = {
    state: vi.fn(() => Promise.reject(new Error('not expected'))),
    commit: vi.fn(() => Promise.reject(new Error('not expected'))),
    commitChanges: vi.fn<CommitSource['commitChanges']>(() => Promise.resolve(changes)),
    commitPatches: vi.fn<CommitSource['commitPatches']>(() => Promise.resolve(patches)),
    rangeChanges: vi.fn<CommitSource['rangeChanges']>(() => Promise.resolve(rangeChanges)),
    rangePatches: vi.fn<CommitSource['rangePatches']>(() => Promise.resolve(rangePatches)),
    worktreeChanges: vi.fn(() => Promise.reject(new Error('not expected'))),
    worktreePatches: vi.fn(() => Promise.reject(new Error('not expected'))),
    specifications: vi.fn(() => Promise.reject(new Error('not expected'))),
    ...overrides,
  };

  return source;
}

/**
 * Records every required capability check (`refuse` makes each one forbidden) and every advisory
 * `can` (the read access), which `repository` answers.
 */
function listen(source: CheckoutGitSource | undefined, refuse = false, repository = false) {
  const checks: { capability: string; scope: unknown }[] = [];
  const asked: { capability: string; scope: unknown }[] = [];
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () =>
      ({
        requireAccess: () => undefined,
        require: (check: { capability: string; scope: unknown }) => {
          checks.push({ capability: check.capability, scope: check.scope });
          if (refuse) {
            throw new AuthorizationForbiddenError();
          }
        },
        can: (check: { capability: string; scope: unknown }) => {
          asked.push({ capability: check.capability, scope: check.scope });

          return repository;
        },
      }) as unknown as RequestAuthorization,
  });
  void createGitFeature({ ...(source ? { source } : {}), projectId: () => PROJECT }).register?.(
    app,
  );
  apps.push(app);

  return { app, checks, asked };
}

const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('attempt commit changes routes', () => {
  it('read the manifest and a batch of patches under spec.view at the Specification scope', async () => {
    const source = fakeSource();
    const { app, checks } = listen(source);

    const manifest = await app.inject(changesUrl());
    expect(manifest.statusCode, manifest.body).toBe(200);
    expect(manifest.json()).toEqual(changes);
    expect(manifest.headers['cache-control']).toBe('no-store');
    expect(source.commitChanges).toHaveBeenCalledWith(SPEC, SHA, 'attempts');

    const request = {
      readKey: KEY,
      files: [{ path: 'src/Program.cs' }, { path: 'b.txt', previousPath: 'a.txt' }],
    };
    const batch = await app.inject({ method: 'POST', url: patchesUrl(), payload: request });
    expect(batch.statusCode, batch.body).toBe(200);
    expect(batch.json()).toEqual(patches);
    expect(source.commitPatches).toHaveBeenCalledWith(SPEC, SHA, request, 'attempts');

    const full = await app.inject({
      method: 'POST',
      url: patchesUrl(),
      payload: { readKey: KEY, files: [{ path: 'big.txt' }], full: true },
    });
    expect(full.statusCode, full.body).toBe(200);
    expect(source.commitPatches).toHaveBeenLastCalledWith(
      SPEC,
      SHA,
      { readKey: KEY, files: [{ path: 'big.txt' }], full: true },
      'attempts',
    );

    expect(checks).toEqual(
      Array.from({ length: 3 }, () => ({
        capability: 'spec.view',
        scope: { projectId: PROJECT, specId: SPEC },
      })),
    );
  });

  it('read with branch access only for repository.view, asked at the project scope alone', async () => {
    const source = fakeSource();
    const { app, checks, asked } = listen(source, false, true);

    const manifest = await app.inject(changesUrl());
    const request = { readKey: KEY, files: [{ path: 'src/Program.cs' }] };
    const batch = await app.inject({ method: 'POST', url: patchesUrl(), payload: request });

    expect([manifest.statusCode, batch.statusCode]).toEqual([200, 200]);
    expect(source.commitChanges).toHaveBeenCalledWith(SPEC, SHA, 'branch');
    expect(source.commitPatches).toHaveBeenCalledWith(SPEC, SHA, request, 'branch');
    // spec.view still guards both routes; repository.view is never asked at a Specification scope.
    expect(checks.map((check) => check.capability)).toEqual(['spec.view', 'spec.view']);
    expect(asked).toEqual(
      Array.from({ length: 2 }, () => ({
        capability: 'repository.view',
        scope: { projectId: PROJECT },
      })),
    );
  });

  it('answer a hidden file with its paths and status alone', async () => {
    const hidden = {
      path: 'src/b.ts',
      previousPath: '.env',
      status: 'R',
      additions: 0,
      deletions: 0,
      binary: false,
      object: 'file',
      kind: 'code',
      hidden: true,
    } as const;
    const source = fakeSource({
      commitChanges: () => Promise.resolve({ ...changes, files: [...changes.files, hidden] }),
    });
    const { app } = listen(source);

    const manifest = await app.inject(changesUrl());
    expect(manifest.statusCode, manifest.body).toBe(200);
    expect(manifest.json<CommitChanges>().files.at(-1)).toEqual(hidden);
  });

  it('refuse a caller without spec.view before reading', async () => {
    const source = fakeSource();
    const { app } = listen(source, true);

    const manifest = await app.inject(changesUrl());
    const batch = await app.inject({
      method: 'POST',
      url: patchesUrl(),
      payload: { readKey: KEY, files: [{ path: 'a.txt' }] },
    });

    expect([manifest.statusCode, batch.statusCode]).toEqual([403, 403]);
    expect(source.commitChanges).not.toHaveBeenCalled();
    expect(source.commitPatches).not.toHaveBeenCalled();
  });

  it('answer the Engine refusals with their document status', async () => {
    const source = fakeSource({
      commitChanges: () =>
        Promise.reject(new DocumentError('COMMIT_NOT_FOUND', 'Not an attempt commit.')),
      commitPatches: () =>
        Promise.reject(new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'Git is off.')),
    });
    const { app } = listen(source);

    const manifest = await app.inject(changesUrl());
    expect(manifest.statusCode).toBe(404);
    expect(manifest.json()).toMatchObject({ code: 'COMMIT_NOT_FOUND' });
    expect(manifest.headers['cache-control']).toBe('no-store');

    const batch = await app.inject({
      method: 'POST',
      url: patchesUrl(),
      payload: { readKey: KEY, files: [{ path: 'a.txt' }] },
    });
    expect(batch.statusCode).toBe(503);
    expect(batch.json()).toMatchObject({ code: 'SPEC_SOURCE_UNAVAILABLE' });
  });

  it('fail the whole request closed when the exclusion rules cannot be read', async () => {
    // What the source rejects with when `.nevoignore` exists but cannot be read (`hidden-paths`).
    const denied = () =>
      Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }));
    const { app } = listen(fakeSource({ commitChanges: denied, commitPatches: denied }));

    const manifest = await app.inject(changesUrl());
    const batch = await app.inject({
      method: 'POST',
      url: patchesUrl(),
      payload: { readKey: KEY, files: [{ path: 'private/notes.md' }] },
    });

    expect([manifest.statusCode, batch.statusCode]).toEqual([500, 500]);
    expect(batch.body).not.toContain('"state"');
  });

  it('answer a patches request whose read key changed with 409 COMMIT_READ_STALE', async () => {
    const source = fakeSource({
      commitPatches: () =>
        Promise.reject(new DocumentError('COMMIT_READ_STALE', 'The settings changed.')),
    });
    const { app } = listen(source);

    const batch = await app.inject({
      method: 'POST',
      url: patchesUrl(),
      payload: { readKey: KEY, files: [{ path: 'a.txt' }] },
    });
    expect(batch.statusCode).toBe(409);
    expect(batch.json()).toMatchObject({ code: 'COMMIT_READ_STALE' });
  });

  it('answer 503 without a Git source (the demo Runtime)', async () => {
    const { app } = listen(undefined);

    const manifest = await app.inject(changesUrl());
    expect(manifest.statusCode).toBe(503);
    expect(manifest.json()).toMatchObject({ code: 'SPEC_SOURCE_UNAVAILABLE' });
  });

  it('refuse a commit not named by its full id and a batch over 15 files at the boundary', async () => {
    const source = fakeSource();
    const { app } = listen(source);

    for (const sha of ['HEAD', 'abc1234', 'A'.repeat(40), 'g'.repeat(40), 'a'.repeat(41)]) {
      const manifest = await app.inject(changesUrl(sha));
      expect(manifest.statusCode, sha).toBe(400);
    }

    const sixteen = Array.from({ length: 16 }, (_, index) => ({ path: `f${index}.txt` }));
    for (const payload of [
      { readKey: KEY, files: sixteen },
      { readKey: KEY, files: [] },
      { readKey: KEY, files: [{ path: '' }] },
      { readKey: KEY, files: [{ path: 'a\0.txt' }] },
      { files: [{ path: 'a.txt' }] },
      { readKey: 'stale', files: [{ path: 'a.txt' }] },
    ]) {
      const batch = await app.inject({ method: 'POST', url: patchesUrl(), payload });
      expect(batch.statusCode, JSON.stringify(payload).slice(0, 40)).toBe(400);
    }

    expect(source.commitChanges).not.toHaveBeenCalled();
    expect(source.commitPatches).not.toHaveBeenCalled();
  });

  it('refuse full with two files and a repeated path through the Engine request rule', async () => {
    // The production source: the Engine refuses the request before it opens anything.
    const engine = {} as SpecFlowEngine;
    const source = createEngineCheckoutGitSource(engine, () => Promise.resolve({} as never));
    const { app } = listen(source);

    for (const payload of [
      { readKey: KEY, files: [{ path: 'a.txt' }, { path: 'b.txt' }], full: true },
      { readKey: KEY, files: [{ path: 'a.txt' }, { path: 'a.txt', previousPath: 'b.txt' }] },
    ]) {
      const batch = await app.inject({ method: 'POST', url: patchesUrl(), payload });
      expect(batch.statusCode, batch.body).toBe(400);
      expect(batch.json()).toMatchObject({ code: 'DOCUMENT_OPERATION_INVALID' });
    }
  });

  it('accept the largest valid batch written in JSON escapes and answer a body over 1 MiB with 413 DOCUMENT_TOO_LARGE', async () => {
    const source = fakeSource();
    const { app } = listen(source);
    const escaped = ''.repeat(4096);
    const largest = JSON.stringify({
      readKey: KEY,
      files: Array.from({ length: 15 }, (_, index) => ({
        path: `${String(index).padStart(2, '0')}${escaped.slice(2)}`,
        previousPath: escaped,
      })),
    });

    const accepted = await app.inject({
      method: 'POST',
      url: patchesUrl(),
      headers: { 'content-type': 'application/json' },
      payload: largest,
    });
    expect(Buffer.byteLength(largest)).toBeGreaterThan(700 * 1024);
    expect(accepted.statusCode).toBe(200);
    expect(source.commitPatches).toHaveBeenCalledTimes(1);

    const batch = await app.inject({
      method: 'POST',
      url: patchesUrl(),
      payload: { readKey: KEY, files: [{ path: 'x'.repeat(1025 * 1024) }] },
    });

    expect(batch.statusCode).toBe(413);
    expect(batch.json()).toMatchObject({ code: 'DOCUMENT_TOO_LARGE' });
    expect(source.commitPatches).toHaveBeenCalledTimes(1);
  });
});

type Grant =
  | 'viewer-project'
  | 'developer-spec'
  | 'developer-project-spec'
  | 'developer-project'
  | 'developer-global'
  | 'admin-project'
  | 'repository-only';

const ATTEMPT = '1'.repeat(40);
/** A commit of the Specification's branch that no attempt of it recorded. */
const BRANCH = '2'.repeat(40);
/** A commit on another branch only: not reachable from the Specification's HEAD. */
const ELSEWHERE = '3'.repeat(40);
const UNKNOWN = '4'.repeat(40);

/**
 * The Engine's rule as the routes rely on it (the rule itself on real Git: specflow-engine
 * test/workflow/commit-read-access.git.test.ts): an attempt commit under any access, a commit
 * reachable from the branch only under `branch`, anything else the one `COMMIT_NOT_FOUND`.
 */
function ruleSource() {
  const readable = (sha: string, access: CommitReadAccess) =>
    sha === ATTEMPT || (access === 'branch' && sha === BRANCH);
  const refuse = () =>
    Promise.reject(
      new DocumentError(
        'COMMIT_NOT_FOUND',
        'The commit is not readable through this Specification.',
      ),
    );

  return fakeSource({
    commitChanges: vi.fn<CommitSource['commitChanges']>((_specId, sha, access) =>
      readable(sha, access) ? Promise.resolve({ ...changes, sha }) : refuse(),
    ),
    commitPatches: vi.fn<CommitSource['commitPatches']>((_specId, sha, _request, access) =>
      readable(sha, access) ? Promise.resolve({ ...patches, sha }) : refuse(),
    ),
    // A range (test/workflow/range-read-access.git.test.ts): only under `branch`, only the
    // comparison of the branch with its integration branch.
    rangeChanges: vi.fn<CommitSource['rangeChanges']>((_specId, base, head, access) =>
      access === 'branch' && base === BASE && head === HEAD
        ? Promise.resolve(rangeChanges)
        : refuse(),
    ),
    rangePatches: vi.fn<CommitSource['rangePatches']>((_specId, base, head, _request, access) =>
      access === 'branch' && base === BASE && head === HEAD
        ? Promise.resolve(rangePatches)
        : refuse(),
    ),
  });
}

/** The Runtime's real authorization with the built-in roles, one subject per grant. */
function listenAs(grant: Grant) {
  const subject = { kind: 'user' as const, id: grant };
  const assignment: { readonly role: string; readonly scope: Readonly<Record<string, string>> } = {
    'viewer-project': { role: 'viewer', scope: { projectId: PROJECT } },
    'developer-spec': { role: 'developer', scope: { specId: SPEC } },
    'developer-project-spec': { role: 'developer', scope: { projectId: PROJECT, specId: SPEC } },
    'developer-project': { role: 'developer', scope: { projectId: PROJECT } },
    'developer-global': { role: 'developer', scope: {} },
    'admin-project': { role: 'admin', scope: { projectId: PROJECT } },
    'repository-only': { role: 'repository', scope: { projectId: PROJECT } },
  }[grant];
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
    roles: {
      ...specFlowRoleCapabilities(),
      // Not a built-in role: repository.view alone, to show it opens no route by itself.
      repository: [RepositoryCapabilities.capabilities.View],
    },
    assignments: [{ subject, ...assignment }],
  });
  const source = ruleSource();
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () => createRequestAuthorization({ mode: 'subject', subject }, authorization),
  });
  void createGitFeature({ source, projectId: () => PROJECT }).register?.(app);
  apps.push(app);

  const read = async (sha: string) => {
    const manifest = await app.inject(changesUrl(sha));
    const batch = await app.inject({
      method: 'POST',
      url: patchesUrl(sha),
      payload: { readKey: KEY, files: [{ path: 'src/Program.cs' }] },
    });

    return { manifest, batch };
  };

  const readRange = async (base: string, head: string) => {
    const manifest = await app.inject(rangeChangesUrl(base, head));
    const batch = await app.inject({
      method: 'POST',
      url: rangePatchesUrl(base, head),
      payload: { readKey: KEY, files: [{ path: 'src/Program.cs' }] },
    });

    return { manifest, batch };
  };

  return { read, readRange, source };
}

describe('which commits a caller reads (#428, ADR 0039)', () => {
  it('a viewer reads the attempt commits only: a branch commit reads as an unknown sha', async () => {
    const { read, source } = listenAs('viewer-project');

    const attempt = await read(ATTEMPT);
    expect([attempt.manifest.statusCode, attempt.batch.statusCode]).toEqual([200, 200]);

    const branch = await read(BRANCH);
    const unknown = await read(UNKNOWN);
    expect([branch.manifest.statusCode, branch.batch.statusCode]).toEqual([404, 404]);
    expect(branch.manifest.json()).toMatchObject({ code: 'COMMIT_NOT_FOUND' });
    expect(branch.manifest.body).toBe(unknown.manifest.body);
    expect(branch.batch.body).toBe(unknown.batch.body);
    expect(source.commitChanges).toHaveBeenCalledWith(SPEC, BRANCH, 'attempts');
  });

  it.each(['developer-spec', 'developer-project-spec'] as const)(
    'a Specification-scoped repository.view (%s) does not count: a branch commit is 404',
    async (grant) => {
      const { read, source } = listenAs(grant);

      const attempt = await read(ATTEMPT);
      expect([attempt.manifest.statusCode, attempt.batch.statusCode]).toEqual([200, 200]);
      const branch = await read(BRANCH);
      expect([branch.manifest.statusCode, branch.batch.statusCode]).toEqual([404, 404]);
      expect(branch.manifest.body).toBe((await read(UNKNOWN)).manifest.body);
      expect(source.commitPatches).toHaveBeenCalledWith(
        SPEC,
        BRANCH,
        expect.anything(),
        'attempts',
      );
    },
  );

  it.each(['developer-project', 'developer-global', 'admin-project'] as const)(
    'a project-wide repository.view (%s) reads the branch commits; a commit elsewhere is 404 as an unknown one',
    async (grant) => {
      const { read, source } = listenAs(grant);

      for (const sha of [ATTEMPT, BRANCH]) {
        const commit = await read(sha);
        expect([commit.manifest.statusCode, commit.batch.statusCode], sha).toEqual([200, 200]);
        expect(commit.manifest.json<CommitChanges>().sha).toBe(sha);
      }

      const elsewhere = await read(ELSEWHERE);
      const unknown = await read(UNKNOWN);
      expect([elsewhere.manifest.statusCode, elsewhere.batch.statusCode]).toEqual([404, 404]);
      expect(elsewhere.manifest.body).toBe(unknown.manifest.body);
      expect(elsewhere.batch.body).toBe(unknown.batch.body);
      expect(source.commitChanges).toHaveBeenCalledWith(SPEC, BRANCH, 'branch');
      expect(source.commitPatches).toHaveBeenCalledWith(SPEC, BRANCH, expect.anything(), 'branch');
    },
  );

  it('repository.view alone opens neither route: spec.view still guards them', async () => {
    const { read, source } = listenAs('repository-only');

    const branch = await read(BRANCH);
    expect([branch.manifest.statusCode, branch.batch.statusCode]).toEqual([403, 403]);
    expect(source.commitChanges).not.toHaveBeenCalled();
    expect(source.commitPatches).not.toHaveBeenCalled();
  });
});

describe('the ranges of the branch against its integration branch (#428 B4)', () => {
  it('read the manifest and patches of the pinned range with the caller access', async () => {
    const source = fakeSource();
    const { app, checks, asked } = listen(source, false, true);

    const manifest = await app.inject(rangeChangesUrl());
    expect(manifest.statusCode, manifest.body).toBe(200);
    expect(manifest.json()).toEqual(rangeChanges);
    expect(manifest.headers['cache-control']).toBe('no-store');
    expect(source.rangeChanges).toHaveBeenCalledWith(SPEC, BASE, HEAD, 'branch');

    const request = { readKey: KEY, files: [{ path: 'b.txt', previousPath: 'a.txt' }] };
    const batch = await app.inject({ method: 'POST', url: rangePatchesUrl(), payload: request });
    expect(batch.statusCode, batch.body).toBe(200);
    expect(batch.json()).toEqual(rangePatches);
    expect(source.rangePatches).toHaveBeenCalledWith(SPEC, BASE, HEAD, request, 'branch');

    expect(checks.map((check) => check.capability)).toEqual(['spec.view', 'spec.view']);
    expect(asked).toEqual(
      Array.from({ length: 2 }, () => ({
        capability: 'repository.view',
        scope: { projectId: PROJECT },
      })),
    );
  });

  it('refuse a range not named by two full commit ids at the boundary, before reading', async () => {
    const source = fakeSource();
    const { app } = listen(source, false, true);

    for (const [base, head] of [
      ['HEAD', HEAD],
      [BASE, 'main'],
      ['abc1234', HEAD],
      [BASE, 'E'.repeat(40)],
      [BASE, `${HEAD}~1`],
      ['g'.repeat(40), HEAD],
    ] as const) {
      const manifest = await app.inject(rangeChangesUrl(base, head));
      const batch = await app.inject({
        method: 'POST',
        url: rangePatchesUrl(base, head),
        payload: { readKey: KEY, files: [{ path: 'a.txt' }] },
      });
      expect([manifest.statusCode, batch.statusCode], `${base} ${head}`).toEqual([400, 400]);
    }

    expect(source.rangeChanges).not.toHaveBeenCalled();
    expect(source.rangePatches).not.toHaveBeenCalled();
  });

  it('a viewer and a Specification-scoped grant read no range: the same 404 as an unknown commit', async () => {
    for (const grant of ['viewer-project', 'developer-spec', 'developer-project-spec'] as const) {
      const { read, readRange, source } = listenAs(grant);

      const range = await readRange(BASE, HEAD);
      const unknown = await read(UNKNOWN);
      expect([range.manifest.statusCode, range.batch.statusCode], grant).toEqual([404, 404]);
      expect(range.manifest.body, grant).toBe(unknown.manifest.body);
      expect(range.batch.body, grant).toBe(unknown.batch.body);
      expect(source.rangeChanges).toHaveBeenCalledWith(SPEC, BASE, HEAD, 'attempts');
    }
  });

  it('a project-wide repository.view reads the range; any other range is the same 404', async () => {
    const { read, readRange, source } = listenAs('developer-project');

    const range = await readRange(BASE, HEAD);
    expect([range.manifest.statusCode, range.batch.statusCode]).toEqual([200, 200]);
    expect(range.manifest.json<RangeChanges>()).toMatchObject({ base: BASE, head: HEAD });
    expect(source.rangePatches).toHaveBeenCalledWith(SPEC, BASE, HEAD, expect.anything(), 'branch');

    const unknown = await read(UNKNOWN);
    for (const [base, head] of [
      [BASE, ELSEWHERE],
      [HEAD, BASE],
    ] as const) {
      const other = await readRange(base, head);
      expect([other.manifest.statusCode, other.batch.statusCode]).toEqual([404, 404]);
      expect(other.manifest.body).toBe(unknown.manifest.body);
      expect(other.batch.body).toBe(unknown.batch.body);
    }
  });

  it('repository.view alone opens no range: spec.view still guards the routes', async () => {
    const { readRange, source } = listenAs('repository-only');

    const range = await readRange(BASE, HEAD);
    expect([range.manifest.statusCode, range.batch.statusCode]).toEqual([403, 403]);
    expect(source.rangeChanges).not.toHaveBeenCalled();
    expect(source.rangePatches).not.toHaveBeenCalled();
  });
});
