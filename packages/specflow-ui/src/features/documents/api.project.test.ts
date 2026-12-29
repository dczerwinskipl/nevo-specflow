import { HttpClientError, type HttpRequestClient } from '@nevo/http-client';
import { describe, expect, it, vi } from 'vitest';
import { createApiTransport, isApiError } from '../../api';
import { documentFrameUrl, documentImageUrl, documentRawUrl } from './api';
import { taskDocumentScope } from './read-model/documentScope';
import { createProjectDocumentsApi } from './api.project';

const operationId = '0b8f1c1e-0a11-4c6e-9a01-000000000001';

function build(get = vi.fn().mockResolvedValue({ documents: [] })) {
  const post = vi.fn().mockResolvedValue({ operationId, revision: 'r2' });
  const put = vi.fn().mockResolvedValue({ operationId, revision: 'r2', committed: true });
  const http = {
    request: vi.fn(),
    get,
    delete: vi.fn(),
    post,
    put,
    patch: vi.fn(),
    sse: vi.fn(),
  } as unknown as HttpRequestClient;
  const api = createProjectDocumentsApi(
    createApiTransport(http, { operation: 'documents.read', isOnline: () => true }),
    http,
  );

  return { api, get, post, put };
}

const httpError = (status: number, data?: unknown) =>
  new HttpClientError('failed', { kind: 'http', status, data });

describe('project documents adapter', () => {
  it('reads the archetype catalogue from the real route', async () => {
    const { api, get } = build(
      vi.fn().mockResolvedValue({ revision: 'r', documentTypes: [], archetypes: [] }),
    );
    const signal = new AbortController().signal;
    await api.catalogue(signal);
    expect(get).toHaveBeenCalledWith('/api/specs/archetypes', { signal });
  });

  it('reads the real document tree route and rejects an answer of the wrong shape', async () => {
    const { api, get } = build();
    const signal = new AbortController().signal;
    await api.documentTree('spec a', signal);
    expect(get).toHaveBeenCalledWith('/api/specs/spec%20a/document-tree', { signal });
    const broken = build(vi.fn().mockResolvedValue('<html>'));
    const error: unknown = await broken.api.documentTree('s').catch((failure: unknown) => failure);
    expect(isApiError(error) && error.kind).toBe('protocol');
  });

  it('sends each write to its D4 route with the contract body and its operation id', async () => {
    const { api, post, put } = build();
    await api.save('spec a', 'doc/1', { operationId, content: 'x', expectedRevision: '1' });
    expect(put).toHaveBeenCalledWith('/api/specs/spec%20a/documents/doc%2F1', {
      operationId,
      content: 'x',
      expectedRevision: '1',
    });
    await api.addDocuments('s', {
      operationId,
      documents: [{ path: 'a.md', type: 'note', content: '' }],
      folders: ['notes'],
    });
    expect(post).toHaveBeenLastCalledWith('/api/specs/s/documents', {
      operationId,
      documents: [{ path: 'a.md', type: 'note', content: '' }],
      folders: ['notes'],
    });
    await api.addFolder('s', { operationId, path: 'notes' });
    expect(post).toHaveBeenLastCalledWith('/api/specs/s/folders', { operationId, path: 'notes' });
    const operation = {
      operationId,
      action: 'classify' as const,
      kind: 'document' as const,
      documentId: 'u-1',
      type: 'research',
      expectedRevision: '1',
    };
    await api.operateDocument('s', operation);
    expect(post).toHaveBeenLastCalledWith('/api/specs/s/document-operations', operation);
  });

  it('passes every answered refusal through unchanged, as the demo adapter does', async () => {
    for (const failure of [
      httpError(404, { error: 'DOCUMENT_NOT_FOUND', code: 'DOCUMENT_NOT_FOUND' }),
      // Any other code is an answer of the route too, never a missing route.
      httpError(404, { error: 'specification_not_found' }),
      httpError(409, { error: 'DOCUMENT_REVISION_CONFLICT', code: 'DOCUMENT_REVISION_CONFLICT' }),
      new HttpClientError('offline', { kind: 'network' }),
      // The write routes exist: a 404 is a real 404, never turned into anything else.
      httpError(404, { message: 'Route POST:/api/specs/s/folders not found', error: 'Not Found' }),
    ]) {
      const { api, post } = build();
      post.mockRejectedValueOnce(failure);
      await expect(api.addFolder('s', { operationId, path: 'n' })).rejects.toBe(failure);
    }
  });

  it('builds the raw URL of a document, inline or as a download', () => {
    expect(documentRawUrl('s', 'u-1')).toBe('/api/specs/s/documents/u-1/raw');
    expect(documentRawUrl('s', 'u-1', true)).toBe('/api/specs/s/documents/u-1/raw?download=1');
    // Another content is another address: a page would show the picture it already has.
    expect(documentImageUrl('s', { id: 'u-1', revision: 'r 2' })).toBe(
      '/api/specs/s/documents/u-1/raw?v=r%202',
    );
    const task = taskDocumentScope('s', 't-04');
    expect(documentRawUrl(task, 'u-1')).toBe('/api/specs/s/tasks/t-04/documents/u-1/raw');
    expect(documentFrameUrl(task, 'u-1')).toBe('/api/specs/s/tasks/t-04/documents/u-1/framed');
  });
});
