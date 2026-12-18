// The attempt commit changes routes over a fake source (no Git): View at the Specification scope,
// the boundary validation, the document refusals and the shapes. The Engine read behind them:
// specflow-engine test/git/commit-changes.test.ts.
import type { CommitChanges, CommitPatches } from '@nevo/specflow-contracts/documents';
import { DocumentError, type SpecFlowEngine } from '@nevo/specflow-engine';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../../server/app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { registerSharedContracts } from '../../../server/shared-contracts';
import { AuthorizationForbiddenError } from '../../auth/authorization/errors';
import type { RequestAuthorization } from '../../auth/authorization/request-authorization';
import { createGitFeature } from '../feature';
import { createEngineCheckoutGitSource, type CheckoutGitSource } from '../source';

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

type CommitSource = Pick<CheckoutGitSource, 'commitChanges' | 'commitPatches'>;

function fakeSource(overrides: Partial<CommitSource> = {}) {
  const source = {
    state: vi.fn(() => Promise.reject(new Error('not expected'))),
    commit: vi.fn(() => Promise.reject(new Error('not expected'))),
    commitChanges: vi.fn<CommitSource['commitChanges']>(() => Promise.resolve(changes)),
    commitPatches: vi.fn<CommitSource['commitPatches']>(() => Promise.resolve(patches)),
    ...overrides,
  };

  return source;
}

/** Records every capability check; `refuse` makes each one forbidden. */
function listen(source: CheckoutGitSource | undefined, refuse = false) {
  const checks: { capability: string; scope: unknown }[] = [];
  const app = Fastify({ ajv: RUNTIME_FASTIFY_OPTIONS.ajv });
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
      }) as unknown as RequestAuthorization,
  });
  void createGitFeature({ ...(source ? { source } : {}), projectId: () => PROJECT }).register?.(
    app,
  );
  apps.push(app);

  return { app, checks };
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
    expect(source.commitChanges).toHaveBeenCalledWith(SPEC, SHA);

    const request = {
      readKey: KEY,
      files: [{ path: 'src/Program.cs' }, { path: 'b.txt', previousPath: 'a.txt' }],
    };
    const batch = await app.inject({ method: 'POST', url: patchesUrl(), payload: request });
    expect(batch.statusCode, batch.body).toBe(200);
    expect(batch.json()).toEqual(patches);
    expect(source.commitPatches).toHaveBeenCalledWith(SPEC, SHA, request);

    const full = await app.inject({
      method: 'POST',
      url: patchesUrl(),
      payload: { readKey: KEY, files: [{ path: 'big.txt' }], full: true },
    });
    expect(full.statusCode, full.body).toBe(200);
    expect(source.commitPatches).toHaveBeenLastCalledWith(SPEC, SHA, {
      readKey: KEY,
      files: [{ path: 'big.txt' }],
      full: true,
    });

    expect(checks).toEqual(
      Array.from({ length: 3 }, () => ({
        capability: 'spec.view',
        scope: { projectId: PROJECT, specId: SPEC },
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
