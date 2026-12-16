// @vitest-environment jsdom
import type { ArchetypeCatalogue } from '@nevo/specflow-contracts/documents';
import { ApiError } from '../../../api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  documentContentFixture,
  documentTreeFixture,
} from '../../../../test-support/documents/fixtures';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { runtimeKeys } from '../../../app/useRuntimeMode';
import { createSpecFlowAppServices } from '../../../services';
import { taskAuthoringKeys } from '../../tasks/read-model';
import { documentCatalogueKeys, documentTreeKeys } from '../read-model/queries';
import type { DocumentTreeOperations } from '../workspace/useDocumentTreeOperations';
import { DocumentTypeControl } from './DocumentTypeControl';
import { DocumentTypeRecovery } from './DocumentTypeRecovery';
import { DocumentTypeContext, useDocumentRetype } from './useDocumentRetype';

afterEach(cleanup);

const CATALOGUE: ArchetypeCatalogue = {
  revision: 'cat-v1',
  documentTypes: [
    {
      id: 'overview',
      title: 'Overview',
      description: 'Overview',
      useWhen: 'Main spec doc',
      instructions: '',
      icon: 'file-text',
    },
    {
      id: 'behaviour',
      title: 'Behaviour',
      description: 'Behaviour',
      useWhen: 'Interaction rules',
      instructions: '',
      icon: 'list-ordered',
    },
    {
      id: 'architecture',
      title: 'Architecture',
      description: 'Architecture',
      useWhen: 'Technical design',
      instructions: '',
      icon: 'layers',
    },
  ],
  archetypes: [
    {
      id: 'feature',
      version: 1,
      title: 'Feature',
      description: 'Feature spec',
      useWhen: 'Feature work',
      requirements: [
        { documentType: 'overview', minCount: 1 },
        { documentType: 'behaviour', minCount: 1 },
      ],
      documents: [
        {
          id: 'overview',
          title: 'Overview',
          type: 'overview',
          include: 'always',
          filename: 'overview.md',
          content: '',
        },
        {
          id: 'behaviour',
          title: 'Behaviour',
          type: 'behaviour',
          include: 'always',
          filename: 'behaviour.md',
          content: '',
        },
        {
          id: 'architecture',
          title: 'Architecture',
          type: 'architecture',
          include: 'optional',
          filename: 'architecture.md',
          content: '',
        },
      ],
    },
  ],
};

function Wrapper({
  children,
  operations,
  protectedDoc = false,
  currentType = 'behaviour',
  reqCount = 1,
  reqMin = 1,
  taskDocId = 'notes',
  taskRequired = false,
}: {
  children: ReactNode;
  operations: DocumentTreeOperations;
  protectedDoc?: boolean;
  currentType?: string;
  reqCount?: number;
  reqMin?: number;
  taskDocId?: string;
  taskRequired?: boolean;
}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(runtimeKeys.info, { dataMode: 'demo' });
  client.setQueryData(documentCatalogueKeys.all, CATALOGUE);

  const tree = documentTreeFixture({
    registryRevision: 'a'.repeat(64),
    archetype: { id: 'feature', version: 1, title: 'Feature', defined: 'defined' },
    documents: [
      {
        id: protectedDoc ? 'overview' : 'doc-1',
        path: protectedDoc ? 'overview.md' : 'behaviour.md',
        type: protectedDoc ? 'overview' : currentType,
        protected: protectedDoc,
        actions: {
          rename: { available: !protectedDoc },
          move: { available: !protectedDoc },
          delete: { available: !protectedDoc },
          classify: { available: false },
          retype: protectedDoc ? { available: false, reason: 'protected' } : { available: true },
        },
      },
    ],
    completeness: {
      complete: currentType === 'behaviour' && reqCount >= reqMin,
      requirements: [
        {
          documentType: 'behaviour',
          minCount: reqMin,
          count: currentType === 'behaviour' ? reqCount : 0,
          satisfied: currentType === 'behaviour' && reqCount >= reqMin,
        },
      ],
    },
  });
  client.setQueryData(documentTreeKeys.tree('sso'), tree);

  const taskTree = {
    taskId: 'task-1',
    registryRevision: 't'.repeat(64),
    capabilities: { save: true, organize: true },
    documents: [
      {
        id: taskDocId,
        path: taskRequired ? 'task.md' : 'notes.md',
        type: taskRequired ? 'task' : currentType,
        classification: 'registered' as const,
        required: taskRequired,
        actions: {
          acceptInitial: { available: true },
          retype: taskRequired
            ? { available: false as const, reason: 'protected' as const }
            : { available: true as const },
        },
      },
    ],
  };
  client.setQueryData(taskAuthoringKeys.documents('sso', 'task-1'), taskTree);

  const base = createSpecFlowAppServices();
  const services = {
    ...base,
    demoDocumentsApi: {
      ...base.demoDocumentsApi,
      catalogue: () => Promise.resolve(CATALOGUE),
      documentTree: () => Promise.resolve(tree),
    },
    taskAuthoringApi: {
      ...base.taskAuthoringApi,
      documentTree: () => Promise.resolve(taskTree),
    },
  };

  function Inner() {
    const controller = useDocumentRetype(operations);

    return (
      <DocumentTypeContext.Provider value={controller}>{children}</DocumentTypeContext.Provider>
    );
  }

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <Inner />
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

describe('DocumentTypeControl', () => {
  it('submits a registry-concurrency retype operation when a replacement type is selected', async () => {
    const operate = vi.fn().mockResolvedValue({
      operationId: '00000000-0000-4000-8000-000000000001',
      revision: 'tree-2',
      documents: [],
      removedDocumentIds: [],
      folders: [],
      commit: { state: 'not-applicable' },
    });
    const operations: DocumentTreeOperations = {
      busy: false,
      setBusy: vi.fn(),
      add: vi.fn(),
      refresh: vi.fn(),
      operate,
    };

    render(
      <Wrapper operations={operations}>
        <DocumentTypeControl
          session={{
            specId: 'sso',
            saving: false,
            document: documentContentFixture({
              id: 'doc-1',
              path: 'behaviour.md',
              type: 'behaviour',
              registryRevision: 'a'.repeat(64),
            }),
          }}
        />
      </Wrapper>,
    );

    const trigger = await screen.findByRole('button', { name: /Behaviour/i });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);

    expect(await screen.findByText(/unsatisfied/i)).toBeTruthy();

    const archItem = await screen.findByRole('menuitemradio', { name: /Architecture/i });
    fireEvent.click(archItem);

    await waitFor(() => {
      expect(operate).toHaveBeenCalledWith({
        action: 'retype',
        kind: 'document',
        documentId: 'doc-1',
        type: 'architecture',
        expectedRegistryRevision: 'a'.repeat(64),
        catalogueRevision: 'cat-v1',
      });
    });
  });

  it('renders a static label for protected documents and shows retired notice when current type is retired', async () => {
    const operations: DocumentTreeOperations = {
      busy: false,
      setBusy: vi.fn(),
      add: vi.fn(),
      refresh: vi.fn(),
      operate: vi.fn(),
    };

    const { rerender } = render(
      <Wrapper operations={operations} protectedDoc>
        <DocumentTypeControl
          session={{
            specId: 'sso',
            saving: false,
            document: documentContentFixture({
              id: 'overview',
              path: 'overview.md',
              type: 'overview',
            }),
          }}
        />
      </Wrapper>,
    );

    expect(screen.queryByRole('button')).toBeNull();
    expect(await screen.findByText('Overview')).toBeTruthy();

    rerender(
      <Wrapper operations={operations} currentType="retired-legacy">
        <DocumentTypeControl
          session={{
            specId: 'sso',
            saving: false,
            document: documentContentFixture({
              id: 'doc-1',
              path: 'behaviour.md',
              type: 'retired-legacy',
              registryRevision: 'a'.repeat(64),
            }),
          }}
        />
      </Wrapper>,
    );

    const trigger = await screen.findByRole('button', { name: /retired-legacy/i });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
    expect(await screen.findByText(/no longer available in the catalogue/i)).toBeTruthy();
  });

  it('computes projected requirement count (1 of 2) instead of hardcoded zero', async () => {
    const operations: DocumentTreeOperations = {
      busy: false,
      setBusy: vi.fn(),
      add: vi.fn(),
      refresh: vi.fn(),
      operate: vi.fn(),
    };

    render(
      <Wrapper operations={operations} reqCount={2} reqMin={2}>
        <DocumentTypeControl
          session={{
            specId: 'sso',
            saving: false,
            document: documentContentFixture({
              id: 'doc-1',
              path: 'behaviour.md',
              type: 'behaviour',
              registryRevision: 'a'.repeat(64),
            }),
          }}
        />
      </Wrapper>,
    );

    const trigger = await screen.findByRole('button', { name: /Behaviour/i });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);

    expect(await screen.findByText(/1 of 2/i)).toBeTruthy();
  });

  it('supports eligible Task documents and protects task.md', async () => {
    const operate = vi.fn().mockResolvedValue({});
    const operations: DocumentTreeOperations = {
      busy: false,
      setBusy: vi.fn(),
      add: vi.fn(),
      refresh: vi.fn(),
      operate,
    };

    const { rerender } = render(
      <Wrapper operations={operations} taskDocId="task" taskRequired>
        <DocumentTypeControl
          session={{
            specId: 'sso/tasks/task-1',
            saving: false,
            document: documentContentFixture({
              id: 'task',
              path: 'task.md',
              type: 'task',
              registryRevision: 't'.repeat(64),
            }),
          }}
        />
      </Wrapper>,
    );

    expect(screen.queryByRole('button')).toBeNull();

    rerender(
      <Wrapper operations={operations} taskDocId="notes" taskRequired={false}>
        <DocumentTypeControl
          session={{
            specId: 'sso/tasks/task-1',
            saving: false,
            document: documentContentFixture({
              id: 'notes',
              path: 'notes.md',
              type: 'behaviour',
              registryRevision: 't'.repeat(64),
            }),
          }}
        />
      </Wrapper>,
    );

    const trigger = await screen.findByRole('button', { name: /Behaviour/i });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);

    const archItem = await screen.findByRole('menuitemradio', { name: /Architecture/i });
    fireEvent.click(archItem);

    await waitFor(() => {
      expect(operate).toHaveBeenCalledWith({
        action: 'retype',
        kind: 'document',
        documentId: 'notes',
        type: 'architecture',
        expectedRegistryRevision: 't'.repeat(64),
        catalogueRevision: 'cat-v1',
      });
    });
  });

  it('retains uncertain retype request and recovers via DocumentTypeRecovery', async () => {
    const operate = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({
          kind: 'network',
          operation: 'documents.operate',
          outcome: 'unknown',
          retryable: true,
        }),
      )
      .mockResolvedValueOnce({});
    const operations: DocumentTreeOperations = {
      busy: false,
      setBusy: vi.fn(),
      add: vi.fn(),
      refresh: vi.fn(),
      operate,
    };

    render(
      <Wrapper operations={operations}>
        <DocumentTypeRecovery />
        <DocumentTypeControl
          session={{
            specId: 'sso',
            saving: false,
            document: documentContentFixture({
              id: 'doc-1',
              path: 'behaviour.md',
              type: 'behaviour',
              registryRevision: 'a'.repeat(64),
            }),
          }}
        />
      </Wrapper>,
    );

    const trigger = await screen.findByRole('button', { name: /Behaviour/i });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Architecture/i }));

    const reconcile = await screen.findByRole('button', { name: /Check outcome/i });
    fireEvent.click(reconcile);

    await waitFor(() => {
      expect(operate).toHaveBeenCalledTimes(2);
    });
  });
});
