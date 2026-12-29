// @vitest-environment jsdom
import type { CreateDocumentsInput } from '@nevo/specflow-contracts/documents';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { HttpClientError } from '@nevo/http-client';
import { documentTreeFixture } from '../../../../test-support/documents/fixtures';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { useFinishArtifactCreation } from './useFinishArtifactCreation';

const opResult = (
  operationId: string,
  documents: { id: string; path: string; revision: string }[],
) => ({
  operationId,
  revision: '2',
  folders: [] as string[],
  removedDocumentIds: [] as string[],
  commit: { state: 'committed' as const },
  documents,
});

function createWrapper(
  documentsApi: Partial<ReturnType<typeof createSpecFlowAppServices>['projectDocumentsApi']>,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const defaults = createSpecFlowAppServices();
  const mergedDocsApi = { ...defaults.projectDocumentsApi, ...documentsApi };
  const services = createSpecFlowAppServices({
    ...defaults,
    demoDocumentsApi: mergedDocsApi,
    projectDocumentsApi: mergedDocsApi,
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
  });

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <StoryLocalization locale="en">
          <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
        </StoryLocalization>
      </QueryClientProvider>
    );
  };
}

describe('useFinishArtifactCreation', () => {
  it('imports valid files, reports skipped collisions, and attaches created paths', async () => {
    const addDocuments = vi.fn((_specId: string, input: CreateDocumentsInput) =>
      Promise.resolve(
        opResult(
          input.operationId,
          input.documents.map((doc, index) => ({
            id: `doc-${index}`,
            path: doc.path,
            revision: '1',
          })),
        ),
      ),
    );
    const tree = documentTreeFixture({
      documents: [{ id: 'existing', path: 'existing.md', revision: '1' }],
    });
    const onImported = vi.fn();

    const { result } = renderHook(
      () =>
        useFinishArtifactCreation({
          specId: 'spec-1',
          stepId: 'review',
          onImported,
          onFeedbackSaved: vi.fn(),
        }),
      {
        wrapper: createWrapper({
          documentTree: vi.fn(() => Promise.resolve(tree)),
          addDocuments,
        }),
      },
    );

    const existingFile = new File(['# Dup'], 'existing.md', { type: 'text/markdown' });
    const newFile = new File(['# Review'], 'review-notes.md', { type: 'text/markdown' });

    await act(async () => {
      await result.current.importFiles([existingFile, newFile]);
    });

    expect(addDocuments).toHaveBeenCalledTimes(1);
    expect(onImported).toHaveBeenCalledWith(['review-notes.md']);
    expect(result.current.importedPaths).toEqual(['review-notes.md']);
    expect(result.current.importSkipped).toContain('existing.md');
    expect(result.current.importError).toBeUndefined();
  });

  it('retains operationId on unknown import outcome and retries cleanly', async () => {
    const operationIds: string[] = [];
    let attempt = 0;
    const addDocuments = vi.fn((_specId: string, input: CreateDocumentsInput) => {
      attempt += 1;
      operationIds.push(input.operationId);
      if (attempt === 1) {
        return Promise.reject(new HttpClientError('Network lost', { kind: 'network' }));
      }

      return Promise.resolve(
        opResult(input.operationId, [{ id: 'doc-1', path: 'evidence.md', revision: '1' }]),
      );
    });
    const tree = documentTreeFixture({ documents: [] });
    const onImported = vi.fn();

    const { result } = renderHook(
      () =>
        useFinishArtifactCreation({
          specId: 'spec-1',
          stepId: 'review',
          onImported,
          onFeedbackSaved: vi.fn(),
        }),
      {
        wrapper: createWrapper({
          documentTree: vi.fn(() => Promise.resolve(tree)),
          addDocuments,
        }),
      },
    );

    await act(async () => {
      await result.current.importFiles([new File(['# Evidence'], 'evidence.md')]);
    });

    expect(result.current.importCanRetry).toBe(true);
    expect(result.current.importError).toContain('Could not confirm');
    expect(onImported).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.retryImport();
    });

    expect(operationIds).toHaveLength(2);
    expect(operationIds[0]).toBe(operationIds[1]);
    expect(result.current.importCanRetry).toBe(false);
    expect(result.current.importError).toBeUndefined();
    expect(onImported).toHaveBeenCalledWith(['evidence.md']);
  });

  it('saves oversized feedback to a collision-free artifact path and preserves text on failure', async () => {
    const operationIds: string[] = [];
    let failFirst = true;
    const addDocuments = vi.fn((_specId: string, input: CreateDocumentsInput) => {
      operationIds.push(input.operationId);
      if (failFirst) {
        failFirst = false;

        return Promise.reject(
          new HttpClientError('Recovery required', {
            kind: 'http',
            status: 503,
            data: { error: 'DOCUMENT_WRITE_FAILED', code: 'DOCUMENT_WRITE_FAILED' },
          }),
        );
      }

      return Promise.resolve(
        opResult(input.operationId, [{ id: 'fb', path: input.documents[0]!.path, revision: '1' }]),
      );
    });
    const tree = documentTreeFixture({
      folders: ['notes'],
      documents: [{ id: 'existing-fb', path: 'notes/options-review-feedback.md', revision: '1' }],
    });
    const onFeedbackSaved = vi.fn();

    const { result } = renderHook(
      () =>
        useFinishArtifactCreation({
          specId: 'spec-1',
          stepId: 'options-review',
          onImported: vi.fn(),
          onFeedbackSaved,
        }),
      {
        wrapper: createWrapper({
          documentTree: vi.fn(() => Promise.resolve(tree)),
          addDocuments,
        }),
      },
    );

    await act(async () => {
      await result.current.saveFeedbackAsArtifact('Long review content '.repeat(1000));
    });

    expect(result.current.saveFeedbackCanRetry).toBe(true);
    expect(onFeedbackSaved).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.retrySaveFeedback();
    });

    await waitFor(() => expect(onFeedbackSaved).toHaveBeenCalledTimes(1));
    expect(operationIds[0]).toBe(operationIds[1]);
    expect(onFeedbackSaved).toHaveBeenCalledWith('notes/options-review-feedback-2.md');
    expect(result.current.savedFeedbackPaths).toEqual(['notes/options-review-feedback-2.md']);
  });
});
