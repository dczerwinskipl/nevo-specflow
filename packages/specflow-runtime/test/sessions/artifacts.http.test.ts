import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import {
  artifactReference,
  sessionValidators,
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

// A Turn settles asynchronously, on a loaded machine later than after the default second.
const settled = { timeout: 10_000, interval: 50 };

const STYLES = ':root{--accent:teal}';
/** The composed Runtime with one Session whose Turn published `input` and showed it. */
async function publish(input: object) {
  directory = await mkdtemp(join(tmpdir(), 'nevo-session-artifacts-http-'));
  const workspace = join(directory, 'checkout');
  await mkdir(workspace);
  await writeFile(join(workspace, 'tokens.css'), STYLES);
  const published: ArtifactVersion[] = [];
  const driver = createMockDriver(async (invocation, emit) => {
    const artifact = await invocation.artifacts!.publish(input);
    published.push(artifact);
    await emit({
      kind: 'text',
      key: 'answer',
      channel: 'answer',
      text: artifactReference(artifact),
    });
  });
  const config = passwordConfig();
  const runtime = await createRuntimeApp(
    {
      ...config,
      authentication: { ...config.authentication, mode: 'none', localUserId: 'demo-user' },
      authorization: {
        assignments: [{ userId: 'demo-user', role: 'developer', scope: { projectId: 'project' } }],
      },
      sessions: { enabled: true, providers: { mock: { enabled: true } } },
    },
    { sessions: { storage: { directory, projectId: 'project', workspace }, driver } },
  );
  app = runtime;
  const sessions = '/api/sessions';
  const post = (url: string, payload: object) => runtime.inject({ method: 'POST', url, payload });
  const created = await post(sessions, {
    requestId: randomUUID(),
    providerId: 'mock',
    mode: 'read-only',
  });
  expect(created.statusCode).toBe(201);
  const session = `${sessions}/${created.json<{ sessionId: string }>().sessionId}`;
  const turn = await post(`${session}/turns`, { requestId: randomUUID(), message: 'Hello' });
  expect(turn.statusCode).toBe(202);
  await vi.waitFor(async () => {
    const { entries } = (await runtime.inject(session)).json<SessionSnapshot>();
    expect(entries.at(-1)?.kind).toBe('outcome');
  }, settled);
  const artifact = published[0]!;

  return {
    session,
    artifact,
    version: `${session}/artifacts/${artifact.artifactId}/versions/1`,
    get: (url: string, headers: Record<string, string> = {}) =>
      runtime.inject({ method: 'GET', url, headers }),
    remove: () => runtime.inject({ method: 'DELETE', url: session }),
  };
}

it('shows what a Turn of the composed Runtime published until its Session is deleted', async () => {
  const { session, artifact, version, get, remove } = await publish({
    type: 'mermaid',
    title: 'Flow',
    content: 'flowchart LR',
  });

  const list = await get(`${session}/artifacts`);
  expect(list.json<SessionArtifactList>()).toEqual({
    items: [{ ...artifact, otherSessions: { count: 0 } }],
  });
  expect((await get(version)).json()).toMatchObject({ artifact, text: 'flowchart LR' });
  expect((await get(`${version}/content`)).body).toBe('flowchart LR');
  expect((await get(`${version}/export`)).statusCode).toBe(404);
  for (const invalid of ['0', '01', '1.0', 'latest', '1000001']) {
    expect((await get(version.replace(/1$/, invalid))).statusCode).toBe(400);
  }

  await vi.waitFor(async () => {
    expect((await remove()).statusCode).toBe(204);
  }, settled);
  expect((await get(version)).statusCode).toBe(404);
  await vi.waitFor(async () => {
    expect(await readdir(join(directory, 'artifacts'))).toEqual([]);
  }, settled);
});

const POLICY =
  "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'; ";
const ISOLATION = {
  'content-type': 'text/html; charset=utf-8',
  'connection-allowlist': '()',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'cache-control': 'private, no-cache',
};

it('answers HTML only for a frame, isolated by its headers, and as a file to download', async () => {
  const content = '<p title="a&b">Zażółć</p>';
  const { version, get } = await publish({
    type: 'html',
    // The accent of the last letter is a character of its own.
    title: 'Form "a"/<b> z\u0307',
    content,
    styles: 'tokens.css',
  });
  const read = (await get(version)).json<object>();
  expect(sessionValidators.artifactVersion(read)).toBe(true);
  expect(read).not.toHaveProperty('text');

  const framed = await get(`${version}/content`, { 'sec-fetch-dest': 'iframe' });
  expect(framed.statusCode).toBe(200);
  expect(framed.headers).toMatchObject({
    ...ISOLATION,
    'content-security-policy': `${POLICY}frame-ancestors 'self'`,
    vary: 'Accept-Encoding, Sec-Fetch-Dest',
  });
  // The script of the Runtime comes first, so nothing of the content runs before it.
  expect(framed.body).toMatch(
    /^<!doctype html><meta charset="utf-8"><meta [^>]*><script>\(\(\) =>/,
  );
  expect(framed.body.endsWith(`<style>${STYLES}</style>${content}`)).toBe(true);
  expect(framed.body.match(/<\/script>/g)).toHaveLength(1);

  const compressed = await get(`${version}/content`, { 'accept-encoding': 'br' });
  expect(brotliDecompressSync(compressed.rawPayload).toString()).toBe(framed.body);
  expect(compressed.headers).toMatchObject({ vary: framed.headers.vary });
  const known = { 'if-none-match': framed.headers.etag! };
  expect((await get(`${version}/content`, known)).statusCode).toBe(304);

  // Opened as a page, also when the browser has it already.
  for (const destination of ['document', 'empty']) {
    const opened = await get(`${version}/content`, { ...known, 'sec-fetch-dest': destination });
    expect([opened.statusCode, opened.body]).toEqual([403, 'Open this preview in SpecFlow.']);
    expect(opened.headers['content-type']).toBe('text/plain; charset=utf-8');
  }

  const file = await get(`${version}/export`, { 'sec-fetch-dest': 'document' });
  expect(file.headers).toMatchObject({
    ...ISOLATION,
    'content-security-policy': `${POLICY}frame-src 'none'; frame-ancestors 'none'`,
    'content-disposition': `attachment; filename*=UTF-8''Form%20-a-b-%20z%CC%87.html`,
  });
  // The page has the policy itself, and holds the same document in a sandboxed frame.
  expect(file.body).toContain(
    `<meta http-equiv="Content-Security-Policy" content="${POLICY.replace(/^sandbox [^;]*; /, '')}frame-src 'none'">`,
  );
  expect(file.body).toContain('<title>Form &quot;a&quot;/&lt;b> z\u0307</title>');
  const [, frame] =
    /<iframe title="[^"]*" sandbox="allow-scripts allow-forms" srcdoc="([^"]*)">/.exec(file.body)!;
  expect(frame!.replaceAll('&quot;', '"').replaceAll('&amp;', '&')).toBe(framed.body);
});
