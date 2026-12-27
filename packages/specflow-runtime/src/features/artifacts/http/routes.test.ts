import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import compress from '@fastify/compress';
import { createAuthorization, type RoleAssignment } from '@nevo/authorization';
import {
  SessionCapabilities,
  artifactReference,
  sessionValidators,
  type SessionArtifactList,
  type SessionArtifactVersionRead,
} from '@nevo/specflow-contracts/sessions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routeTestApp } from '../../../../test/support/route-app';
import { registerRuntimeErrorHandler } from '../../../server/error-handler';
import { createRequestAuthorization } from '../../auth/authorization/request-authorization';
import type { FetchedPhoto, Photos } from '../../photos';
import { openSessionStore, type SessionStore } from '../../sessions/persistence/store';
import { createArtifacts, type Artifacts } from '../artifacts';
import { createArtifactsFeature } from '../feature';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const owner = { kind: 'user' as const, id: 'owner' };
/** May view the Sessions of Specification `S1` only. */
const guest = { kind: 'user' as const, id: 'guest' };

const fetchPhoto = vi.fn<Photos['fetch']>();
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
    photos: { search: () => Promise.reject(new Error('unused')), fetch: fetchPhoto },
  });
  caller = owner;
  assignments = [
    { subject: owner, role: 'viewer', scope: { projectId: 'project' } },
    { subject: guest, role: 'viewer', scope: { projectId: 'project', specId: 'S1' } },
  ];
  app = routeTestApp();
  registerRuntimeErrorHandler(app);
  await app.register(compress, { global: false });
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
    port,
    turn,
    remove: () => store.call({ op: 'delete', sessionId }),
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

  const credit = {
    source: 'Pixabay',
    page: 'https://pixabay.com/photos/1/',
    author: 'Ann',
    licence: 'Pixabay Content License',
  };
  const photo = (bytes: string, changes: Partial<FetchedPhoto> = {}): FetchedPhoto => ({
    id: 'pixabay:1',
    title: 'Lobby',
    width: 800,
    height: 600,
    credit,
    data: Buffer.from(bytes),
    mediaType: 'image/jpeg',
    ...changes,
  });
  const dataOf = (bytes: string) =>
    `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`;

  it('shows photographs with their author in pages of the Session, as they were then', async () => {
    const mine = await open('Mine', 'S1');
    fetchPhoto.mockResolvedValueOnce(photo('small'));
    const fetched = await mine.port.fetchImage!({ photo: 'pixabay:1', width: 800 });
    if (!('artifact' in fetched)) {
      throw new Error('No photograph.');
    }

    const { artifact } = fetched;
    expect(artifact).toMatchObject({
      title: 'Lobby (pixabay 1)',
      type: 'image',
      version: 1,
      credit,
    });
    const [listed] = (await get(mine.sessionId + '/artifacts')).json<SessionArtifactList>().items;
    expect(listed!.credit).toEqual(credit);

    const stranger = await open('Other', 'S2');
    const foreign = await stranger.publish({ type: 'image', title: 'Icon', content: SVG });
    const notes = await mine.publish({ type: 'markdown', title: 'Notes', content: '# Notes' });
    const unknown = randomUUID();
    const content = [artifact, foreign, notes, { artifactId: unknown }]
      .map(({ artifactId }) => `<img src="artifact:${artifactId}">`)
      .join('');
    const page = await mine.publish({ type: 'html', title: 'Page', content });
    expect(page.missingPictures).toEqual([
      `artifact:${foreign.artifactId}: there is no such artifact in this conversation`,
      `artifact:${notes.artifactId}: it is markdown, not an image`,
      `artifact:${unknown}: there is no such artifact in this conversation`,
    ]);
    const at = `${mine.sessionId}/artifacts/${page.artifactId}/versions/`;
    const framed = await get(at + '1/content', { 'sec-fetch-dest': 'iframe' });
    expect(framed.body).toContain(`<img src="${dataOf('small')}">`);
    expect(framed.body).toContain(`<img src="artifact:${foreign.artifactId}">`);
    expect((await get(at + '1/export')).body).toContain(dataOf('small'));

    // The same photograph in another size is its next version; the page keeps the one it had.
    fetchPhoto.mockResolvedValueOnce(photo('large'));
    expect(await mine.port.fetchImage!({ photo: 'pixabay:1' })).toMatchObject({
      artifact: { artifactId: artifact.artifactId, version: 2 },
    });
    expect((await get(at + '1/content')).body).toContain(dataOf('small'));
    // Published again, the same HTML shows the new one, so it is another version.
    expect(
      await mine.publish({ type: 'html', artifactId: page.artifactId, content }),
    ).toMatchObject({ version: 2 });
    expect((await get(at + '2/content')).body).toContain(dataOf('large'));
    expect(
      await mine.publish({ type: 'html', artifactId: page.artifactId, content }),
    ).toMatchObject({ version: 2 });

    const handedOver = await artifacts.version(mine.sessionId, page.artifactId, 1);
    expect(handedOver.pictures).toEqual([
      expect.objectContaining({
        reference: `artifact:${artifact.artifactId}`,
        version: 1,
        data: Buffer.from('small'),
        credit,
      }),
    ]);
  });

  it('keeps the photographs of a page as long as the page, whatever happens to theirs', async () => {
    const source = await open('Photographs', 'S1');
    fetchPhoto.mockResolvedValueOnce(photo('lobby'));
    const fetched = await source.port.fetchImage!({ photo: 'pixabay:1' });
    const { artifactId } = 'artifact' in fetched ? fetched.artifact : { artifactId: '' };
    const mine = await open('Mine', 'S1');
    const page = await mine.publish({
      type: 'html',
      title: 'Page',
      content: `<img src="artifact:${artifactId}">`,
    });
    await source.port.list();
    await store.call({
      op: 'fact',
      sessionId: source.sessionId,
      ...source.turn,
      driverSeq: 1,
      fact: { kind: 'outcome', outcome: 'completed' },
    });
    await source.remove();
    await artifacts.sweep();
    const at = `${mine.sessionId}/artifacts/${page.artifactId}/versions/1/content`;
    expect((await get(at)).body).toContain(dataOf('lobby'));
  });

  it('refuses a page with too many or too large pictures, with the numbers', async () => {
    const mine = await open('Mine', 'S1');
    fetchPhoto.mockResolvedValueOnce(photo('x'.repeat(5 * 1024 * 1024)));
    const fetched = await mine.port.fetchImage!({ photo: 'pixabay:1' });
    const { artifactId } = 'artifact' in fetched ? fetched.artifact : { artifactId: '' };
    const image = `<img src="artifact:${artifactId}">`;
    await expect(
      mine.publish({ type: 'html', title: 'Page', content: image.repeat(4) }),
    ).rejects.toThrow('20.0 MiB together, each as often as the page names it, and at most 16.0');
    const many = Array.from({ length: 41 }, () => `<img src="artifact:${randomUUID()}">`).join('');
    await expect(mine.publish({ type: 'html', title: 'Page', content: many })).rejects.toThrow(
      '41 pictures, and it may show at most 40',
    );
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
