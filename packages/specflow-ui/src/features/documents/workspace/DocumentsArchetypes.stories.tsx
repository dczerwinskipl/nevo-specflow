import type {
  ArchetypeCatalogue,
  DocumentContent,
  DocumentOperationResult,
  DocumentOperationStatus,
  DocumentTree,
} from '@nevo/specflow-contracts/documents';
import { ARTIFACT_FRAME_SANDBOX } from '@nevo/specflow-contracts/sessions';
import { HttpClientError } from '@nevo/http-client';
import { useMemo } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, waitFor, within } from 'storybook/test';
import {
  documentContentFixture,
  documentTreeFixture,
  saveResultFixture,
} from '../../../../test-support/documents/fixtures';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowRouter } from '../../../app/router';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import type { AppLocale } from '../../../i18n/i18n';
import { createSpecFlowAppServices } from '../../../services';
import type { OperationList } from '../../../shared/operations/operationList';
import type { DocumentsApi } from '../api';
import { createAuthStore } from '../../../auth/store';
import { createWorkspaceIntegrationApi } from '../../../../test-support/specs/workspace/api';
import { createFixtureSpecsOverviewApi } from '../../../../test-support/specs/overview/api';
import { browserPage } from '../../../test-support/browserPage';
import { diagramFixture } from '../../../test-support/mermaidDiagram.stories-support';
import { expectToast } from '../../../test-support/toast.stories-support';
import { settleViewport } from '../../../test-support/viewportSettle.stories-support';

/*
 * The Documents workspace with archetype states, composed through the real router and query
 * client; only the document ports are in-memory fakes. Covers the tree grammar (type labels,
 * unlabelled unclassified files, File missing), the top region (Close-refusing issues, read-only line, Expected
 * documents), New document, Assign type with the id the tab follows, and the tab states
 * (read-only line, save conflict, image, binary, missing file).
 */

const SPEC = 'sso';
const type = (id: string, title: string, defaultFilename?: string, icon?: string) => ({
  id,
  title,
  description: `${title}.`,
  useWhen: `Use ${title} when the work needs it.`,
  instructions: `How to write ${title}.`,
  ...(defaultFilename ? { defaultFilename } : {}),
  // The shipped types name a registry icon; `note` has none (its rows keep the format icon).
  ...(icon ? { icon } : {}),
});
const catalogue: ArchetypeCatalogue = {
  revision: 'catalogue-1',
  documentTypes: [
    type('overview', 'Overview', 'overview.md', 'telescope'),
    type('ux', 'UX', 'ux.md', 'panels-top-left'),
    type('decisions', 'Decisions', 'decisions.md', 'scale'),
    type('backend', 'Backend', 'backend.md', 'server'),
    type('note', 'Note'),
  ],
  archetypes: [
    {
      id: 'team',
      version: 1,
      title: 'Team feature',
      description: 'd',
      useWhen: 'u',
      requirements: [
        { documentType: 'overview', minCount: 1 },
        { documentType: 'decisions', minCount: 1 },
      ],
      documents: [
        {
          id: 'overview',
          type: 'overview',
          title: 'Overview',
          filename: 'overview.md',
          include: 'always',
          content: '',
        },
        {
          id: 'decisions',
          type: 'decisions',
          title: 'Decisions',
          filename: 'decisions.md',
          include: 'optional',
          content: '',
        },
      ],
    },
  ],
};

const available = { available: true };
const protectedAction = { available: false, reason: 'protected' } as const;
/**
 * `project`: the same Specification served by a project Runtime (the project adapter).
 * `tree-notes`: the states tree without the blocks above it (Close refusals, expected types), so
 * the tree block shows its own notes alone: a missing file, an entry that could not be read and
 * the listing limit. `plain`: that tree without the notes (the usual tree).
 */
type Scenario =
  | 'states'
  | 'read-only'
  | 'conflict'
  | 'project'
  | 'tree-notes'
  | 'plain'
  | 'long-tree'
  | 'long-document'
  | 'initial-content'
  | 'authoring-recovery'
  | 'html'
  | CommitScenario;

/**
 * A failed document commit above the tree (project Runtime): one that retry or abandon resolve
 * (`commit-failed`), one only recover resolves (`commit-recovery`), and the first as a viewer who
 * may not manage the Specification (`commit-viewer`).
 */
type CommitScenario = 'commit-failed' | 'commit-recovery' | 'commit-viewer';
/** Where the HTML document of the `html` scenario came from. */
const ARTIFACT = {
  ref: 'artifact:7d1f0f3a-5f0e-4b1c-9c55-0a6f3f1f2b10@2',
  sessionId: '3c9f6a52-8d1b-4f7e-a6a4-5b2f9d0c7e81',
};
const htmlSource = '<main data-page>\n  <h1>Reschedule a visit</h1>\n</main>\n';
const COMMIT_OPERATION = '5f0c7a8e-3b2d-4c1e-9a6f-2d8b7e4c1a90';
/** The other operation of the commit batch: it covers the same documents, the tree marks the first. */
const COMMIT_MEMBER = '0b8c2d4e-6f1a-4b3c-8d5e-7f9a1b2c3d4e';

/** This Specification's failed operations (the list filtered by `specId`): the batch's two. */
function commitOperations(scenario: CommitScenario): OperationList {
  const status = scenario === 'commit-recovery' ? 'recovery-required' : 'failed';
  const row = (operationId: string) => ({
    operationId,
    kind: 'document-change',
    status,
    subject: { specId: SPEC, slug: SPEC },
    action: 'save-all',
    documentCount: 1,
    updatedAt: '2026-12-15T09:12:00.000Z',
  });
  const items = [row(COMMIT_OPERATION), row(COMMIT_MEMBER)];

  return {
    items,
    counts: { inProgress: 0, recoveryRequired: 0, failed: items.length, completed: 0 },
    truncated: false,
    generatedAt: '2026-12-15T09:13:00.000Z',
  };
}

const isCommitScenario = (scenario: Scenario): scenario is CommitScenario =>
  scenario.startsWith('commit-');

function commitStatus(scenario: CommitScenario): DocumentOperationStatus {
  const recovery = scenario === 'commit-recovery';
  const notPermitted = { available: false, reason: 'not-permitted' } as const;

  return {
    operationId: COMMIT_OPERATION,
    specId: SPEC,
    action: 'save-all',
    documentIds: ['ux', 'ux-2'],
    createdAt: '2026-12-15T09:12:00.000Z',
    commit: recovery
      ? { state: 'failed', reason: 'uncertain', recoveryRequired: true }
      : { state: 'failed', reason: 'branch-changed' },
    stage: recovery ? 'recovery-required' : 'commit-failed',
    batchMembers: [COMMIT_OPERATION, COMMIT_MEMBER],
    actions:
      scenario === 'commit-viewer'
        ? { retry: notPermitted, abandon: notPermitted, recover: { available: false } }
        : {
            retry: { available: !recovery },
            abandon: { available: !recovery },
            recover: { available: recovery },
          },
  };
}

function treeFor(scenario: Scenario): DocumentTree {
  if (isCommitScenario(scenario)) {
    const tree = treeFor('plain');
    const commit = {
      state: 'failed' as const,
      operationId: COMMIT_OPERATION,
      reason: scenario === 'commit-recovery' ? 'uncertain' : 'branch-changed',
      ...(scenario === 'commit-recovery' ? { recoveryRequired: true } : {}),
    };

    return {
      ...tree,
      // The tree counts the failed operations (the batch's two); the list names them.
      commits: { pending: 0, failed: 2, recoveryRequired: scenario === 'commit-recovery' ? 2 : 0 },
      documents: tree.documents.map((doc) =>
        doc.id === 'ux' || doc.id === 'ux-2' ? { ...doc, commit } : doc,
      ),
    };
  }

  if (scenario === 'authoring-recovery') {
    const tree = treeFor('plain');

    return {
      ...tree,
      documents: tree.documents.map((doc) =>
        doc.id === 'ux'
          ? {
              ...doc,
              authoring: { state: 'draft', revision: '1'.repeat(64) },
              actions: { ...doc.actions, authoring: { available: true } },
            }
          : doc,
      ),
    };
  }

  if (scenario === 'html') {
    const tree = treeFor('plain');

    return {
      ...tree,
      documents: [
        ...tree.documents,
        ...documentTreeFixture({
          documents: [
            {
              id: 'visits',
              path: 'screens/reschedule-a-visit.html',
              type: 'ux',
              mediaType: 'text/html; charset=utf-8',
              editable: false,
              origin: ARTIFACT,
            },
          ],
        }).documents,
      ],
    };
  }

  if (scenario === 'initial-content') {
    const tree = treeFor('plain');

    return {
      ...tree,
      documents: tree.documents.map((doc) => ({
        ...doc,
        ...(doc.id === 'ux-2'
          ? { path: 'architecture/research-for-the-initial-content-indicator.md' }
          : {}),
        contentState: doc.id === 'ux-2' || doc.id === 'overview' ? 'baseline' : 'authored',
      })),
    };
  }

  if (scenario === 'long-tree') {
    return {
      ...treeFor('plain'),
      documents: documentTreeFixture({
        documents: Array.from({ length: 40 }, (_, index) => ({
          id: `meeting-${index + 1}`,
          path: `notes/meeting-${String(index + 1).padStart(2, '0')}-identity-provider-integration.md`,
          classification: 'unclassified',
          type: undefined,
        })),
      }).documents,
    };
  }

  if (scenario === 'project') {
    return treeFor('states');
  }

  if (scenario === 'tree-notes') {
    const tree = treeFor('states');

    return {
      ...tree,
      issues: [],
      completeness: {
        ...tree.completeness,
        requirements: tree.completeness.requirements.map((item) => ({ ...item, satisfied: true })),
      },
    };
  }

  if (scenario === 'plain') {
    return { ...treeFor('tree-notes'), dangling: [], skippedEntries: 0, truncated: false };
  }

  const readOnly = { available: false, reason: 'branch-protected' } as const;

  return documentTreeFixture({
    archetype: { id: 'team', version: 1, title: 'Team feature' },
    folders: ['architecture', 'notes'],
    documents: [
      {
        id: 'overview',
        path: 'overview.md',
        type: 'overview',
        protected: true,
        actions: {
          rename: protectedAction,
          move: protectedAction,
          delete: protectedAction,
          classify: { available: false },
        },
      },
      { id: 'ux', path: 'ux.md', type: 'ux' },
      // Text above the read limit: the record carries no content.
      {
        id: 'huge',
        path: 'huge-log.md',
        type: undefined,
        classification: 'unclassified',
        size: 9_000_000,
      },
      { id: 'ux-2', path: 'architecture/login-flow.md', type: 'ux' },
      {
        id: 'u-notes-meeting',
        path: 'notes/meeting-2026-10-20-with-the-identity-team.md',
        classification: 'unclassified',
        type: undefined,
        actions: { rename: available, move: available, delete: available, classify: available },
      },
      {
        id: 'u-notes-sequence',
        path: 'notes/sequence.png',
        classification: 'unclassified',
        type: undefined,
        kind: 'image',
        mediaType: 'image/png',
        editable: false,
      },
      {
        id: 'u-notes-token',
        path: 'notes/token-sample.bin',
        classification: 'unclassified',
        type: undefined,
        kind: 'binary',
        mediaType: 'application/octet-stream',
        size: 14_200,
        editable: false,
      },
    ],
    dangling: [
      { id: 'backend', path: 'backend.md', type: 'backend', actions: { delete: available } },
    ],
    completeness: {
      complete: false,
      requirements: [
        { documentType: 'overview', minCount: 1, count: 1, satisfied: true },
        { documentType: 'decisions', minCount: 1, count: 0, satisfied: false },
      ],
    },
    issues:
      scenario === 'states'
        ? [
            { code: 'path-case-collision', path: 'notes/Meeting.md' },
            { code: 'skipped-entry' },
            { code: 'dangling', path: 'backend.md' },
          ]
        : [],
    skippedEntries: scenario === 'states' ? 1 : 0,
    truncated: scenario === 'states',
    ...(scenario === 'read-only'
      ? {
          capabilities: {
            createFile: readOnly,
            createFolder: readOnly,
            import: readOnly,
            classify: readOnly,
            formats: ['md', 'txt'],
          },
        }
      : {}),
  });
}

const unreachable = (): Promise<never> =>
  Promise.reject(new Error('The demo adapter must not be used in a project Runtime'));

/** Which service field serves the scenario's documents port (by Runtime mode). */
function documentsPorts(scenario: Scenario, api: DocumentsApi) {
  return scenario === 'project' || isCommitScenario(scenario)
    ? {
        projectDocumentsApi: { ...api, emulated: false },
        demoDocumentsApi: {
          emulated: true,
          documentTree: unreachable,
          catalogue: unreachable,
          operateDocument: unreachable,
          addDocuments: unreachable,
          addFolder: unreachable,
          save: unreachable,
        },
      }
    : { demoDocumentsApi: api };
}

/** Calls of the write ports, for the play functions. */
const calls = { addDocuments: fn(), operateDocument: fn(), save: fn() };
/** Lets a story make a file disappear from the folder behind an open tab (it becomes dangling). */
const control = { removeFile: (_id: string) => undefined as void };

function record(tree: DocumentTree, id: string, scenario: Scenario): DocumentContent {
  const document = tree.documents.find((candidate) => candidate.id === id)!;

  return documentContentFixture({
    id,
    path: document.path,
    title: document.path,
    classification: document.classification,
    ...(document.type ? { type: document.type } : { type: undefined }),
    kind: document.kind,
    mediaType: document.mediaType,
    ...(document.authoring ? { authoring: document.authoring } : {}),
    size: document.size,
    editable: document.editable,
    ...(document.origin ? { origin: document.origin } : {}),
    ...(document.kind === 'text' && id !== 'huge'
      ? {
          content:
            id === 'visits'
              ? htmlSource
              : // ux.md has sections, so its preview has a contents column beside the text.
                id === 'ux'
                ? `# ${document.path}\n\nText of ${document.path}.\n\n## Goal\n\nWhat the screen is for.\n\n## Flow\n\nThe steps.\n${scenario === 'long-document' ? '\nMore detail.\n'.repeat(100) : ''}`
                : // overview.md draws a diagram, as the documentation reader does (`Diagram` story).
                  id === 'overview'
                  ? `# ${document.path}\n\nText of ${document.path}.\n\n${diagramFixture}\n`
                  : `# ${document.path}\n\nText of ${document.path}.\n`,
        }
      : { content: undefined }),
  });
}

function Workspace({
  scenario,
  path,
  saveRefusal,
  locale = 'en',
}: {
  scenario: Scenario;
  /** The interface language (English unless a review needs another). */
  locale?: AppLocale;
  path: string;
  /** The code every save is refused with (the conflict scenario uses the revision conflict). */
  saveRefusal?: string;
}) {
  const setup = useMemo(() => {
    const query = createSpecFlowQueryClient();
    query.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
    let tree = treeFor(scenario);
    // The first create is refused (another change runs); a second attempt goes through.
    let creates = 0;
    let authoringAttempts = 0;
    const defaults = createSpecFlowAppServices();
    const authStore = createAuthStore(defaults.authApi, {
      authenticationRequired: false,
      authenticated: false,
      user: { id: 'story', name: 'Demo' },
      loginMethods: { password: { enabled: false }, oidc: [] },
    });
    const workspace = createWorkspaceIntegrationApi();
    // Any action on the failed commit settles it here: the tree is read again without the markers.
    const settleCommit = () => {
      tree = treeFor('plain');

      return Promise.resolve(commitStatus(scenario as CommitScenario));
    };

    const services = createSpecFlowAppServices({
      authStore,
      specsOverviewApi: createFixtureSpecsOverviewApi(),
      specificationApi: {
        getSpecificationWorkspace: async () => {
          const dto = await workspace.getSpecificationWorkspace('api-integration');

          return { ...dto, specification: { ...dto.specification, title: 'Single sign-on' } };
        },
      },
      runtimeInfoApi: {
        getInfo: () =>
          Promise.resolve({
            dataMode: scenario === 'project' || isCommitScenario(scenario) ? 'project' : 'demo',
          }),
      },
      documentApi: {
        getDocument: (_spec, id) =>
          // Text above the JSON read limit: the Runtime answers 413 DOCUMENT_TOO_LARGE.
          id === 'huge'
            ? Promise.reject(
                new HttpClientError('Too large', {
                  kind: 'http',
                  status: 413,
                  data: { error: 'DOCUMENT_TOO_LARGE', code: 'DOCUMENT_TOO_LARGE' },
                }),
              )
            : tree.documents.some((document) => document.id === id)
              ? Promise.resolve(record(tree, id, scenario))
              : Promise.reject(
                  new HttpClientError('Not found', {
                    kind: 'http',
                    status: 404,
                    data: { error: 'DOCUMENT_FILE_MISSING', code: 'DOCUMENT_FILE_MISSING' },
                  }),
                ),
      },
      // A project Runtime is served by the project adapter only: the demo one must stay unused.
      ...documentsPorts(scenario, {
        ...defaults.demoDocumentsApi,
        catalogue: () => Promise.resolve(catalogue),
        documentTree: () => Promise.resolve(tree),
        ...(isCommitScenario(scenario)
          ? {
              commits: {
                failedOperations: () => Promise.resolve(commitOperations(scenario)),
                status: () => Promise.resolve(commitStatus(scenario)),
                retry: settleCommit,
                abandon: settleCommit,
                recover: settleCommit,
              },
            }
          : {}),
        addDocuments: (_spec, input) => {
          calls.addDocuments(input);
          if (creates++ === 0) {
            return Promise.reject(
              new HttpClientError('Conflict', {
                kind: 'http',
                status: 409,
                data: { error: 'SPEC_BUSY', code: 'SPEC_BUSY' },
              }),
            );
          }

          const added = documentTreeFixture({
            documents: input.documents.map((entry) => ({
              id: entry.path,
              path: entry.path,
              type: entry.type,
            })),
          }).documents;
          tree = { ...tree, documents: [...tree.documents, ...added] };
          const result: DocumentOperationResult = {
            operationId: input.operationId,
            revision: 't2',
            documents: added.map((document) => ({
              id: document.id,
              path: document.path,
              revision: document.revision,
              ...(document.type ? { type: document.type } : {}),
            })),
            removedDocumentIds: [],
            folders: [],
            commit: { state: 'committed', sha: 'c'.repeat(40) },
          };

          return Promise.resolve(result);
        },
        operateDocument: (_spec, input) => {
          calls.operateDocument(input);
          if (scenario === 'authoring-recovery' && input.action === 'authoring') {
            // The server applied it, but the first response of each operation is lost.
            authoringAttempts++;
            tree = {
              ...tree,
              documents: tree.documents.map((doc) =>
                doc.id === input.documentId
                  ? {
                      ...doc,
                      authoring: {
                        state: input.state!,
                        revision: String(authoringAttempts).padStart(64, '0'),
                      },
                    }
                  : doc,
              ),
            };
            if (authoringAttempts % 2 === 1) {
              return Promise.reject(new Error('Connection lost after applying'));
            }

            return Promise.resolve({
              operationId: input.operationId,
              revision: String(authoringAttempts),
              documents: [],
              removedDocumentIds: [],
              folders: [],
              commit: { state: 'not-applicable' },
            });
          }

          if (input.action === 'classify' && input.documentId) {
            const id = input.type!;
            tree = {
              ...tree,
              documents: tree.documents.map((document) =>
                document.id === input.documentId
                  ? { ...document, id, type: input.type, classification: 'registered' }
                  : document,
              ),
            };
            const moved = tree.documents.find((document) => document.id === id)!;
            const result: DocumentOperationResult = {
              operationId: input.operationId,
              revision: 't2',
              documents: [{ id, path: moved.path, revision: moved.revision, type: input.type }],
              removedDocumentIds: [],
              folders: [],
              commit: { state: 'committed', sha: 'c'.repeat(40) },
            };

            return Promise.resolve(result);
          }

          if (
            input.action === 'delete' &&
            tree.dangling.some((entry) => entry.id === input.documentId)
          ) {
            // Remove registration: the dangling entry leaves the registry.
            tree = {
              ...tree,
              dangling: tree.dangling.filter((entry) => entry.id !== input.documentId),
            };
            const result: DocumentOperationResult = {
              operationId: input.operationId,
              revision: 't2',
              documents: [],
              removedDocumentIds: [input.documentId!],
              folders: [],
              commit: { state: 'committed', sha: 'c'.repeat(40) },
            };

            return Promise.resolve(result);
          }

          return Promise.reject(new Error('Not part of this story'));
        },
        save: (_spec, documentId) => {
          calls.save();

          if (scenario === 'initial-content') {
            tree = {
              ...tree,
              documents: tree.documents.map((document) =>
                document.id === documentId ? { ...document, contentState: 'authored' } : document,
              ),
            };
          }

          const code =
            saveRefusal ?? (scenario === 'conflict' ? 'DOCUMENT_REVISION_CONFLICT' : undefined);

          return code
            ? Promise.reject(
                new HttpClientError('Refused', {
                  kind: 'http',
                  status: 409,
                  data: { error: code, code },
                }),
              )
            : Promise.resolve(saveResultFixture('2'));
        },
      }),
    });
    control.removeFile = (id) => {
      const document = tree.documents.find((item) => item.id === id);
      if (!document) {
        return;
      }

      tree = {
        ...tree,
        documents: tree.documents.filter((item) => item.id !== id),
        dangling: [
          ...tree.dangling,
          {
            id,
            path: document.path,
            type: document.type ?? 'note',
            actions: { delete: { available: true } },
          },
        ],
      };
      void query.invalidateQueries({ queryKey: ['specifications', SPEC] });
    };

    const router = createSpecFlowRouter(createMemoryHistory({ initialEntries: [path] }), services);

    return { query, router };
  }, [scenario, path, saveRefusal]);

  return (
    <QueryClientProvider client={setup.query}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={locale}>
          <RouterProvider router={setup.router} />
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}

const meta = {
  title: 'SpecFlow/Screens/Documents',
  component: Workspace,
  tags: ['contract'],
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'states', path: `/specs/${SPEC}/documents` },
  argTypes: { locale: { control: 'inline-radio', options: ['en', 'pl'] } },
} satisfies Meta<typeof Workspace>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {
  tags: ['!contract'],
  argTypes: {
    scenario: {
      control: 'inline-radio',
      options: [
        'states',
        'tree-notes',
        'plain',
        'long-tree',
        'initial-content',
        'read-only',
        'conflict',
        'project',
        'commit-failed',
        'commit-recovery',
        'commit-viewer',
      ],
    },
    path: {
      control: 'select',
      options: [`/specs/${SPEC}/documents`, `/specs/${SPEC}/documents/ux`],
    },
    saveRefusal: { control: 'text' },
  },
};

const body = () => within(document.body);
async function wide() {
  await (await browserPage()).viewport(1440, 900);
}

export const NarrowTreeEntry: Story = {
  args: { scenario: 'plain' },
  globals: { viewport: { value: 'phone390', isRotated: false } },
  beforeEach: async () => {
    await (await browserPage()).viewport(390, 844);
  },
  play: async ({ userEvent }) => {
    await settleViewport(390, 844);
    const screen = body();
    const filter = await screen.findByRole('button', { name: 'Filters' });
    await expect(filter).toBeVisible();
    await expect(screen.queryByRole('button', { name: 'Back to Documents' })).toBeNull();

    await userEvent.click(filter);
    await userEvent.click(screen.getByRole('checkbox', { name: /^UX$/ }));
    await userEvent.keyboard('{Escape}');
    const row = () => screen.getByRole('button', { name: /^ux\.md\s*UX$/ });
    row().focus();
    await userEvent.keyboard('{Enter}');

    const back = await screen.findByRole('button', { name: 'Back to Documents' });
    back.focus();
    await userEvent.keyboard('{Enter}');
    await expect(await screen.findByRole('button', { name: 'Filters: 1 active' })).toBeVisible();
    await waitFor(() => expect(row()).toHaveFocus());
    await expect(screen.queryByRole('button', { name: /^overview\.md/ })).toBeNull();
  },
};

/** The tree grammar and the top region: only what needs the reader, no completeness summary. */
export const TreeStates: Story = {
  play: async () => {
    await wide();
    const screen = body();
    await screen.findByText('Closing this specification will be refused');
    await expect(
      screen.getByText('Two files differ only in letter case: notes/Meeting.md'),
    ).toBeTruthy();
    const expected = screen.getByRole('region', { name: 'Expected documents' });
    await expect(within(expected).getByText('0 of 1')).toBeTruthy();
    await expect(
      within(expected).getByRole('button', { name: 'Add a Decisions document' }),
    ).toBeTruthy();
    // Rows: the type of every registered document, also where the name repeats it; File missing
    // always; no label for an unclassified file (owner feedback removed "No type").
    await expect(screen.getByRole('button', { name: /^login-flow\.md\s*UX$/ })).toBeTruthy();
    await expect(screen.getByRole('button', { name: /^ux\.md\s*UX$/ })).toBeTruthy();
    await expect(screen.getByRole('button', { name: /^backend\.md\s*File missing$/ })).toBeTruthy();
    await expect(
      screen.getByRole('button', {
        name: /^meeting-2026-10-20-with-the-identity-team\.md$/,
      }),
    ).toBeTruthy();
    await expect(screen.getByText('1 entry in the folder could not be read.')).toBeTruthy();
    await expect(screen.getByText('Only the first entries are listed.')).toBeTruthy();
    await expect(screen.queryByText(/complete/i)).toBeNull();
  },
};

/** The parts of the tree block in reading order, by the text that starts each. */
function treeBlockOrder(texts: readonly string[]) {
  const all = document.body.innerText;

  return texts.map((text) => all.indexOf(text));
}

/**
 * Every message of the tree block at once (component guidelines, "Tree pane message hierarchy"):
 * the attention notes (the filters hide a missing file, an entry could not be read) before the
 * empty result, the listing limit as a quiet note after it.
 */
export const TreeMessageHierarchy: Story = {
  args: { scenario: 'tree-notes' },
  play: async ({ userEvent }) => {
    await wide();
    const screen = body();
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Search files' }), 'zzzqqq');
    await screen.findByText('No matching files');
    const order = treeBlockOrder([
      'The filters hide 1 missing file.',
      '1 entry in the folder could not be read.',
      'No matching files',
      'Only the first entries are listed.',
    ]);
    await expect(
      order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1]!)),
    ).toBe(true);
    const tone = (text: string) =>
      screen.getByText(text).closest('p')!.querySelector('svg')!.getAttribute('class') ?? '';
    await expect(tone('The filters hide 1 missing file.')).toContain('text-status-attention');
    await expect(tone('1 entry in the folder could not be read.')).toContain(
      'text-status-attention',
    );
    await expect(tone('Only the first entries are listed.')).toContain('text-content-muted');
    // The empty result: inline, no icon, one way out.
    const empty = document.querySelector('[data-empty-state="inline"]')!;
    await expect(empty.querySelector('[data-design-slot="icon"]')).toBeNull();
    await userEvent.click(
      within(empty as HTMLElement).getByRole('button', { name: 'Clear filters' }),
    );
    await expect(screen.queryByText('No matching files')).toBeNull();
  },
};

/**
 * A plain tree uses the shared fixed search; a search that finds nothing shows the empty result.
 */
export const TreeSearchWithoutMatches: Story = {
  args: { scenario: 'plain' },
  play: async ({ userEvent }) => {
    await wide();
    const screen = body();
    const field = await screen.findByRole('searchbox', { name: 'Search files' });
    const bar = field.closest<HTMLElement>('[role="search"]')!;
    await expect(bar.closest('.scroll-area-viewport')).toBeNull();
    await expect(getComputedStyle(bar).backgroundImage).toBe('none');
    await expect(getComputedStyle(bar).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    const style = getComputedStyle(bar);
    await expect([
      style.paddingTop,
      style.paddingRight,
      style.paddingBottom,
      style.paddingLeft,
    ]).toEqual(['12px', '12px', '12px', '12px']);
    await expect(style.borderBottomWidth).toBe('0px');
    await userEvent.type(field, 'zzzqqq');
    await screen.findByText('No matching files');
    await expect(screen.queryByText(/could not be read|missing file|first entries/)).toBeNull();
  },
};

/** The tree search is fixed above its list on desktop and follows the workspace scroll on mobile. */
export const TreeSearchPinsWithFiles: Story = {
  args: { scenario: 'long-tree' },
  play: async ({ userEvent }) => {
    for (const width of [320, 390, 900, 1440]) {
      await settleViewport(width, 600);
      const field = await body().findByRole('searchbox', { name: 'Search files' });
      const folder = body().getByRole('button', { name: 'notes' });
      if (folder.getAttribute('aria-expanded') !== 'true') {
        await userEvent.click(folder);
      }

      const bar = field.closest<HTMLElement>('[role="search"]')!;
      const pane = bar.closest('[data-tree-pane]')!;
      const scroller = pane.querySelector<HTMLElement>('.scroll-area-viewport')!;
      const workspaceScroller = bar.closest<HTMLElement>('.mobile-workspace-scroll');
      await expect(bar.closest('.scroll-area-viewport')).toBe(workspaceScroller);
      await expect(pane.querySelectorAll('.scroll-area-viewport')).toHaveLength(1);
      await expect(getComputedStyle(bar).backgroundImage).toBe('none');
      await expect(getComputedStyle(bar).backgroundColor).toBe('rgba(0, 0, 0, 0)');
      await expect(getComputedStyle(bar).paddingTop).toBe('12px');
      const rootName = body().getByRole('heading', { name: 'Specification documents' });
      await expect(rootName.getBoundingClientRect().height).toBeLessThanOrEqual(1);
      await expect(body().getByRole('list', { name: 'Specification documents' })).toBeTruthy();
      if (workspaceScroller) {
        const top = bar.getBoundingClientRect().top;
        workspaceScroller.scrollTop = workspaceScroller.scrollHeight;
        await waitFor(() => expect(workspaceScroller.scrollTop).toBeGreaterThan(0));
        await expect(bar.getBoundingClientRect().top).toBeLessThan(top);
        workspaceScroller.scrollTop = 0;
        continue;
      }

      const top = bar.getBoundingClientRect().top - pane.getBoundingClientRect().top;
      scroller.scrollTop = scroller.scrollHeight;
      await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0));
      await expect(bar.getBoundingClientRect().top - pane.getBoundingClientRect().top).toBe(top);
      await expect(scroller.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        bar.getBoundingClientRect().bottom,
      );
      await waitFor(() =>
        expect(scroller.closest('.scroll-area')!.getAttribute('data-edge-top')).toBe('true'),
      );
      // Native focus scrolling now reveals a row inside its own viewport; no sticky clearance is needed.
      const row = body().getByRole('button', { name: /^meeting-20-identity-provider/ });
      row.focus();
      await waitFor(() =>
        expect(row.getBoundingClientRect().top).toBeGreaterThanOrEqual(
          scroller.getBoundingClientRect().top,
        ),
      );
      await expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        scroller.getBoundingClientRect().bottom,
      );
      const scrollAfterRowFocus = scroller.scrollTop;
      field.focus();
      await expect(field).toHaveFocus();
      await expect(scroller.scrollTop).toBe(scrollAfterRowFocus);
      scroller.scrollTop = 0;
    }

    await settleViewport();
  },
};

/** Inspectable state, independent actions, type/content composition and native Back. */
export const InitialContentIndicators: Story = {
  args: { scenario: 'initial-content' },
  globals: { viewport: { value: 'phone390', isRotated: false } },
  beforeEach: async () => {
    await (await browserPage()).viewport(390, 700);
  },
  play: async ({ userEvent }) => {
    const screen = body();
    await screen.findByRole('searchbox', { name: 'Search files' });
    await settleViewport(390, 700);
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Initial content only (2)' }));
    await userEvent.click(screen.getByRole('checkbox', { name: /^UX$/ }));
    await expect(
      await screen.findByRole('checkbox', { name: 'Initial content only (1)' }),
    ).toBeChecked();
    await userEvent.keyboard('{Escape}');
    await expect(screen.getByRole('button', { name: 'Filters: 2 active' })).toBeVisible();
    await expect(screen.queryByRole('button', { name: /^overview.md/ })).toBeNull();
    const name = 'research-for-the-initial-content-indicator.md';
    const row = () =>
      screen.getByRole('button', { name: new RegExp('^' + name + ' UX Initial content only$') });
    const glyphMark = row().querySelector<HTMLElement>('[data-tree-glyph-mark]')!;
    await expect(glyphMark).toBeVisible();
    await userEvent.click(glyphMark);
    const fact = () =>
      screen.getByText('Initial content only', { selector: '[data-document-content-state] p' })
        .parentElement!;
    await waitFor(() =>
      expect(
        within(fact()).getByText('This document still contains its initial content.'),
      ).toBeVisible(),
    );
    await expect(within(fact()).getByText('This does not block workflow progress.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Back to Documents' }));
    await waitFor(() => expect(row()).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Actions: ' + name }));
    await expect(
      within(await screen.findByRole('menu')).queryByText('Initial content only'),
    ).toBeNull();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters (2)' }));
    await expect(screen.getByRole('button', { name: 'Filters' })).toBeVisible();
    await settleViewport();
  },
};

export const InitialContentLastMatchSaved: Story = {
  args: { scenario: 'initial-content' },
  globals: { viewport: { value: 'phone390', isRotated: false } },
  beforeEach: async () => {
    await (await browserPage()).viewport(390, 700);
  },
  play: async ({ userEvent }) => {
    const screen = body();
    const search = await screen.findByRole('searchbox', { name: 'Search files' });
    await settleViewport(390, 700);
    await userEvent.type(search, 'research-for-the-initial');
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Initial content only (1)' }));
    await userEvent.keyboard('{Escape}');
    await userEvent.click(
      screen.getByRole('button', {
        name: /^research-for-the-initial-content-indicator.md UX Initial content only$/,
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Edit document' }));
    const editor = await screen.findByRole('textbox', { name: /Content of/ });
    await userEvent.click(editor);
    await userEvent.keyboard('{Control>}{End}{/Control} Authored content.');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await expect(await screen.findByText('Saved')).toBeVisible();
    await waitFor(() => expect(document.querySelector('[data-document-content-state]')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Back to Documents' }));
    const filters = await screen.findByRole('button', { name: 'Filters: 1 active' });
    await waitFor(() => expect(filters).toHaveFocus());
    await expect(await screen.findByText('No matching files')).toBeVisible();
    await userEvent.click(filters);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Initial content only (0)' }));
    await userEvent.keyboard('{Escape}');
    await expect(
      await screen.findByRole('button', {
        name: /^research-for-the-initial-content-indicator.md UX$/,
      }),
    ).toBeVisible();
    await settleViewport();
  },
};

/**
 * A project Runtime: the tree, the document and the save go through the project adapter (the demo
 * adapter must stay unused); a save is acknowledged with "Saved", never with a commit promise.
 */
export const ProjectRuntimeSavesThroughTheProjectAdapter: Story = {
  args: { scenario: 'project', path: `/specs/${SPEC}/documents/ux` },
  play: async ({ userEvent }) => {
    await wide();
    const screen = body();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit document' }));
    await userEvent.click(await screen.findByRole('textbox', { name: 'Content of ux.md' }));
    await userEvent.keyboard('{Control>}{End}{/Control} Change.');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.save).toHaveBeenCalled());
    await expect(await screen.findByText('Saved')).toBeTruthy();
    await expect(screen.queryByText(/commit/i)).toBeNull();
  },
};

/** A read-only Specification: the reason once above the tree, Expected documents without Add. */
/**
 * A failed document commit above the tree: the documents it covers, why, and Retry commit; the
 * `⋯` holds Abandon commit (red), which asks before it abandons.
 */
export const FailedDocumentCommit: Story = {
  args: { scenario: 'commit-failed' },
  play: async ({ userEvent }) => {
    const screen = body();
    await expect(
      await screen.findByText('A document commit failed', {}, { timeout: 10000 }),
    ).toBeVisible();
    await expect(await screen.findByRole('button', { name: 'Retry commit' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'More actions for this commit' }));
    const abandon = await screen.findByRole('menuitem', { name: 'Abandon commit…' });
    await expect(abandon).toHaveAttribute('data-tone', 'danger');
    await userEvent.click(abandon);
    const dialog = within(await screen.findByRole('alertdialog'));
    await expect(
      dialog.getByText('1 other change shares this commit and is abandoned with it.'),
    ).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
  },
};

/** A commit whose outcome SpecFlow cannot tell: Resume commit leads, Adopt and Abandon wait in `⋯`. */
export const FailedDocumentCommitNeedsRecovery: Story = {
  args: { scenario: 'commit-recovery' },
  play: async ({ userEvent }) => {
    const screen = body();
    await expect(
      await screen.findByText('A document commit needs recovery', {}, { timeout: 10000 }),
    ).toBeVisible();
    await expect(screen.queryByRole('button', { name: 'Retry commit' })).toBeNull();
    await expect(await screen.findByRole('button', { name: 'Resume commit' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'More actions for this commit' }));
    // The menu fades in from opacity 0 (`menu-content-in`, 120 ms): the item is in the DOM at once,
    // visible once the menu has opened.
    const adopt = await screen.findByRole('menuitem', { name: 'Adopt existing commit' });
    await waitFor(() => expect(adopt).toBeVisible());
  },
};

/** A viewer: no leading action; the `⋯` lists the actions disabled, each with why on its second line. */
export const FailedDocumentCommitViewer: Story = {
  args: { scenario: 'commit-viewer' },
  play: async ({ userEvent }) => {
    const screen = body();
    await expect(
      await screen.findByText('A document commit failed', {}, { timeout: 10000 }),
    ).toBeVisible();
    await expect(screen.queryByRole('button', { name: 'Retry commit' })).toBeNull();
    await userEvent.click(
      await screen.findByRole('button', { name: 'More actions for this commit' }),
    );
    for (const name of [/Retry commit/, /Abandon commit/]) {
      const item = await screen.findByRole('menuitem', { name });
      await expect(item).toHaveAttribute('aria-disabled', 'true');
      await expect(item).toHaveTextContent('Needs permission to manage this specification');
    }
  },
};

/** The destructive confirmation of Abandon commit, left open: what abandoning does before it runs. */
export const FailedDocumentCommitAbandon: Story = {
  args: { scenario: 'commit-failed' },
  play: async ({ userEvent }) => {
    const screen = body();
    await userEvent.click(
      await screen.findByRole(
        'button',
        { name: 'More actions for this commit' },
        { timeout: 10000 },
      ),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Abandon commit…' }));
    const dialog = within(await screen.findByRole('alertdialog'));
    await expect(dialog.getByText('Abandon this commit?')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Abandon commit' })).toBeVisible();
  },
};

/** At 375 px the Alert keeps its actions, and the reason code stays on one line. */
export const FailedDocumentCommitNarrow: Story = {
  args: { scenario: 'commit-failed' },
  beforeEach: async () => {
    await (await browserPage()).viewport(375, 812);
  },
  play: async () => {
    await settleViewport(375, 812);
    const screen = body();
    await expect(
      await screen.findByText('A document commit failed', {}, { timeout: 10000 }),
    ).toBeVisible();
    await expect(await screen.findByRole('button', { name: 'Retry commit' })).toBeVisible();
    await expect(screen.getByText('branch-changed')).toBeVisible();
  },
};

export const ReadOnlyTree: Story = {
  args: { scenario: 'read-only' },
  play: async () => {
    await wide();
    const screen = body();
    await screen.findByText(
      'Editing is unavailable: this branch is protected from SpecFlow commits.',
    );
    await expect(screen.getByText('Decisions')).toBeTruthy();
    await expect(screen.queryByRole('button', { name: 'Add a Decisions document' })).toBeNull();
  },
};

/** New document from Expected documents: the type preselected, the name pre-filled; a refusal keeps the dialog. */
export const NewDocument: Story = {
  play: async ({ userEvent }) => {
    await wide();
    const screen = body();
    await userEvent.click(await screen.findByRole('button', { name: 'Add a Decisions document' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New document' }));
    await expect(
      dialog.getByRole('radio', { name: /Decisions/ }).getAttribute('aria-checked'),
    ).toBe('true');
    await expect(dialog.getByText('Suggested by Team feature')).toBeTruthy();
    const name = dialog.getByRole<HTMLInputElement>('textbox', { name: 'Path' });
    await expect(name.value).toBe('decisions.md');
    await userEvent.click(dialog.getByRole('radio', { name: /Note/ }));
    await expect(name.value).toBe('note.md');
    await userEvent.clear(name);
    await userEvent.type(name, 'ux.md');
    await expect(
      dialog.getByText('This path already exists. Choose a different name or folder.'),
    ).toBeTruthy();
    await userEvent.clear(name);
    await userEvent.type(name, 'research/api/meeting-notes');
    await userEvent.click(dialog.getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(calls.addDocuments).toHaveBeenCalledWith(
        expect.objectContaining({
          documents: [{ path: 'research/api/meeting-notes.md', type: 'note', content: '' }],
        }),
      ),
    );
    // The refusal is shown in the dialog; the type and the name are kept.
    await expect(
      await dialog.findByText(/Another change to this specification is in progress/),
    ).toBeTruthy();
    await expect(name.value).toBe('research/api/meeting-notes');
    // Trying again succeeds: the dialog closes and a toast confirms what was added.
    await userEvent.click(dialog.getByRole('button', { name: 'Create' }));
    await expectToast('meeting-notes.md added (Note)');
    await expect(screen.queryByRole('dialog', { name: 'New document' })).toBeNull();
  },
};

/** Assign type from the row menu: the open tab, its draft and the route follow the new id. */
export const AssignTypeFollowsTheId: Story = {
  args: { path: `/specs/${SPEC}/documents/u-notes-meeting` },
  play: async ({ userEvent }) => {
    await wide();
    const screen = body();
    await screen.findByRole('tab', { name: /meeting-2026-10-20/ });
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Actions: meeting-2026-10-20-with-the-identity-team.md',
      }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Assign type' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Assign a type' }));
    await userEvent.click(dialog.getByRole('radio', { name: /Decisions/ }));
    await userEvent.click(dialog.getByRole('button', { name: 'Assign type' }));
    await waitFor(() =>
      expect(calls.operateDocument).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'classify', type: 'decisions' }),
      ),
    );
    // One tab, under its new id, still named after the file.
    await waitFor(() =>
      expect(screen.getAllByRole('tab').map((tab) => tab.id)).toEqual([
        expect.stringContaining('decisions'),
      ]),
    );
    await expect(screen.getByRole('tab', { name: /meeting-2026-10-20/ })).toBeTruthy();
    await expectToast('meeting-2026-10-20-with-the-identity-team.md is now Decisions');
  },
};

/** A read-only tab: one quiet line with the reason and the remedy, no Edit. */
export const ReadOnlyTab: Story = {
  args: { scenario: 'read-only', path: `/specs/${SPEC}/documents/ux` },
  play: async () => {
    await wide();
    const screen = body();
    await screen.findByText(
      'Read-only: this branch is protected from SpecFlow commits. To edit, open the specification in a workspace on an allowed branch.',
    );
    await expect(screen.queryByRole('button', { name: 'Edit document' })).toBeNull();
  },
};

/** An HTML document: a page in an isolated frame, its source on request, and the artifact it is from. */
export const HtmlDocument: Story = {
  args: { scenario: 'html', path: `/specs/${SPEC}/documents/visits` },
  play: async ({ canvasElement, userEvent }) => {
    await wide();
    const screen = body();
    // No Runtime answers a story, so what the frame loads is not a part of this one.
    const frame = await screen.findByTitle('reschedule-a-visit.html');
    await expect(frame).toHaveAttribute('src', `/api/specs/${SPEC}/documents/visits/framed`);
    await expect(frame).toHaveAttribute('sandbox', ARTIFACT_FRAME_SANDBOX);
    await expect(screen.getByRole('link', { name: 'Show in the Session' })).toHaveAttribute(
      'href',
      `/sessions/${ARTIFACT.sessionId}/artifacts/7d1f0f3a-5f0e-4b1c-9c55-0a6f3f1f2b10/2`,
    );
    await expect(screen.queryByRole('button', { name: 'Edit document' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Show source' }));
    await screen.findByText(/<h1>Reschedule a visit<\/h1>/);
    await expect(canvasElement.querySelector('iframe')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show preview' }));
    await waitFor(() => expect(canvasElement.querySelector('iframe')).not.toBeNull());
  },
};

/** A save refused because the file changed on disk: the draft stays, Save waits for a choice. */
export const SaveConflict: Story = {
  args: { scenario: 'conflict', path: `/specs/${SPEC}/documents/ux` },
  play: async ({ userEvent }) => {
    await wide();
    const screen = body();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit document' }));
    const editor = await screen.findByRole('textbox', { name: 'Content of ux.md' });
    await userEvent.click(editor);
    await userEvent.keyboard('{Control>}{End}{/Control} My change.');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = within(await screen.findByRole('alert'));
    await expect(alert.getByText('Not saved: ux.md changed on disk')).toBeTruthy();
    await expect(alert.getByRole('button', { name: 'Copy my version' })).toBeTruthy();
    await expect(alert.getByRole('button', { name: 'Load the version on disk' })).toBeTruthy();
    // Save waits for a choice but keeps the focus of whoever pressed it (aria-disabled).
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await expect(save.disabled).toBe(false);
    await expect(save).toHaveFocus();
    await expect(editor.textContent).toContain('My change.');
    // Load the version on disk asks first, then replaces the draft and ends the conflict.
    await userEvent.click(alert.getByRole('button', { name: 'Load the version on disk' }));
    const confirm = within(
      await screen.findByRole('alertdialog', { name: 'Load the version on disk?' }),
    );
    await userEvent.click(confirm.getByRole('button', { name: 'Discard and load' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Content of ux.md' }).textContent).not.toContain(
        'My change.',
      ),
    );
    await expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  },
};

/** Copy my version: the user's text goes to the clipboard and the version on disk becomes the base. */
export const SaveConflictCopyMyVersion: Story = {
  args: { scenario: 'conflict', path: `/specs/${SPEC}/documents/ux` },
  play: async ({ userEvent }) => {
    await wide();
    const screen = body();
    const copied: string[] = [];
    const clipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => (copied.push(text), Promise.resolve()) },
    });
    try {
      await userEvent.click(await screen.findByRole('button', { name: 'Edit document' }));
      const editor = await screen.findByRole('textbox', { name: 'Content of ux.md' });
      await userEvent.click(editor);
      await userEvent.keyboard('{Control>}{End}{/Control} Mine.');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      const alert = within(await screen.findByRole('alert'));
      await userEvent.click(alert.getByRole('button', { name: 'Copy my version' }));
      await waitFor(() => expect(copied.at(-1)).toContain('Mine.'));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      await expect(
        screen.getByRole('textbox', { name: 'Content of ux.md' }).textContent,
      ).not.toContain('Mine.');
    } finally {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
    }
  },
};

/** Resizes the window and waits until the workspace layout has settled. */
const viewport = (width: number, height = 900) => settleViewport(width, height);

/**
 * Guidance on a wide panel (1920 px window): a third column right of the contents column; the text
 * keeps at least 528 px. It stays a column in edit mode, where the source editor keeps 960 px.
 */
export const GuidanceThreeColumns: Story = {
  args: { path: `/specs/${SPEC}/documents/ux` },
  play: async ({ userEvent }) => {
    await viewport(1920, 1000);
    const screen = body();
    const toggle = await screen.findByRole('button', { name: 'Guidance' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    // The panel has room for three columns once the window has been resized.
    await waitFor(() =>
      expect(document.querySelector('[data-document-preview]')!.clientWidth).toBeGreaterThanOrEqual(
        1280,
      ),
    );
    // The DOM width changes at once, but the preview learns it from its ResizeObserver one frame
    // later and only then reports its room for a guidance column to the session. A click in that
    // frame still sees the narrower room and opens the guidance as a sheet (which the wider panel
    // then ends). Let the measurement land first, as a reader's click always does.
    for (let frame = 0; frame < 3; frame += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }

    await userEvent.click(toggle);
    const column = await screen.findByRole('complementary', { name: 'How to write: UX' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(screen.queryByRole('dialog')).toBeNull();
    await expect(within(column).getByText('How to write UX.')).toBeVisible();
    const contents = screen.getByRole('complementary', {
      name: 'Document contents and properties',
    });
    const group = column.parentElement!;
    const textColumn = group.firstElementChild!.getBoundingClientRect();
    await expect(contents.getBoundingClientRect().right).toBeLessThanOrEqual(
      column.getBoundingClientRect().left,
    );
    await expect(textColumn.width).toBeGreaterThanOrEqual(528);
    // Edit mode keeps the column at the editor's right edge; the editor keeps 960 px.
    await userEvent.click(screen.getByRole('button', { name: 'Edit document' }));
    const editor = await screen.findByRole('textbox', { name: 'Content of ux.md' });
    const edited = await screen.findByRole('complementary', { name: 'How to write: UX' });
    await expect(editor.getBoundingClientRect().right).toBeLessThanOrEqual(
      edited.getBoundingClientRect().left + 1,
    );
    await expect(
      edited.getBoundingClientRect().left - editor.getBoundingClientRect().left,
    ).toBeGreaterThanOrEqual(900);
    await viewport(1440);
  },
};

/**
 * Guidance on a medium panel (1440 px window, 877 px pane): one right-hand slot for the contents or
 * the guidance. Guidance takes the slot and hides the contents; Contents take it back. The text
 * keeps at least 528 px.
 */
export const GuidanceSharedSlotMedium: Story = {
  args: { path: `/specs/${SPEC}/documents/ux` },
  play: async ({ userEvent }) => {
    await viewport(1440);
    const screen = body();
    const guidance = await screen.findByRole('button', { name: 'Guidance' });
    const contents = await screen.findByRole('button', { name: 'Contents' });
    await expect(contents).toHaveAttribute('aria-pressed', 'true');
    await expect(
      screen.getByRole('complementary', { name: 'Document contents and properties' }),
    ).toBeVisible();
    await userEvent.click(guidance);
    const column = await screen.findByRole('complementary', { name: 'How to write: UX' });
    await expect(screen.queryByRole('dialog')).toBeNull();
    await expect(guidance).toHaveAttribute('aria-pressed', 'true');
    await expect(contents).toHaveAttribute('aria-pressed', 'false');
    await expect(
      screen.queryByRole('complementary', { name: 'Document contents and properties' }),
    ).toBeNull();
    await expect(
      column.parentElement!.firstElementChild!.getBoundingClientRect().width,
    ).toBeGreaterThanOrEqual(528);
    await userEvent.click(contents);
    await expect(
      await screen.findByRole('complementary', { name: 'Document contents and properties' }),
    ).toBeVisible();
    await expect(screen.queryByRole('complementary', { name: 'How to write: UX' })).toBeNull();
    await expect(guidance).toHaveAttribute('aria-pressed', 'false');
  },
};

/** Below the contents threshold (1100 px window, pane under 840 px) the guidance is a sheet. */
export const GuidanceSheetBelowTheColumnThreshold: Story = {
  args: { path: `/specs/${SPEC}/documents/ux` },
  play: async ({ userEvent }) => {
    await viewport(1100);
    const screen = body();
    await waitFor(() =>
      expect(document.querySelector('[data-document-preview]')!.clientWidth).toBeLessThan(840),
    );
    const toggle = await screen.findByRole('button', { name: 'Guidance' });
    await userEvent.click(toggle);
    const sheet = within(await screen.findByRole('dialog', { name: 'Guidance' }));
    await expect(sheet.getByText('How to write: UX')).toBeVisible();
    await expect(sheet.getByText('How to write UX.')).toBeVisible();
    await expect(screen.queryByRole('complementary', { name: 'How to write: UX' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(toggle).toHaveFocus());
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await viewport(1440);
  },
};

/** Guidance on a phone: the same sheet, inside the viewport. */
export const GuidanceSheetNarrow: Story = {
  args: { path: `/specs/${SPEC}/documents/ux` },
  beforeEach: async () => {
    await (await browserPage()).viewport(390, 844);
  },
  play: async ({ userEvent, canvasElement }) => {
    await viewport(390, 844);
    const screen = within(canvasElement.ownerDocument.body);
    await screen.findByText('Text of ux.md.');
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Guidance' }));
    const dialog = await screen.findByRole('dialog', { name: 'Guidance' });
    await expect(dialog.getBoundingClientRect().right).toBeLessThanOrEqual(390);
    await expect(within(dialog).getByText('How to write UX.')).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close guidance' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await viewport(1440);
  },
};

/**
 * A very wide panel (2560 px window) centres the text and its contents column: the spare width
 * becomes two equal gutters, never one band on the right; the text keeps its measure.
 */
export const PreviewCentredOnWideScreens: Story = {
  args: { path: `/specs/${SPEC}/documents/ux` },
  play: async () => {
    await viewport(2560, 1200);
    const screen = body();
    const contents = await screen.findByRole('complementary', {
      name: 'Document contents and properties',
    });
    const group = contents.parentElement!;
    // Measured once the window has been resized and the panel has laid out again.
    await waitFor(() => {
      const box = group.getBoundingClientRect();
      const panel = document.querySelector('[data-document-preview]')!.getBoundingClientRect();
      const left = box.left - panel.left;
      const right = panel.right - box.right;
      if (left <= 24 || Math.abs(left - right) > 2) {
        throw new Error(`Gutters are not equal: ${left} px left, ${right} px right`);
      }
    });
    await expect(group.firstElementChild!.getBoundingClientRect().width).toBeLessThanOrEqual(760);
    await viewport(1440);
  },
};

/** A document without a contents column (one heading) is centred the same way on its measure. */
export const PreviewWithoutContentsCentredOnWideScreens: Story = {
  args: { path: `/specs/${SPEC}/documents/ux-2` },
  play: async () => {
    await viewport(2560, 1200);
    const screen = body();
    const heading = await screen.findByRole('heading', { name: 'architecture/login-flow.md' });
    await expect(
      screen.queryByRole('complementary', { name: 'Document contents and properties' }),
    ).toBeNull();
    const measure = heading.closest('[data-document-preview] > * > div')!;
    await waitFor(() => {
      const box = measure.getBoundingClientRect();
      const panel = document.querySelector('[data-document-preview]')!.getBoundingClientRect();
      const left = box.left - panel.left;
      const right = panel.right - box.right;
      if (left <= 24 || Math.abs(left - right) > 2) {
        throw new Error(`Gutters are not equal: ${left} px left, ${right} px right`);
      }
    });
    await expect(measure.getBoundingClientRect().width).toBeLessThanOrEqual(760);
    await viewport(1440);
  },
};

/** A Mermaid fence in the preview is drawn as a diagram, the same as in the documentation reader. */
export const Diagram: Story = {
  args: { path: `/specs/${SPEC}/documents/overview` },
  play: async () => {
    await wide();
    // The overview and the small sequence: both drawn (Mermaid loads on first use; CI is slower).
    await waitFor(() => expect(body().getAllByRole('img', { name: 'Diagram' })).toHaveLength(2), {
      timeout: 12000,
    });
  },
};

/** An image tab: the bytes from the raw route as an image; Download is its only, promoted, action. */
export const ImageTab: Story = {
  args: { path: `/specs/${SPEC}/documents/u-notes-sequence` },
  play: async () => {
    await wide();
    const screen = body();
    const image = await screen.findByRole<HTMLImageElement>('img', { name: 'sequence.png' });
    await expect(image.getAttribute('src')).toBe(
      `/api/specs/${SPEC}/documents/u-notes-sequence/raw?v=1`,
    );
    await expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy();
    await expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  },
};

/** A file that cannot be shown: its facts and one Download in the body (the header keeps it in the menu). */
export const BinaryTab: Story = {
  args: { path: `/specs/${SPEC}/documents/u-notes-token` },
  play: async () => {
    await wide();
    const screen = body();
    await screen.findByText(
      'This file cannot be shown here. Download it to open it in another program.',
    );
    const facts = within(screen.getByLabelText('File information'));
    await expect(facts.getByText('notes/token-sample.bin')).toBeTruthy();
    await expect(facts.getByText('application/octet-stream')).toBeTruthy();
    await expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(1);
  },
};

/** A registry entry whose file is missing: the missing tab explains it and offers Remove registration. */
export const DanglingTab: Story = {
  args: { path: `/specs/${SPEC}/documents/backend` },
  play: async ({ userEvent }) => {
    await wide();
    const screen = body();
    await screen.findByText('backend.md is missing');
    await expect(
      screen.getByText(
        'The specification lists backend.md as a Backend document, but the file is not in the folder. It may have been moved or deleted outside SpecFlow.',
      ),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Remove registration' }));
    const confirm = within(
      await screen.findByRole('alertdialog', { name: 'Remove the registration of backend.md?' }),
    );
    await userEvent.click(confirm.getByRole('button', { name: 'Remove registration' }));
    await expectToast('Registration of backend.md removed');
  },
};

/** Edits ux.md and presses Save; the save is refused with the story's code. */
async function refusedSave(userEvent: {
  click: (element: Element) => Promise<void>;
  keyboard: (text: string) => Promise<void>;
}) {
  await wide();
  const screen = body();
  await userEvent.click(await screen.findByRole('button', { name: 'Edit document' }));
  await userEvent.click(await screen.findByRole('textbox', { name: 'Content of ux.md' }));
  await userEvent.keyboard('{Control>}{End}{/Control} Change.');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  return within(await screen.findByRole('alert'));
}

const refused = (saveRefusal: string) => ({
  scenario: 'states' as const,
  path: `/specs/${SPEC}/documents/ux`,
  saveRefusal,
});

/** The protected branch refuses the save: the reason and the remedy, the draft kept. */
export const SaveRefusedBranchProtected: Story = {
  args: refused('BRANCH_PROTECTED'),
  play: async ({ userEvent }) => {
    const alert = await refusedSave(userEvent);
    await expect(
      alert.getByText('Not saved: this branch is protected from SpecFlow commits.'),
    ).toBeTruthy();
    await expect(
      alert.getByText('To edit, open the specification in a workspace on an allowed branch.'),
    ).toBeTruthy();
  },
};

/** Git cannot take a commit now: what to do, and Try again. */
export const SaveRefusedCommitBlocked: Story = {
  args: refused('COMMIT_BLOCKED'),
  play: async ({ userEvent }) => {
    const alert = await refusedSave(userEvent);
    await expect(alert.getByText('Not saved: Git cannot take a commit right now')).toBeTruthy();
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeTruthy();
  },
};

/** Another change is running: Try again. */
export const SaveRefusedBusy: Story = {
  args: refused('SPEC_BUSY'),
  play: async ({ userEvent }) => {
    const alert = await refusedSave(userEvent);
    await expect(alert.getByText('Not saved: another change is in progress')).toBeTruthy();
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeTruthy();
  },
};

/** The write did not finish (`DOCUMENT_RECOVERY_REQUIRED`): Resume, and editing is locked until then. */
export const SaveRecoveryRequired: Story = {
  args: refused('DOCUMENT_RECOVERY_REQUIRED'),
  play: async ({ userEvent }) => {
    const alert = await refusedSave(userEvent);
    await expect(alert.getByText('The save did not finish')).toBeTruthy();
    await expect(alert.getByRole('button', { name: 'Resume' })).toBeTruthy();
    // Editing is locked until the save is resumed: typing changes nothing.
    const editor = body().getByRole('textbox', { name: 'Content of ux.md' });
    await userEvent.click(editor);
    await userEvent.keyboard('Locked');
    await expect(editor.textContent).not.toContain('Locked');
  },
};

/** The file disappeared: the save says so and the draft is kept. */
export const SaveRefusedFileMissing: Story = {
  args: refused('DOCUMENT_FILE_MISSING'),
  play: async ({ userEvent }) => {
    const alert = await refusedSave(userEvent);
    await expect(alert.getByText('Not saved: the file is missing')).toBeTruthy();
    await expect(body().getByRole('textbox', { name: 'Content of ux.md' }).textContent).toContain(
      'Change.',
    );
  },
};

/** Text above the read limit (the read answers 413) opens as a file with its facts and Download. */
export const TooLargeText: Story = {
  args: { path: `/specs/${SPEC}/documents/huge` },
  play: async () => {
    await wide();
    const screen = body();
    await screen.findByText('This file is too large to show here.');
    // The read would fail the same way again: no Retry.
    await expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    await expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(1);
  },
};

/**
 * A file with unsaved changes disappears from the folder: its missing tab offers Remove
 * registration, and the confirmation says the changes will be lost.
 */
export const DanglingTabWithUnsavedChanges: Story = {
  args: { path: `/specs/${SPEC}/documents/ux` },
  play: async ({ userEvent }) => {
    await wide();
    const screen = body();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit document' }));
    await userEvent.click(await screen.findByRole('textbox', { name: 'Content of ux.md' }));
    await userEvent.keyboard('{Control>}{End}{/Control} Unsaved.');
    control.removeFile('ux');
    await screen.findByText('ux.md is missing');
    await userEvent.click(screen.getByRole('button', { name: 'Remove registration' }));
    const confirm = within(
      await screen.findByRole('alertdialog', { name: 'Remove the registration of ux.md?' }),
    );
    await expect(confirm.getByText('Your unsaved changes to ux.md will be lost.')).toBeTruthy();
    await expect(confirm.getByRole('button', { name: 'Remove and discard changes' })).toBeTruthy();
  },
};

/**
 * Stacked mobile Variant C: 3 independent floating groups on scroll, outline & edit transitions,
 * and clean restoration when returning to desktop split width.
 */
export const MobileVariantCFloatingNavigation: Story = {
  tags: ['contract'],
  args: { scenario: 'long-document', path: `/specs/${SPEC}/documents/ux` },
  beforeEach: async () => {
    await (await browserPage()).viewport(390, 844);
  },
  play: async ({ userEvent, canvasElement }) => {
    await viewport(390, 844);
    const screen = within(canvasElement.ownerDocument.body);
    await screen.findByText('Text of ux.md.');

    // Scroll the mobile workspace surface until the floating header activates.
    const scroller = await waitFor(() => {
      const el = canvasElement.ownerDocument.querySelector<HTMLElement>(
        '[data-workspace-active="true"][data-header-covered] .mobile-workspace-scroll',
      );
      if (!el || el.scrollHeight <= el.clientHeight) {
        throw new Error('Mobile workspace scroller not ready');
      }

      return el;
    });
    scroller.scrollTop = 180;
    scroller.dispatchEvent(new Event('scroll', { bubbles: true }));

    await waitFor(async () => {
      const covered = canvasElement.ownerDocument.querySelector<HTMLElement>(
        '[data-workspace-active="true"][data-header-covered="true"]',
      );
      await expect(covered).toBeTruthy();
      const groups = covered!.querySelectorAll('.mobile-floating-navigation__group');
      await expect(groups.length).toBe(3);
      for (const group of groups) {
        await expect(Math.round(group.getBoundingClientRect().height)).toBe(36);
      }
    });

    // Verify Edit mode mounts cleanly on mobile and can switch back to Preview.
    const floatingNav = canvasElement.ownerDocument.querySelector<HTMLElement>(
      '[data-workspace-active="true"][data-header-covered="true"] > .mobile-floating-navigation',
    )!;
    await userEvent.click(within(floatingNav).getByRole('button', { name: 'Edit document' }));
    await screen.findByRole('textbox', { name: 'Content of ux.md' });
    await userEvent.click(within(floatingNav).getByRole('button', { name: 'Show preview' }));
    await screen.findByText('Text of ux.md.');

    // Transition back to desktop split layout.
    await wide();
    await screen.findByRole('list', { name: 'Specification documents' });
  },
};

/** Full router/workspace integration: recovery is independent of the selected document and tabs. */
export const AuthoringRecoveryAcrossTabs: Story = {
  args: { scenario: 'authoring-recovery', path: `/specs/${SPEC}/documents/ux` },
  beforeEach: async () => {
    await (await browserPage()).viewport(1440, 900);
  },
  play: async ({ userEvent, canvasElement }) => {
    await settleViewport(1440, 900);
    const screen = within(canvasElement.ownerDocument.body);
    calls.operateDocument.mockClear();
    for (const destination of ['unsupported', 'close-tab', 'close-all']) {
      if (destination !== 'unsupported') {
        await userEvent.click(await screen.findByRole('button', { name: /^ux\.md\s*UX/ }));
      }

      const selector = await screen.findByRole('button', {
        name: /^Document status: (Draft|Ready)$/,
      });
      await waitFor(() => expect(selector).toBeEnabled());
      const next = selector.textContent?.includes('Draft') ? 'Ready' : 'Draft';
      selector.focus();
      await userEvent.keyboard('{ArrowDown}');
      await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
      await userEvent.keyboard(next === 'Ready' ? '{End}{Enter}' : '{Home}{Enter}');
      await screen.findByRole('button', { name: 'Check outcome' }, { timeout: 10000 });
      if (destination === 'unsupported') {
        await userEvent.click(screen.getByRole('button', { name: /^huge-log\.md$/ }));
        await expect(screen.queryByRole('button', { name: /^Document status:/ })).toBeNull();
      } else {
        const menus = screen.getAllByRole('button', { name: 'More actions' });
        await userEvent.click(menus[menus.length - 1]!);
        await userEvent.click(
          await screen.findByRole('menuitem', {
            name: destination === 'close-tab' ? 'Close tab' : 'Close all documents',
          }),
        );
      }

      await userEvent.click(await screen.findByRole('button', { name: 'Check outcome' }));
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Check outcome' })).toBeNull(),
      );
      const sent = calls.operateDocument.mock.calls;
      await expect(sent[sent.length - 1]![0]).toEqual(sent[sent.length - 2]![0]);
    }

    await userEvent.click(await screen.findByRole('button', { name: /^ux\.md\s*UX/ }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Document status: Ready' })).toBeEnabled(),
    );
  },
};

export const AuthoringRecoveryFromMobileTree: Story = {
  args: { scenario: 'authoring-recovery', path: `/specs/${SPEC}/documents/ux` },
  globals: { viewport: { value: 'phone390', isRotated: false } },
  beforeEach: async () => {
    await (await browserPage()).viewport(390, 844);
  },
  play: async ({ userEvent, canvasElement }) => {
    await settleViewport(390, 844);
    const screen = within(canvasElement.ownerDocument.body);
    calls.operateDocument.mockClear();
    const selector = await screen.findByRole('button', { name: 'Document status: Draft' });
    await waitFor(() => expect(selector).toBeEnabled());
    await settleViewport(390, 844, () => selector);
    selector.focus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
    await userEvent.keyboard('{End}{Enter}');
    await screen.findByRole('button', { name: 'Check outcome' }, { timeout: 10000 });
    await userEvent.click(screen.getByRole('button', { name: 'Back to Documents' }));
    await screen.findByRole('button', { name: 'Check outcome' }, { timeout: 10000 });
    await userEvent.click(screen.getByRole('button', { name: 'Check outcome' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Check outcome' })).toBeNull());
    await expect(calls.operateDocument.mock.calls[1]![0]).toEqual(
      calls.operateDocument.mock.calls[0]![0],
    );
    await userEvent.click(await screen.findByRole('button', { name: /^ux\.md\s*UX/ }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Document status: Ready' })).toBeEnabled(),
    );
  },
};
