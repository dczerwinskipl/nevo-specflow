import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createAuthorization } from '@nevo/authorization';
import { SessionCapabilities, type SessionListPage } from '@nevo/specflow-contracts/sessions';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { afterEach, describe, expect, it } from 'vitest';

import { routeTestApp } from '../../../../test/support/route-app';
import { createRequestAuthorization } from '../../auth/authorization/request-authorization';
import type { SessionCoordinator } from '../lifecycle/coordinator';
import { openSessionStore, type SessionStore } from '../persistence/store';
import { registerSessionErrorHandling } from './error-handling';
import { registerSessionListRoute, storeSessionListSource } from './list';

let store: SessionStore | undefined;
let directory = '';
afterEach(async () => {
  await store?.close();
  store = undefined;
  if (directory) {
    await rm(directory, { recursive: true, force: true });
  }
});

const developer = { kind: 'user' as const, id: 'developer' };
const limited = { kind: 'user' as const, id: 'limited' };

async function setup() {
  directory = await mkdtemp(join(tmpdir(), 'nevo-session-list-route-'));
  const opened = await openSessionStore({ directory, projectId: 'project' });
  store = opened;
  const create = async (taskIds: string[] = []) =>
    (
      await opened.call<{ sessionId: string }>({
        op: 'create',
        actor: 'user',
        input: { requestId: randomUUID(), providerId: 'mock', mode: 'read-only' },
        association: { specId: 'S1', taskIds, origin: 'user' },
      })
    ).sessionId;
  const a = await create(['T1']);
  const b = await create();
  const c = await create(['T1']);
  // Activity against creation order: a is the most recently active, c the least.
  const db = new DatabaseSync(join(directory, 'sessions.sqlite'));
  try {
    [a, b, c].forEach((sessionId, index) => {
      const at = `2020-01-01T10:0${String(3 - index)}:00.000Z`;
      db.prepare('UPDATE sessions SET activity_at=? WHERE id=?').run(at, sessionId);
      db.prepare('UPDATE session_associations SET activity_at=? WHERE session=?').run(
        at,
        sessionId,
      );
    });
  } finally {
    db.close();
  }

  const policy = createAuthorization({
    resources: [SessionCapabilities, SpecCapabilities],
    roles: {
      developer: [SessionCapabilities.capabilities.View, SpecCapabilities.capabilities.View],
      sessionViewer: [SessionCapabilities.capabilities.View],
      specViewer: [SpecCapabilities.capabilities.View],
    },
    assignments: [
      { subject: developer, role: 'developer', scope: { projectId: 'project' } },
      { subject: limited, role: 'specViewer', scope: { projectId: 'project', specId: 'S1' } },
      { subject: limited, role: 'sessionViewer', scope: { projectId: 'project', sessionId: b } },
    ],
  });
  let user = developer;
  const app = routeTestApp();
  registerSessionErrorHandling(app);
  app.decorateRequest('authz', {
    getter: () => createRequestAuthorization({ mode: 'subject', subject: user }, policy),
  });
  const coordinator = { store: opened, provider: () => undefined } as unknown as SessionCoordinator;
  registerSessionListRoute(
    app,
    () => storeSessionListSource(coordinator),
    () => 'project',
  );
  const page = async (query: string) => {
    const response = await app.inject(`/api/sessions?specId=S1&${query}`);

    return { status: response.statusCode, body: response.json<SessionListPage>() };
  };

  const ids = (body: SessionListPage) => body.items.map((item) => item.sessionId);

  return {
    a,
    b,
    c,
    page,
    ids,
    as: (subject: typeof developer) => {
      user = subject;
    },
  };
}

describe('GET /api/sessions?order=activity', () => {
  it('pages by activity without repeating a Session that becomes active between pages', async () => {
    const { a, b, c, page, ids } = await setup();
    const first = await page('order=activity&limit=2');
    expect(first.status).toBe(200);
    expect(ids(first.body)).toEqual([a, b]);
    expect(first.body.items[0]!.lastActivityAt).toBe('2020-01-01T10:03:00.000Z');
    expect(first.body.nextCursor).toEqual(expect.any(String));

    // b, already shown, becomes active: it moves above the first page and is not repeated.
    await store!.call({
      op: 'start',
      actor: 'user',
      sessionId: b,
      input: { requestId: randomUUID(), message: 'Continue' },
    });
    const second = await page(
      `order=activity&limit=2&cursor=${encodeURIComponent(first.body.nextCursor!)}`,
    );
    expect(ids(second.body)).toEqual([c]);
    expect(second.body.nextCursor).toBeUndefined();
    expect(ids((await page('order=activity&limit=2')).body)).toEqual([b, a]);

    // The default stays the creation order.
    expect(ids((await page('limit=10')).body)).toEqual([c, b, a]);
  });

  it('refuses a cursor of the other order and keeps the Task and archived filters', async () => {
    const { a, c, page, ids } = await setup();
    const created = await page('limit=1');
    const refused = await page(
      `order=activity&limit=1&cursor=${encodeURIComponent(created.body.nextCursor!)}`,
    );
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ code: 'SESSION_CURSOR_INVALID' });
    expect((await page('order=sooner')).status).toBe(400);

    expect(ids((await page('taskId=T1&order=activity')).body)).toEqual([a, c]);
    await store!.call({
      op: 'archive',
      actor: 'user',
      sessionId: a,
      input: { requestId: randomUUID() },
    });
    // Archive does not move activity: the archived Session keeps its place.
    expect(ids((await page('archived=only&order=activity')).body)).toEqual([a]);
    expect(ids((await page('archived=include&order=activity')).body)[0]).toBe(a);
  });

  it('authorizes every scanned row, as the creation order does', async () => {
    const { b, page, ids, as } = await setup();
    as(limited);
    const only = await page('order=activity');
    expect(ids(only.body)).toEqual([b]);
    // The scan budget covered every row: nothing is left to page.
    expect(only.body.nextCursor).toBeUndefined();
  });
});
