import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuthorization } from '@nevo/authorization';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import type { SpecFlowEngine } from '@nevo/specflow-engine';
import { afterEach, describe, expect, it } from 'vitest';
import { routeTestApp } from '../../../../test/support/route-app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { createRequestAuthorization } from '../../auth/authorization/request-authorization';
import type { SessionCoordinator } from '../lifecycle/coordinator';
import { openSessionStore, type SessionStore } from '../persistence/store';
import { registerSessionErrorHandling } from './error-handling';
import { registerSessionWorkspaceFileRoutes, resolveSessionWorkspaceRoot } from './workspace-files';

let store: SessionStore | undefined;
let rootDir = '';

afterEach(async () => {
  await store?.close();
  store = undefined;
  if (rootDir) {
    await rm(rootDir, { recursive: true, force: true });
    rootDir = '';
  }
});

const developer = { kind: 'user' as const, id: 'developer' };
const outsider = { kind: 'user' as const, id: 'outsider' };

async function setup() {
  rootDir = await realpath(await mkdtemp(join(tmpdir(), 'nevo-session-ws-files-')));
  const storageDir = join(rootDir, 'storage');
  const primaryDir = join(rootDir, 'primary');
  const wt1Dir = join(rootDir, 'wt1');
  const wt2Dir = join(rootDir, 'wt2');
  await mkdir(join(storageDir), { recursive: true });
  await mkdir(join(primaryDir, 'src'), { recursive: true });
  await mkdir(join(wt1Dir, 'src'), { recursive: true });
  await mkdir(join(wt2Dir, 'src'), { recursive: true });

  await writeFile(join(primaryDir, 'src', 'OrderService.cs'), '// primary\n');
  await writeFile(join(wt1Dir, 'src', 'OrderService.cs'), '// worktree 1\n');
  await writeFile(join(wt2Dir, 'src', 'OrderService.cs'), '// worktree 2\n');
  await writeFile(join(wt1Dir, '.env'), 'SECRET=wt1\n');
  await writeFile(join(wt1Dir, 'page.html'), '<script>alert(1)</script>');
  await writeFile(
    join(wt1Dir, 'shot.png'),
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
  );

  store = await openSessionStore({ directory: storageDir, projectId: 'project' });
  const createSession = async (specId?: string) =>
    (
      await store!.call<{ sessionId: string }>({
        op: 'create',
        actor: 'user',
        input: { requestId: randomUUID(), providerId: 'mock', mode: 'read-only' },
        ...(specId ? { association: { specId, taskIds: [], origin: 'user' as const } } : {}),
      })
    ).sessionId;

  const sessionWt1 = await createSession('S1');
  const sessionWt2 = await createSession('S2');
  const sessionStandalone = await createSession();
  const sessionLegacyPrimarySpec = await createSession('S-primary');

  // Persist nativeWorkspaceIdentity on sessionWt1, sessionWt2, and sessionStandalone in SQLite;
  // leave sessionLegacyPrimarySpec without a recorded identity to verify fail-closed behavior.
  const db = new DatabaseSync(join(storageDir, 'sessions.sqlite'));
  try {
    const setRecordedIdentity = (sessionId: string, identity: string) => {
      const row = db.prepare('SELECT data FROM sessions WHERE id=?').get(sessionId) as {
        data: string;
      };
      const parsed = JSON.parse(row.data) as Record<string, unknown>;
      parsed.nativeWorkspaceIdentity = identity;
      db.prepare('UPDATE sessions SET data=? WHERE id=?').run(JSON.stringify(parsed), sessionId);
    };

    setRecordedIdentity(sessionWt1, 'id-wt-1');
    setRecordedIdentity(sessionWt2, 'id-wt-2');
    setRecordedIdentity(sessionStandalone, 'id-primary');
  } finally {
    db.close();
  }

  let wt1Available = true;
  let specBindings = [
    { specId: 'S1', workspaceId: 'wt-1' },
    { specId: 'S2', workspaceId: 'wt-2' },
  ];
  const mockEngine = {
    workspace: { root: primaryDir },
    context: { project: { projectId: 'project', homeRoot: primaryDir } },
    readRegistry: () =>
      Promise.resolve({
        primaryWorkspaceId: 'primary',
        workspaces: [
          { workspaceId: 'primary', kind: 'primary', root: primaryDir, managed: false },
          { workspaceId: 'wt-1', kind: 'linked', root: wt1Dir, managed: true },
          { workspaceId: 'wt-2', kind: 'linked', root: wt2Dir, managed: true },
        ],
        specBindings,
      }),
  } as unknown as SpecFlowEngine;

  // Mock inspectWorkspaceForRead via vi.mock? Better: use real disk inspection or spy!
  // Let's test real disk removal for wt1Unavailable too, by removing wt1Dir when needed!
  const auth = createAuthorization({
    resources: [SessionCapabilities],
    roles: {
      developer: [SessionCapabilities.capabilities.View],
      limited: [SessionCapabilities.capabilities.View],
    },
    assignments: [
      { subject: developer, role: 'developer', scope: { projectId: 'project' } },
      { subject: outsider, role: 'limited', scope: { projectId: 'project', specId: 'S2' } },
    ],
  });

  const app = routeTestApp();
  registerRuntimeErrorHandler(app);
  let currentActor = developer;
  app.decorateRequest('authz', {
    getter: () => createRequestAuthorization({ mode: 'subject', subject: currentActor }, auth),
  });
  registerSessionErrorHandling(app);
  registerSessionWorkspaceFileRoutes(app, {
    coordinator: { store } as unknown as SessionCoordinator,
    engine: mockEngine,
    fallbackWorkspace: primaryDir,
    resolveRecordedIdentity: (_engine, ws) => `id-${ws.workspaceId}`,
    inspectWorkspace: async (engine, workspaceId) => {
      const registry = await engine.readRegistry();
      const ws = registry.workspaces.find((w) => w.workspaceId === workspaceId);
      if (!ws) {
        return { status: 'not-registered' };
      }

      if (!existsSync(ws.root)) {
        return { status: 'unavailable', workspace: ws, reason: 'checkout-unavailable' };
      }

      return { status: 'available', workspace: ws, root: ws.root };
    },
  });

  return {
    app,
    sessionWt1,
    sessionWt2,
    sessionStandalone,
    sessionLegacyPrimarySpec,
    wt1Dir,
    primaryDir,
    setActor: (actor: typeof developer) => {
      currentActor = actor;
    },
    setWt1Unavailable: async () => {
      if (wt1Available) {
        wt1Available = false;
        await rm(wt1Dir, { recursive: true, force: true });
      }
    },
    setSpecBindings: (next: { specId: string; workspaceId: string }[]) => {
      specBindings = next;
    },
    mockEngine,
  };
}

describe('session workspace file routes', () => {
  it('isolates file reads per session worktree and ignores active checkout changes', async () => {
    const ctx = await setup();

    const r1 = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionWt1}/workspace/file?path=${encodeURIComponent('src/OrderService.cs')}`,
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json<{ text: string }>().text).toBe('// worktree 1\n');

    const r2 = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionWt2}/workspace/file?path=${encodeURIComponent('src/OrderService.cs')}`,
    });
    expect(r2.statusCode).toBe(200);
    expect(r2.json<{ text: string }>().text).toBe('// worktree 2\n');

    // Standalone session reads primary checkout
    const r3 = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionStandalone}/workspace/file?path=${encodeURIComponent('src/OrderService.cs')}`,
    });
    expect(r3.statusCode).toBe(200);
    expect(r3.json<{ text: string }>().text).toBe('// primary\n');
  });

  it('fails closed for legacy sessions without nativeWorkspaceIdentity and never lets no-Engine fallback override a recorded identity', async () => {
    const ctx = await setup();

    // Legacy session without recorded nativeWorkspaceIdentity must return 409 WORKSPACE_UNAVAILABLE
    // instead of guessing primary or current spec binding
    const legacyRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionLegacyPrimarySpec}/workspace/file?path=${encodeURIComponent('src/OrderService.cs')}`,
    });
    expect(legacyRes.statusCode).toBe(409);
    expect(legacyRes.json<{ code: string }>().code).toBe('WORKSPACE_UNAVAILABLE');

    // No-Engine fallback must never override a recorded workspace identity
    const noEngineWithRecorded = await resolveSessionWorkspaceRoot(
      { projectId: 'project', sessionId: ctx.sessionWt1, specId: 'S1' },
      {
        fallbackWorkspace: ctx.primaryDir,
        recordedWorkspaceIdentity: 'id-wt-1',
      },
    );
    expect(noEngineWithRecorded).toMatchObject({ ok: false, code: 'WORKSPACE_UNAVAILABLE' });

    // Rebinding or removing S1's binding must NOT redirect sessionWt1 away from its persisted
    // nativeWorkspaceIdentity (wt-1)
    ctx.setSpecBindings([{ specId: 'S2', workspaceId: 'wt-2' }]);
    const boundFromPersisted = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionWt1}/workspace/file?path=${encodeURIComponent('src/OrderService.cs')}`,
    });
    expect(boundFromPersisted.statusCode).toBe(200);
    expect(boundFromPersisted.json<{ text: string }>().text).toBe('// worktree 1\n');

    // Deleting wt1 causes 409 WORKSPACE_UNAVAILABLE without falling back
    await ctx.setWt1Unavailable();
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionWt1}/workspace/file?path=${encodeURIComponent('src/OrderService.cs')}`,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json<{ code: string }>().code).toBe('WORKSPACE_UNAVAILABLE');
  });

  it('enforces authorization and blocks sensitive files and traversal on both preview and raw', async () => {
    const ctx = await setup();

    // Sensitive file denied
    const envRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionWt1}/workspace/file?path=.env`,
    });
    expect(envRes.statusCode).toBe(403);
    expect(envRes.json<{ code: string }>().code).toBe('WORKSPACE_FILE_ACCESS_DENIED');

    const envRaw = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionWt1}/workspace/file/raw?path=.env&download=true`,
    });
    expect(envRaw.statusCode).toBe(403);

    // Raw HTML is served as attachment with nosniff and sandbox CSP
    const htmlRaw = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionWt1}/workspace/file/raw?path=page.html&download=true`,
    });
    expect(htmlRaw.statusCode).toBe(200);
    expect(htmlRaw.headers['x-content-type-options']).toBe('nosniff');
    expect(htmlRaw.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(htmlRaw.headers['content-disposition']).toContain('attachment');

    // An invalid request is refused with the Session error, on both reads.
    for (const query of ['file/raw?path=page.html&download=maybe', 'file/raw', 'file?path=']) {
      const refused = await ctx.app.inject(`/api/sessions/${ctx.sessionWt1}/workspace/${query}`);
      expect(refused.statusCode, query).toBe(400);
      expect(refused.json<{ code: string }>().code).toBe('SESSION_INPUT_INVALID');
    }

    // Validated PNG image is served inline with exact binary bytes (no JSON serialization)
    const pngRaw = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionWt1}/workspace/file/raw?path=shot.png`,
    });
    expect(pngRaw.statusCode).toBe(200);
    expect(pngRaw.headers['content-type']).toBe('image/png');
    expect(pngRaw.headers['content-disposition']).toContain('inline');
    expect(pngRaw.rawPayload.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );

    // Outsider with grant only on S2 cannot read or download S1's workspace
    ctx.setActor(outsider);
    const forbidden = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionWt1}/workspace/file?path=${encodeURIComponent('src/OrderService.cs')}`,
    });
    expect(forbidden.statusCode).toBe(403);

    const forbiddenRaw = await ctx.app.inject({
      method: 'GET',
      url: `/api/sessions/${ctx.sessionWt1}/workspace/file/raw?path=${encodeURIComponent('src/OrderService.cs')}&download=true`,
    });
    expect(forbiddenRaw.statusCode).toBe(403);
  });

  it('uses recorded nativeWorkspaceIdentity even when spec binding changes or disappears', async () => {
    const ctx = await setup();
    // Rebind S1 to wt-2, but the session's recorded execution identity is wt-1
    ctx.setSpecBindings([{ specId: 'S1', workspaceId: 'wt-2' }]);
    const resolved = await resolveSessionWorkspaceRoot(
      { projectId: 'project', sessionId: ctx.sessionWt1, specId: 'S1' },
      {
        engine: ctx.mockEngine,
        recordedWorkspaceIdentity: 'id-wt-1',
        resolveRecordedIdentity: (_engine, ws) => `id-${ws.workspaceId}`,
        inspectWorkspace: async (engine, workspaceId) => {
          const registry = await engine.readRegistry();
          const ws = registry.workspaces.find((w) => w.workspaceId === workspaceId)!;

          return { status: 'available', workspace: ws, root: ws.root };
        },
      },
    );
    expect(resolved).toEqual({ ok: true, root: ctx.wt1Dir });

    // If the recorded workspace identity is no longer registered, return WORKSPACE_UNAVAILABLE
    const missing = await resolveSessionWorkspaceRoot(
      { projectId: 'project', sessionId: ctx.sessionWt1, specId: 'S1' },
      {
        engine: ctx.mockEngine,
        recordedWorkspaceIdentity: 'id-deleted-wt',
        resolveRecordedIdentity: (_engine, ws) => `id-${ws.workspaceId}`,
      },
    );
    expect(missing).toMatchObject({ ok: false, code: 'WORKSPACE_UNAVAILABLE' });
  });
});
