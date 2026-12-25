import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import {
  artifactReference,
  type ArtifactVersion,
  type SessionArtifactList,
  type SessionSnapshot,
} from '@nevo/specflow-contracts/sessions';
import { createMockDriver } from '../../src/features/sessions/providers/mock';
import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

let app: FastifyInstance | undefined;
let directory = '';
afterEach(async () => {
  await app?.close();
  await rm(directory, { recursive: true, force: true });
});

it('shows what a Turn of the composed Runtime published until its Session is deleted', async () => {
  directory = await mkdtemp(join(tmpdir(), 'nevo-session-artifacts-http-'));
  const published: ArtifactVersion[] = [];
  const driver = createMockDriver(async (invocation, emit) => {
    const artifact = await invocation.artifacts!.publish({
      type: 'mermaid',
      title: 'Flow',
      content: 'flowchart LR',
    });
    published.push(artifact);
    await emit({
      kind: 'text',
      key: 'answer',
      channel: 'answer',
      text: artifactReference(artifact),
    });
  });
  const config = passwordConfig();
  app = await createRuntimeApp(
    {
      ...config,
      authentication: { ...config.authentication, mode: 'none', localUserId: 'demo-user' },
      authorization: {
        assignments: [{ userId: 'demo-user', role: 'developer', scope: { projectId: 'project' } }],
      },
      sessions: { enabled: true, providers: { mock: { enabled: true } } },
    },
    { sessions: { storage: { directory, projectId: 'project' }, driver } },
  );
  const sessions = '/api/sessions';
  const post = (url: string, payload: object) => app!.inject({ method: 'POST', url, payload });
  const created = await post(sessions, {
    requestId: randomUUID(),
    providerId: 'mock',
    mode: 'read-only',
  });
  expect(created.statusCode).toBe(201);
  const session = `${sessions}/${created.json<{ sessionId: string }>().sessionId}`;
  const turn = await post(`${session}/turns`, { requestId: randomUUID(), message: 'Hello' });
  expect(turn.statusCode).toBe(202);
  // The Turn settles asynchronously, on a loaded machine later than after the default second.
  const settled = { timeout: 10_000, interval: 50 };
  await vi.waitFor(async () => {
    const { entries } = (await app!.inject(session)).json<SessionSnapshot>();
    expect(entries.at(-1)?.kind).toBe('outcome');
  }, settled);
  const artifact = published[0]!;

  const list = await app.inject(`${session}/artifacts`);
  expect(list.json<SessionArtifactList>()).toEqual({
    items: [{ ...artifact, otherSessions: { count: 0 } }],
  });
  const version = `${session}/artifacts/${artifact.artifactId}/versions/1`;
  expect((await app.inject(version)).json()).toMatchObject({ artifact, text: 'flowchart LR' });
  expect((await app.inject(`${version}/content`)).body).toBe('flowchart LR');
  for (const invalid of ['0', '01', '1.0', 'latest', '1000001']) {
    expect((await app.inject(version.replace(/1$/, invalid))).statusCode).toBe(400);
  }

  await vi.waitFor(async () => {
    expect((await app!.inject({ method: 'DELETE', url: session })).statusCode).toBe(204);
  }, settled);
  expect((await app.inject(version)).statusCode).toBe(404);
  await vi.waitFor(async () => {
    expect(await readdir(join(directory, 'artifacts'))).toEqual([]);
  }, settled);
});
