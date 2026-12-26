import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuthorization, type RoleAssignment } from '@nevo/authorization';
import {
  SessionCapabilities,
  artifactReference,
  sessionValidators,
  type SessionArtifactList,
  type SessionArtifactVersionRead,
} from '@nevo/specflow-contracts/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { routeTestApp } from '../../../../test/support/route-app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { createRequestAuthorization } from '../../auth/authorization/request-authorization';
import { openSessionStore, type SessionStore } from '../../sessions/persistence/store';
import { createArtifacts, type Artifacts } from '../artifacts';
import { createArtifactsFeature } from '../feature';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const owner = { kind: 'user' as const, id: 'owner' };
/** May view the Sessions of Specification `S1` only. */
const guest = { kind: 'user' as const, id: 'guest' };

let directory = '';
let store: SessionStore;
let artifacts: Artifacts;
let caller: typeof owner;
let assignments: RoleAssignment[];
let app: ReturnType<typeof routeTestApp>;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'nevo-artifact-routes-'));
  store = await openSessionStore({ directory, projectId: 'project' });
  artifacts = createArtifacts({
    sessionStore: () => store,
    directory: join(directory, 'artifacts'),
    pictures: { take: () => Promise.reject(new Error('unused')) },
  });
  caller = owner;
  assignments = [
    { subject: owner, role: 'viewer', scope: { projectId: 'project' } },
    { subject: guest, role: 'viewer', scope: { projectId: 'project', specId: 'S1' } },
  ];
  app = routeTestApp();
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () =>
      createRequestAuthorization(
        { mode: 'subject', subject: caller },
        createAuthorization({
          resources: [SessionCapabilities],
          roles: { viewer: [SessionCapabilities.capabilities.View] },
          assignments,
        }),
      ),
  });
  await createArtifactsFeature({
    artifacts,
    identity: (sessionId) => store.call({ op: 'identity', sessionId }),
  }).register!(app);
});
afterEach(async () => {
  await app.close();
  await store.close();
  await rm(directory, { recursive: true, force: true });
});

/** A Session with a running Turn that publishes and answers. */
async function open(title: string, specId?: string) {
  const { sessionId } = await store.call<{ sessionId: string }>({
    op: 'create',
    actor: 'owner',
    input: { requestId: randomUUID(), providerId: 'mock', mode: 'read-only', title },
    ...(specId ? { association: { specId, taskIds: [], origin: 'user' as const } } : {}),
  });
  const turn = await store.call<{ turnId: string; invocationId: string }>({
    op: 'start',
    actor: 'owner',
    sessionId,
    input: { requestId: randomUUID(), message: 'Hello' },
  });
  const port = artifacts.forTurn({ sessionId, ...turn, ended: new AbortController().signal });

  return {
    sessionId,
    publish: (input: object) => port.publish(input),
    answer: (text: string) =>
      store.call({
        op: 'fact',
        sessionId,
        ...turn,
        driverSeq: 1,
        fact: { kind: 'text', key: 'answer', channel: 'answer', text },
      }),
  };
}

const get = (path: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: '/api/sessions/' + path, headers });

describe('artifact routes', () => {
  it('lists what a Session shows and names only Sessions the caller may view', async () => {
    const source = await open('Private', 'S2');
    const reader = await open('Shared', 'S1');
    const chart = await source.publish({ type: 'mermaid', title: 'Flow', content: 'flowchart LR' });
    await reader.answer(artifactReference(chart));
    expect((await get(reader.sessionId + '/artifacts')).json()).toEqual({ items: [] });

    const second = await open('Second', 'S2');
    await second.answer(artifactReference(chart));
    const list = async (sessionId: string) => {
      const response = await get(sessionId + '/artifacts');
      expect(sessionValidators.artifacts(response.json())).toBe(true);

      return response.json<SessionArtifactList>().items;
    };

    expect(await list(second.sessionId)).toEqual([
      {
        ...chart,
        sourceSession: { sessionId: source.sessionId, title: 'Private' },
        otherSessions: { count: 1, title: 'Private' },
      },
    ]);
    expect((await list(source.sessionId))[0]).toMatchObject({
      otherSessions: { count: 1, title: 'Second' },
    });
    expect((await list(source.sessionId))[0]).not.toHaveProperty('sourceSession');

    // With a grant on the second Session only: the others count, and are not named.
    caller = { ...guest, id: 'colleague' };
    assignments.push({
      subject: caller,
      role: 'viewer',
      scope: { projectId: 'project', sessionId: second.sessionId },
    });
    expect(await list(second.sessionId)).toEqual([{ ...chart, otherSessions: { count: 1 } }]);

    caller = guest;
    expect((await get(source.sessionId + '/artifacts')).statusCode).toBe(403);
    expect(await list(reader.sessionId)).toEqual([]);
  });

  it('reads a version, and answers the same for a missing and a foreign one', async () => {
    const mine = await open('Mine', 'S1');
    const other = await open('Other', 'S2');
    const first = await mine.publish({ type: 'mermaid', title: 'Flow', content: 'flowchart LR' });
    await mine.publish({ type: 'mermaid', artifactId: first.artifactId, content: 'flowchart TD' });
    const foreign = await other.publish({ type: 'markdown', title: 'Secret', content: '# No' });
    const at = (artifactId: string, version: number | string, rest = '') =>
      get(`${mine.sessionId}/artifacts/${artifactId}/versions/${String(version)}${rest}`);

    caller = guest;
    const read = await at(first.artifactId, 1);
    expect(sessionValidators.artifactVersion(read.json())).toBe(true);
    expect(read.json<SessionArtifactVersionRead>()).toMatchObject({
      artifact: { version: 1 },
      versions: [{ version: 2 }, { version: 1 }],
      text: 'flowchart LR',
    });

    const missing = await at(randomUUID(), 1);
    expect(missing.statusCode).toBe(404);
    for (const same of [
      await at(foreign.artifactId, 1),
      await at(first.artifactId, 3),
      await at(foreign.artifactId, 1, '/content'),
    ]) {
      expect([same.statusCode, same.json()]).toEqual([404, missing.json()]);
    }

    expect((await at(first.artifactId, 'latest')).statusCode).toBe(400);
  });

  it('serves content that no browser runs, and not again while it is the same', async () => {
    const session = await open('Mine', 'S1');
    const { artifactId } = await session.publish({ type: 'image', title: 'Icon', content: SVG });
    const version = `${session.sessionId}/artifacts/${artifactId}/versions/1`;
    expect((await get(version)).json()).not.toHaveProperty('text');

    const content = await get(version + '/content');
    expect(content.body).toBe(SVG);
    expect(content.headers).toMatchObject({
      'content-type': 'image/svg+xml',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'private, no-cache',
    });
    const etag = content.headers.etag!;
    expect((await get(version + '/content', { 'if-none-match': etag })).statusCode).toBe(304);
    caller = { ...guest, id: 'nobody' };
    const refused = await get(version + '/content', { 'if-none-match': etag });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual((await get(version)).json());
  });
});
