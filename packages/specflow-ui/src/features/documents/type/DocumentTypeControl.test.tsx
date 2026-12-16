// @vitest-environment jsdom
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
import { documentCatalogueKeys, documentTreeKeys } from '../read-model/queries';
import type { DocumentTreeOperations } from '../workspace/useDocumentTreeOperations';
import { DocumentTypeControl } from './DocumentTypeControl';
import { DocumentTypeContext, useDocumentRetype } from './useDocumentRetype';

afterEach(cleanup);

const CATALOGUE = {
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
      documents: [
        {
          type: 'overview',
          include: 'required' as const,
          defaultPath: 'overview.md',
          instructions: '',
        },
        {
          type: 'behaviour',
          include: 'required' as const,
          defaultPath: 'behaviour.md',
          instructions: '',
        },
        {
          type: 'architecture',
          include: 'optional' as const,
          defaultPath: 'architecture.md',
          instructions: '',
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
}: {
  children: ReactNode;
  operations: DocumentTreeOperations;
  protectedDoc?: boolean;
  currentType?: string;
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
      complete: currentType === 'behaviour',
      requirements: [
        {
          documentType: 'behaviour',
          minCount: 1,
          count: currentType === 'behaviour' ? 1 : 0,
          satisfied: currentType === 'behaviour',
        },
      ],
    },
  });
  client.setQueryData(documentTreeKeys.tree('sso'), tree);

  const base = createSpecFlowAppServices();
  const services = {
    ...base,
    demoDocumentsApi: {
      ...base.demoDocumentsApi,
      catalogue: () => Promise.resolve(CATALOGUE),
      documentTree: () => Promise.resolve(tree),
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
});
