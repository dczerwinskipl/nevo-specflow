// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTreeOperations } from '../workspace/useDocumentTreeOperations';
import type { DocumentOperation } from '../explorer/operationTypes';
import { useDocumentAuthoring } from './useDocumentAuthoring';
import { ApiError } from '../../../api';

afterEach(cleanup);
const request: DocumentOperation = {
  action: 'authoring',
  kind: 'document',
  documentId: 'original',
  state: 'ready',
  expectedRevision: 'content',
  expectedAuthoringRevision: 'metadata',
};

function fixture(operate = vi.fn().mockResolvedValue({}), openDocument = vi.fn()) {
  const operations = {
    operate,
    setBusy: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    busy: false,
  } as unknown as DocumentTreeOperations;

  return { operations, ...renderHook(() => useDocumentAuthoring(operations, openDocument)) };
}

describe('workspace-owned authoring mutation', () => {
  it('uses the captured document/revisions and releases the operation lock after confirmation', async () => {
    const f = fixture();
    await act(() => f.result.current.run(request));
    expect(f.operations.operate).toHaveBeenCalledWith(request);
    expect(f.operations.setBusy).toHaveBeenLastCalledWith(false);
    expect(f.result.current.request).toBeUndefined();
  });

  it('keeps an uncertain request and reconciles that exact body instead of another selected document', async () => {
    const operate = vi
      .fn()
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValueOnce({});
    const openDocument = vi.fn();
    const f = fixture(operate, openDocument);
    await act(() => f.result.current.run(request));
    expect(f.result.current.request).toEqual(request);
    expect(f.result.current.documentId).toBe('original');
    expect(f.operations.setBusy).toHaveBeenLastCalledWith(true);
    act(() => f.result.current.openPending());
    expect(openDocument).toHaveBeenCalledWith('original');
    await act(() => f.result.current.resume());
    expect(operate).toHaveBeenNthCalledWith(1, request);
    expect(operate).toHaveBeenNthCalledWith(2, request);
    expect(f.operations.setBusy).toHaveBeenLastCalledWith(false);
  });

  it('does not replay a definite revision conflict and refreshes facts before a new explicit choice', async () => {
    const refusal = new ApiError({
      kind: 'conflict',
      operation: 'documents.operate',
      outcome: 'not-applied',
      retryable: false,
      code: 'DOCUMENT_REVISION_CONFLICT',
    });
    const f = fixture(vi.fn().mockRejectedValue(refusal));
    await act(() => f.result.current.run(request));
    expect(f.result.current.request).toBeUndefined();
    expect(f.result.current.error).toBe(refusal);
    expect(f.operations.refresh).toHaveBeenCalledOnce();
    await act(() => f.result.current.resume());
    expect(f.operations.operate).toHaveBeenCalledOnce();
  });
});
