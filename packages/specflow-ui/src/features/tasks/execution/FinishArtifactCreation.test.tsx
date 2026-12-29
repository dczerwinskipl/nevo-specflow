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
  taskAuthoringApi?: Partial<ReturnType<typeof createSpecFlowAppServices>['taskAuthoringApi']>,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const defaults = createSpecFlowAppServices();
  const mergedDocsApi = { ...defaults.projectDocumentsApi, ...documentsApi };
  const mergedTaskApi = { ...defaults.taskAuthoringApi, ...taskAuthoringApi };
  const services = createSpecFlowAppServices({
    ...defaults,
    demoDocumentsApi: mergedDocsApi,
    projectDocumentsApi: mergedDocsApi,
    taskAuthoringApi: mergedTaskApi,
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
          attemptKey: 'review#1',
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
          attemptKey: 'review#1',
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
          attemptKey: 'options-review#1',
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
    expect(onFeedbackSaved).toHaveBeenCalledWith(
      'notes/options-review-feedback-2.md',
      'Long review content '.repeat(1000),
    );
    expect(result.current.savedFeedbackPaths).toEqual(['notes/options-review-feedback-2.md']);
  });

  it('reuses operationId and path when re-clicking saveFeedbackAsArtifact after an unconfirmed failure', async () => {
    const operationIds: string[] = [];
    const paths: string[] = [];
    let failFirst = true;
    const addDocuments = vi.fn((_specId: string, input: CreateDocumentsInput) => {
      operationIds.push(input.operationId);
      paths.push(input.documents[0]!.path);
      if (failFirst) {
        failFirst = false;

        return Promise.reject(new HttpClientError('Network lost', { kind: 'network' }));
      }

      return Promise.resolve({
        ...opResult(input.operationId, [
          { id: 'fb', path: input.documents[0]!.path, revision: '1' },
        ]),
        commit: { state: 'uncommitted' as const },
      });
    });
    const tree = documentTreeFixture({ folders: ['notes'], documents: [] });
    const onFeedbackSaved = vi.fn();

    const { result } = renderHook(
      () =>
        useFinishArtifactCreation({
          specId: 'spec-1',
          stepId: 'review',
          attemptKey: 'review#1',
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

    const content = 'A'.repeat(17_000);
    await act(async () => {
      await result.current.saveFeedbackAsArtifact(content);
    });
    expect(result.current.saveFeedbackCanRetry).toBe(true);

    // Clicking the main "Save as artifact" button again (not retrySaveFeedback) must still reuse
    // the exact same operationId and target path.
    await act(async () => {
      await result.current.saveFeedbackAsArtifact(content);
    });

    expect(operationIds).toHaveLength(2);
    expect(operationIds[0]).toBe(operationIds[1]);
    expect(paths[0]).toBe(paths[1]);
    expect(onFeedbackSaved).toHaveBeenCalledWith(paths[0], content);
    // Commit state was 'uncommitted', so committedPaths must remain empty.
    expect(result.current.committedPaths).toEqual([]);
  });

  it('ignores late responses from an earlier attemptKey', async () => {
    let resolvePending: (value: ReturnType<typeof opResult>) => void = () => undefined;
    const addDocuments = vi.fn(
      () =>
        new Promise<ReturnType<typeof opResult>>((resolve) => {
          resolvePending = resolve;
        }),
    );
    const tree = documentTreeFixture({ documents: [] });
    const onImported = vi.fn();

    const { result, rerender } = renderHook(
      ({ attemptKey }) =>
        useFinishArtifactCreation({
          specId: 'spec-1',
          stepId: 'review',
          attemptKey,
          onImported,
          onFeedbackSaved: vi.fn(),
        }),
      {
        initialProps: { attemptKey: 'review#1' },
        wrapper: createWrapper({
          documentTree: vi.fn(() => Promise.resolve(tree)),
          addDocuments,
        }),
      },
    );

    let importPromise!: Promise<void>;
    act(() => {
      importPromise = result.current.importFiles([new File(['# Late'], 'late.md')]);
    });
    await waitFor(() => expect(addDocuments).toHaveBeenCalledTimes(1));

    // Advance attemptKey before the in-flight request settles.
    rerender({ attemptKey: 'review#2' });
    resolvePending(opResult('op-1', [{ id: 'doc-1', path: 'late.md', revision: '1' }]));
    await act(async () => {
      await importPromise;
    });

    expect(onImported).not.toHaveBeenCalled();
    expect(result.current.importedPaths).toEqual([]);
  });

  it('sends type: note when importing or saving feedback for a Task', async () => {
    const addTaskDocuments = vi.fn(
      (_specId: string, _taskId: string, input: CreateDocumentsInput) =>
        Promise.resolve(
          opResult(
            input.operationId,
            input.documents.map((doc, index) => ({
              id: `task-doc-${index}`,
              path: doc.path,
              revision: '1',
            })),
          ),
        ),
    );
    const taskTree = {
      specId: 'spec-1',
      taskId: 'task-1',
      registryRevision: '1',
      documents: [],
      capabilities: {
        save: true,
        organize: true,
      },
    };
    const onImported = vi.fn();
    const onFeedbackSaved = vi.fn();

    const { result } = renderHook(
      () =>
        useFinishArtifactCreation({
          specId: 'spec-1',
          taskId: 'task-1',
          stepId: 'implement',
          attemptKey: 'implement#1',
          onImported,
          onFeedbackSaved,
        }),
      {
        wrapper: createWrapper(
          {},
          {
            documentTree: vi.fn(() => Promise.resolve(taskTree)),
            addDocuments: addTaskDocuments,
          },
        ),
      },
    );

    await act(async () => {
      await result.current.importFiles([new File(['# Verification'], 'verification.md')]);
    });

    expect(addTaskDocuments).toHaveBeenCalledWith(
      'spec-1',
      'task-1',
      expect.objectContaining({
        documents: [expect.objectContaining({ path: 'verification.md', type: 'note' })],
      }),
    );
    expect(onImported).toHaveBeenCalledWith(['verification.md']);
  });

  it('replays the retained operationId when re-selecting the same file after an unconfirmed import', async () => {
    const operationIds: string[] = [];
    let serverCreated = false;
    let failFirst = true;
    const addDocuments = vi.fn((_specId: string, input: CreateDocumentsInput) => {
      operationIds.push(input.operationId);
      serverCreated = true;
      if (failFirst) {
        failFirst = false;

        return Promise.reject(new HttpClientError('Response lost', { kind: 'network' }));
      }

      return Promise.resolve(
        opResult(input.operationId, [
          { id: 'doc-1', path: input.documents[0]!.path, revision: '1' },
        ]),
      );
    });
    const documentTree = vi.fn(() =>
      Promise.resolve(
        documentTreeFixture({
          documents: serverCreated ? [{ id: 'doc-1', path: 'notes.md', revision: '1' }] : [],
        }),
      ),
    );
    const onImported = vi.fn();

    const { result } = renderHook(
      () =>
        useFinishArtifactCreation({
          specId: 'spec-1',
          stepId: 'review',
          attemptKey: 'review#1',
          onImported,
          onFeedbackSaved: vi.fn(),
        }),
      { wrapper: createWrapper({ documentTree, addDocuments }) },
    );

    const file = new File(['# Notes'], 'notes.md');
    await act(async () => {
      await result.current.importFiles([file]);
    });
    expect(result.current.importCanRetry).toBe(true);
    expect(onImported).not.toHaveBeenCalled();

    // Even though the server already persisted notes.md, re-selecting it must replay the
    // retained operationId rather than treating it as a collision and hiding the retry state.
    await act(async () => {
      await result.current.importFiles([file]);
    });

    expect(operationIds).toEqual([operationIds[0], operationIds[0]]);
    expect(onImported).toHaveBeenCalledWith(['notes.md']);
    expect(result.current.importCanRetry).toBe(false);
  });

  it('keeps the retained operationId when feedback is edited after an unconfirmed save', async () => {
    const operationIds: string[] = [];
    const paths: string[] = [];
    let failFirst = true;
    const addDocuments = vi.fn((_specId: string, input: CreateDocumentsInput) => {
      operationIds.push(input.operationId);
      paths.push(input.documents[0]!.path);
      if (failFirst) {
        failFirst = false;

        return Promise.reject(new HttpClientError('Response lost', { kind: 'network' }));
      }

      return Promise.resolve(
        opResult(input.operationId, [
          { id: 'fb-1', path: input.documents[0]!.path, revision: '1' },
        ]),
      );
    });
    const onFeedbackSaved = vi.fn();

    const { result } = renderHook(
      () =>
        useFinishArtifactCreation({
          specId: 'spec-1',
          stepId: 'review',
          attemptKey: 'review#1',
          onImported: vi.fn(),
          onFeedbackSaved,
        }),
      {
        wrapper: createWrapper({
          documentTree: vi.fn(() => Promise.resolve(documentTreeFixture({ documents: [] }))),
          addDocuments,
        }),
      },
    );

    const initialContent = 'A'.repeat(17_000);
    await act(async () => {
      await result.current.saveFeedbackAsArtifact(initialContent);
    });
    expect(result.current.saveFeedbackCanRetry).toBe(true);

    // Editing feedback and triggering save again must still settle the retained operationId first.
    await act(async () => {
      await result.current.saveFeedbackAsArtifact('Shortened feedback');
    });

    expect(operationIds).toEqual([operationIds[0], operationIds[0]]);
    expect(paths).toEqual([paths[0], paths[0]]);
    expect(onFeedbackSaved).toHaveBeenCalledWith(paths[0], initialContent);
  });

  it('does not silently replay stale content when a re-selected file has modified content', async () => {
    const addDocuments = vi.fn((_specId: string, _input: CreateDocumentsInput) =>
      Promise.reject(new HttpClientError('Response lost', { kind: 'network' })),
    );
    const onImported = vi.fn();

    const { result } = renderHook(
      () =>
        useFinishArtifactCreation({
          specId: 'spec-1',
          stepId: 'review',
          attemptKey: 'review#1',
          onImported,
          onFeedbackSaved: vi.fn(),
        }),
      {
        wrapper: createWrapper({
          documentTree: vi.fn(() => Promise.resolve(documentTreeFixture({ documents: [] }))),
          addDocuments,
        }),
      },
    );

    await act(async () => {
      await result.current.importFiles([new File(['# Original'], 'notes.md')]);
    });
    expect(result.current.importCanRetry).toBe(true);
    expect(addDocuments).toHaveBeenCalledTimes(1);

    // Selecting a file with the same name but updated content must NOT silently replay the
    // stale first attempt and must keep the unresolved operation recoverable.
    await act(async () => {
      await result.current.importFiles([new File(['# Modified locally'], 'notes.md')]);
    });

    expect(addDocuments).toHaveBeenCalledTimes(1);
    expect(result.current.importCanRetry).toBe(true);
    expect(result.current.importError).toBeTruthy();
    expect(onImported).not.toHaveBeenCalled();
  });

  it('locks import synchronously during file.text() so retryImport cannot race with re-selection', async () => {
    const operationIds: string[] = [];
    let failFirst = true;
    const addDocuments = vi.fn((_specId: string, input: CreateDocumentsInput) => {
      operationIds.push(input.operationId);
      if (failFirst) {
        failFirst = false;

        return Promise.reject(new HttpClientError('Response lost', { kind: 'network' }));
      }

      return Promise.resolve(
        opResult(input.operationId, [
          { id: 'doc-1', path: input.documents[0]!.path, revision: '1' },
        ]),
      );
    });

    const { result } = renderHook(
      () =>
        useFinishArtifactCreation({
          specId: 'spec-1',
          stepId: 'review',
          attemptKey: 'review#1',
          onImported: vi.fn(),
          onFeedbackSaved: vi.fn(),
        }),
      {
        wrapper: createWrapper({
          documentTree: vi.fn(() => Promise.resolve(documentTreeFixture({ documents: [] }))),
          addDocuments,
        }),
      },
    );

    await act(async () => {
      await result.current.importFiles([new File(['# Notes'], 'notes.md')]);
    });
    expect(result.current.importCanRetry).toBe(true);

    let resolveText: (value: string) => void = () => undefined;
    const delayedFile = new File(['# Notes'], 'notes.md');
    Object.defineProperty(delayedFile, 'text', {
      value: () =>
        new Promise<string>((resolve) => {
          resolveText = resolve;
        }),
    });

    let reselectPromise!: Promise<void>;
    act(() => {
      reselectPromise = result.current.importFiles([delayedFile]);
    });
    expect(result.current.importing).toBe(true);

    // Calling retryImport while file.text() is still resolving must be ignored synchronously.
    await act(async () => {
      await result.current.retryImport();
    });
    expect(addDocuments).toHaveBeenCalledTimes(1);

    resolveText('# Notes');
    await act(async () => {
      await reselectPromise;
    });
    expect(addDocuments).toHaveBeenCalledTimes(2);
    expect(operationIds[1]).toBe(operationIds[0]);
  });
});
