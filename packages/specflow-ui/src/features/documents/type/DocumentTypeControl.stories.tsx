import { useCallback, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ArchetypeCatalogue } from '@nevo/specflow-contracts/documents';
import {
  documentContentFixture,
  documentTreeFixture,
} from '../../../../test-support/documents/fixtures';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { runtimeKeys } from '../../../app/useRuntimeMode';
import { withLocale } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import { DocumentAuthoringControl } from '../authoring/DocumentAuthoringControl';
import { DocumentAuthoringContext, useDocumentAuthoring } from '../authoring/useDocumentAuthoring';
import { documentCatalogueKeys, documentTreeKeys } from '../read-model/queries';
import type { DocumentTreeOperations } from '../workspace/useDocumentTreeOperations';
import { DocumentTypeControl } from './DocumentTypeControl';
import { DocumentTypeContext, useDocumentRetype } from './useDocumentRetype';

const STORY_CATALOGUE: ArchetypeCatalogue = {
  revision: 'cat-v1',
  documentTypes: [
    {
      id: 'overview',
      title: 'Przegląd',
      description: 'Podsumowanie specyfikacji.',
      useWhen: 'Dokument główny specyfikacji.',
      instructions: '',
      icon: 'file-text',
    },
    {
      id: 'behaviour',
      title: 'Zachowanie',
      description: 'Scenariusze użycia i reguły.',
      useWhen: 'Gdy opisujesz interakcje użytkownika i przypadki brzegowe.',
      instructions: '',
      icon: 'list-ordered',
    },
    {
      id: 'architecture',
      title: 'Architektura',
      description: 'Decyzje techniczne i granice modułów.',
      useWhen: 'Gdy projektujesz komponenty, kontrakty i przepływ danych.',
      instructions: '',
      icon: 'layers',
    },
    {
      id: 'verification',
      title: 'Weryfikacja',
      description: 'Plan testów i kryteria akceptacji.',
      useWhen: 'Gdy określasz sposób sprawdzenia poprawności.',
      instructions: '',
      icon: 'check-circle',
    },
    {
      id: 'notes',
      title: 'Notatki',
      description: 'Luźne ustalenia robocze.',
      useWhen: 'Gdy zbierasz kontekst przed sformalizowaniem.',
      instructions: '',
      icon: 'file-text',
    },
  ],
  archetypes: [
    {
      id: 'feature',
      version: 1,
      title: 'Funkcjonalność',
      description: 'Standardowa specyfikacja nowej funkcji.',
      useWhen: 'Nowe funkcje produktu.',
      requirements: [
        { documentType: 'overview', minCount: 1 },
        { documentType: 'behaviour', minCount: 2 },
      ],
      documents: [
        {
          id: 'overview',
          title: 'Przegląd',
          type: 'overview',
          include: 'always',
          filename: 'overview.md',
          content: '',
        },
        {
          id: 'behaviour',
          title: 'Zachowanie',
          type: 'behaviour',
          include: 'always',
          filename: 'behaviour.md',
          content: '',
        },
        {
          id: 'architecture',
          title: 'Architektura',
          type: 'architecture',
          include: 'optional',
          filename: 'architecture.md',
          content: '',
        },
        {
          id: 'verification',
          title: 'Weryfikacja',
          type: 'verification',
          include: 'optional',
          filename: 'verification.md',
          content: '',
        },
      ],
    },
  ],
};

interface Scenario {
  initialType: string;
  protectedDoc?: boolean;
  reqCount?: number;
  reqMin?: number;
}

function Fixture({ initialType, protectedDoc = false, reqCount = 2, reqMin = 2 }: Scenario) {
  const [busy, setBusy] = useState(false);
  const [currentType, setCurrentType] = useState(initialType);
  const [authoringState, setAuthoringState] = useState<'draft' | 'ready'>('draft');
  const [client] = useState(() => {
    const cache = new QueryClient();
    cache.setQueryData(runtimeKeys.info, { dataMode: 'demo' });
    cache.setQueryData(documentCatalogueKeys.all, STORY_CATALOGUE);

    return cache;
  });

  const tree = useCallback(
    () =>
      documentTreeFixture({
        registryRevision: 'a'.repeat(64),
        archetype: { id: 'feature', version: 1, title: 'Funkcjonalność', defined: 'defined' },
        documents: [
          {
            id: protectedDoc ? 'overview' : 'doc-1',
            path: protectedDoc ? 'overview.md' : 'zachowanie.md',
            type: currentType,
            protected: protectedDoc,
            authoring: { state: authoringState, revision: 'b'.repeat(64) },
            actions: {
              rename: { available: !protectedDoc },
              move: { available: !protectedDoc },
              delete: { available: !protectedDoc },
              classify: { available: false },
              retype: protectedDoc
                ? { available: false, reason: 'protected' }
                : { available: true },
              authoring: { available: true },
            },
          },
        ],
        completeness: {
          complete: currentType === 'behaviour' && reqCount >= reqMin,
          requirements: [
            {
              documentType: 'behaviour',
              minCount: reqMin,
              count: currentType === 'behaviour' ? reqCount : Math.max(0, reqCount - 1),
              satisfied: currentType === 'behaviour' && reqCount >= reqMin,
            },
          ],
        },
      }),
    [currentType, authoringState, protectedDoc, reqCount, reqMin],
  );

  const services = useMemo(() => {
    const base = createSpecFlowAppServices();

    return {
      ...base,
      demoDocumentsApi: {
        ...base.demoDocumentsApi,
        catalogue: () => Promise.resolve(STORY_CATALOGUE),
        documentTree: () => Promise.resolve(tree()),
      },
    };
  }, [tree]);

  const operations: DocumentTreeOperations = {
    busy,
    setBusy,
    add: () => Promise.resolve(),
    refresh: () => client.invalidateQueries({ queryKey: documentTreeKeys.tree('sso') }),
    operate: (request) => {
      if (request.action === 'retype' && request.type) {
        setCurrentType(request.type);
      }

      if (request.action === 'authoring' && request.state) {
        setAuthoringState(request.state);
      }

      return Promise.resolve({
        operationId: '00000000-0000-4000-8000-000000000001',
        revision: 'tree-next',
        documents: [],
        removedDocumentIds: [],
        folders: [],
        commit: { state: 'not-applicable' },
      });
    },
  };

  const retype = useDocumentRetype(operations);
  const authoring = useDocumentAuthoring(operations);

  const session = {
    specId: 'sso',
    saving: false,
    document: documentContentFixture({
      id: protectedDoc ? 'overview' : 'doc-1',
      path: protectedDoc ? 'overview.md' : 'zachowanie.md',
      type: currentType,
      registryRevision: 'a'.repeat(64),
      authoring: { state: authoringState, revision: 'b'.repeat(64) },
    }),
  };

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <DocumentTypeContext.Provider value={retype}>
          <DocumentAuthoringContext.Provider value={authoring}>
            <div className="min-h-screen bg-surface-canvas p-4 sm:p-6">
              <div className="flex max-w-content-narrow flex-wrap items-center gap-2">
                <DocumentTypeControl session={session} />
                <DocumentAuthoringControl session={session} />
              </div>
            </div>
          </DocumentAuthoringContext.Provider>
        </DocumentTypeContext.Provider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

const meta = {
  title: 'SpecFlow/Features/Document type retype',
  component: Fixture,
  decorators: [withLocale('pl')],
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Fixture>;

export default meta;
type Story = StoryObj<typeof meta>;

export const DesktopUnmetRequirement: Story = {
  args: { initialType: 'behaviour', reqCount: 2, reqMin: 2 },
};

export const DesktopRetiredType: Story = {
  args: { initialType: 'retired-legacy', reqCount: 0, reqMin: 1 },
};

export const DesktopProtected: Story = {
  args: { initialType: 'overview', protectedDoc: true },
};

export const MobileUnmetRequirement: Story = {
  args: { initialType: 'behaviour', reqCount: 2, reqMin: 2 },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
