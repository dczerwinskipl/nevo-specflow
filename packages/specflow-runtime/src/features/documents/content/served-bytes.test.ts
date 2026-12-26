// The `framed` routes and the `raw` route of a Task document, with fake sources. The raw headers
// themselves: raw-headers.test.ts and test/documents/raw.http.test.ts.
import { Readable } from 'node:stream';

import { DocumentError, TEXT_CONTENT_MAX_BYTES, type OpenedDocument } from '@nevo/specflow-engine';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { noAuthConfig } from '../../../../test/auth/support/config';
import { createRuntimeApp } from '../../../server/app';
import { framedHtml } from '../../agent-html/document';
import type { TaskDocumentSource } from '../task/task-document-source';

const HTML = Buffer.from('<h1>Reschedule</h1><script>artifact.answer("Yes")</script>');
const files: Record<
  string,
  { path: string; kind: 'text' | 'binary'; bytes: Buffer; size?: number }
> = {
  mock: { path: 'mocks/reschedule.html', kind: 'text', bytes: HTML },
  notes: { path: 'notes.md', kind: 'text', bytes: Buffer.from('# Notes\n') },
  photos: {
    path: 'mocks/photos.html',
    kind: 'text',
    bytes: Buffer.from(
      '<img src="photos-photos/a%20b.jpg"><img src="../../secret.png"><img src="/etc/x.png"><img src="gone.png">',
    ),
  },
  broken: { path: 'broken.html', kind: 'binary', bytes: Buffer.from([60, 0]) },
  huge: { path: 'huge.html', kind: 'text', bytes: HTML, size: TEXT_CONTENT_MAX_BYTES + 1 },
};

let app: FastifyInstance;
let opened: Readable[] = [];
const asked: unknown[] = [];
const pictures = (...asks: unknown[]) => {
  asked.push(asks);

  return Promise.resolve(
    new Map([['mocks/photos-photos/a b.jpg', { mediaType: 'image/jpeg', data: Buffer.from('a') }]]),
  );
};

function open(specId: string, id: string): Promise<OpenedDocument> {
  const file = files[id];
  if (!file) {
    return Promise.reject(new DocumentError('DOCUMENT_NOT_FOUND', 'unknown'));
  }

  const stream = Readable.from([file.bytes]);
  opened.push(stream);

  return Promise.resolve({
    metadata: {
      specId,
      id,
      path: file.path,
      filename: file.path.split('/').at(-1)!,
      classification: 'registered',
      kind: file.kind,
      mediaType: 'text/plain; charset=utf-8',
      size: file.size ?? file.bytes.length,
      revision: 'rev-' + id,
    },
    stream,
  });
}

beforeAll(async () => {
  app = await createRuntimeApp(
    {
      ...noAuthConfig(),
      authorization: {
        assignments: [{ userId: 'demo-user', role: 'viewer', scope: { specId: 'spec-1' } }],
      },
    },
    {
      documents: {
        readSource: { read: () => Promise.reject(new Error('unused')), open, pictures },
        taskDocuments: {
          open: (specId: string, _taskId: string, id: string) => open(specId, id),
          pictures,
        } as unknown as TaskDocumentSource,
      },
    },
  );
});
afterAll(() => app.close());
beforeEach(() => {
  opened = [];
});

const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ url: '/api/specs/' + url, headers });

describe.each([
  ['Specification', '/documents/'],
  ['Task', '/tasks/build/documents/'],
])('an HTML document of a %s in a frame', (name, documents) => {
  const own = 'spec-1' + documents;

  it('is isolated exactly as an artifact is', async () => {
    const expected = framedHtml({ content: HTML, styles: undefined });
    const framed = await get(own + 'mock/framed', { 'sec-fetch-dest': 'iframe' });
    expect(framed.statusCode, framed.body).toBe(200);
    expect(framed.body).toBe(expected.body);
    expect(framed.headers['content-type']).toBe('text/html; charset=utf-8');
    for (const [name, value] of Object.entries(expected.headers)) {
      expect([name, framed.headers[name.toLowerCase()]]).toEqual([name, value]);
    }

    const again = await get(own + 'mock/framed', { 'if-none-match': expected.headers.ETag! });
    expect(again.statusCode).toBe(304);
  });

  it('shows the images beside it, and asks for none outside its folder', async () => {
    asked.length = 0;
    const framed = await get(own + 'photos/framed', { 'sec-fetch-dest': 'iframe' });
    expect(framed.body).toContain(
      '<img src="data:image/jpeg;base64,YQ=="><img src="../../secret.png"><img src="/etc/x.png"><img src="gone.png">',
    );
    expect(asked).toEqual([
      [
        'spec-1',
        ...(name === 'Task' ? ['build'] : []),
        ['mocks/photos-photos/a b.jpg', 'mocks/gone.png'],
      ],
    ]);
  });

  it('is not opened outside a frame', async () => {
    const refused = await get(own + 'mock/framed', { 'sec-fetch-dest': 'document' });
    expect([refused.statusCode, refused.body]).toEqual([403, 'Open this preview in SpecFlow.']);
    expect(refused.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(opened).toEqual([]);
  });

  it.each([
    ['notes', 404],
    ['broken', 404],
    ['missing', 404],
    ['huge', 413],
  ])('refuses %s with %i', async (id, status) => {
    expect((await get(`${own}${id}/framed`)).statusCode).toBe(status);
    expect(opened.every((stream) => stream.destroyed)).toBe(true);
  });

  it('needs spec.view of its Specification', async () => {
    for (const form of ['framed', 'raw']) {
      expect((await get(`spec-2${documents}mock/${form}`)).statusCode).toBe(403);
    }

    expect(opened).toEqual([]);
  });

  it('is plain text as raw content', async () => {
    const raw = await get(own + 'mock/raw?download=1');
    expect(raw.statusCode).toBe(200);
    expect(raw.rawPayload.equals(HTML)).toBe(true);
    expect(raw.headers).toMatchObject({
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': "attachment; filename*=UTF-8''reschedule.html",
      etag: '"rev-mock"',
    });
  });
});
