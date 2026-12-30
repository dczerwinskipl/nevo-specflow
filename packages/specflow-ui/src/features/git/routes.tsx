import { createRoute, useRouterState } from '@tanstack/react-router';
import { AppWorkspace, AppWorkspaceProvider } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { SpecificationAggregatePage } from '../specs';
import { specificationRoute } from '../specs/routes';
import { parseSpecificationCollection } from '../../app/router/search';

import { CommitHistoryLinksProvider } from './branch-update/CommitHistoryPanel';
import { CiView } from './change-requests/CiView';
import { useCiPage } from './change-requests/useCiPage';
import { useRemoteState } from './remote/queries';
import {
  DetailBody,
  DetailHeader,
  RepositoryContent,
  RepositoryListBeside,
  SectionsLoading,
  parseSelection,
  selectionSearch,
  useRepositoryPage,
  useRepositorySelection,
  type AskedOperation,
  type RepositoryLinks,
  type Selection,
  type SelectionSearch,
} from './repository';
import { ChangesView } from './views/ChangesView';
import { useSpecificationWorkspace } from '../specs/read-model';

function parseChangesSource(source: unknown): 'base' | 'uncommitted' | 'mr' {
  return source === 'mr' || source === 'uncommitted' ? source : 'base';
}

export const repositoryRoute = createRoute({
  getParentRoute: () => specificationRoute,
  path: 'repository',
  validateSearch: (
    search: Record<string, unknown>,
  ): SelectionSearch & { collection: 'current' | 'archive' } => ({
    collection: parseSpecificationCollection(search),
    ...parseSelection(search),
  }),
  component: RepositoryRouteScreen,
});

export const changesRoute = createRoute({
  getParentRoute: () => specificationRoute,
  path: 'changes',
  validateSearch: (search: Record<string, unknown>) => ({
    collection: parseSpecificationCollection(search),
    source: parseChangesSource(search.source),
  }),
  component: ChangesRouteScreen,
});

/** One pull request of the Specification's branch with its checks; `number` names which. */
export const ciRoute = createRoute({
  getParentRoute: () => specificationRoute,
  path: 'ci',
  validateSearch: (
    search: Record<string, unknown>,
  ): { collection: 'current' | 'archive'; number?: number } => {
    const number = Number(search.number);

    return {
      collection: parseSpecificationCollection(search),
      ...(Number.isInteger(number) && number > 0 ? { number } : {}),
    };
  },
  component: CiRouteScreen,
});

function RepositoryRouteScreen() {
  const { specId } = repositoryRoute.useParams();
  const { collection } = repositoryRoute.useSearch();
  const navigate = repositoryRoute.useNavigate();

  // `browserHistory`: on a phone Back (also Android's) returns from the changes to the list or page
  // they were opened from, before it leaves the page.
  return (
    <AppWorkspaceProvider browserHistory scopeKey={specId}>
      <CommitHistoryLinksProvider
        value={{
          onOpenTask: (taskSpecId, taskId) =>
            void navigate({
              to: '/specs/$specId/tasks/$taskId',
              params: { specId: taskSpecId, taskId },
              search: { collection },
            }),
        }}
      >
        {/* Keyed: another Specification starts with nothing chosen and nothing asked. */}
        <RepositoryPage key={specId} specId={specId} />
      </CommitHistoryLinksProvider>
    </AppWorkspaceProvider>
  );
}

/** An operation the CI/CD page asked for: in the entry's state, so a reload does not ask again. */
function useAskedOperation(): AskedOperation {
  const navigate = repositoryRoute.useNavigate();
  const operation = useRouterState({
    select: ({ location: { state } }) =>
      state.specflowUpdateBranch
        ? ('update' as const)
        : state.specflowCreateChangeRequest
          ? ('create' as const)
          : undefined,
  });

  return {
    operation,
    // Without `state` the entry forgets the request.
    onAnswered: () => void navigate({ to: '.', search: true, replace: true }),
  };
}

/** Where the Repository page leads to, and how its choice stands in the address. */
function useRepositoryNavigation(specId: string) {
  const { collection } = repositoryRoute.useSearch();
  const navigate = repositoryRoute.useNavigate();
  const links: RepositoryLinks = {
    onOpenSession: (sessionId) =>
      void navigate({
        to: '/sessions/$sessionId',
        params: { sessionId },
        search: { collection },
      }),
    onOpenDocuments: () =>
      void navigate({ to: '/specs/$specId/documents', params: { specId }, search: { collection } }),
    onOpenPullRequest: (number) =>
      void navigate({
        to: '/specs/$specId/ci',
        params: { specId },
        search: { collection, number },
      }),
  };

  return {
    links,
    onSelect: (selection: Selection) =>
      void navigate({
        search: { collection, ...selectionSearch(selection) },
        replace: true,
        resetScroll: false,
      }),
  };
}

/** The Repository page: what waits on the branch, and beside it the changes of what is chosen. */
function RepositoryPage({ specId }: { readonly specId: string }) {
  const { t } = useTranslation();
  const { data } = useSpecificationWorkspace(specId);
  const { links, onSelect } = useRepositoryNavigation(specId);
  const page = useRepositoryPage(specId, {
    sessions: (data?.sessions ?? []).map((session) => ({
      id: session.id,
      title: session.title,
      providerId: session.providerId,
      modelId: session.modelId,
      effort: session.effort,
      status: session.navigationStatus,
      lastActivityAt: session.lastActivityAt,
    })),
    links,
    asked: useAskedOperation(),
    onShow: onSelect,
  });
  const selection = useRepositorySelection(
    page.model,
    page,
    parseSelection(repositoryRoute.useSearch()),
    onSelect,
  );
  const { shown, openKey, list, isSplit, pageWidth } = selection;

  return (
    <SpecificationAggregatePage
      specId={specId}
      title={t('specification.repositoryHeading')}
      section="repository"
      // The screen reads its own Git sources (the branch update status, the checkout's Git state,
      // the history): a workspace without a repository projection (the Engine) does not gate it.
      sectionGate={false}
      loading={<SectionsLoading />}
      pane={{
        width: pageWidth,
        contentKey: list && !list.isBeside ? list.name : 'page',
        ...(list?.isBeside
          ? { beside: <RepositoryListBeside page={page} selection={selection} /> }
          : {}),
      }}
      secondary={
        isSplit ? (
          <AppWorkspace.Secondary header={<DetailHeader specId={specId} shown={shown} />}>
            <DetailBody
              specId={specId}
              shown={shown}
              openKey={openKey}
              onMovedBranch={page.readAgain}
            />
          </AppWorkspace.Secondary>
        ) : null
      }
    >
      {({ title, repoContext, checkout }) => (
        <RepositoryContent
          page={page}
          selection={selection}
          registered={{ repositoryName: repoContext?.repositoryName, checkout }}
          title={title}
        />
      )}
    </SpecificationAggregatePage>
  );
}

function CiRouteScreen() {
  const { specId } = ciRoute.useParams();
  const { t } = useTranslation();

  return (
    <SpecificationAggregatePage
      specId={specId}
      title={t('specification.viewCi')}
      view="ci"
      loadingShape="summary"
    >
      {() => <CiScreen key={specId} specId={specId} />}
    </SpecificationAggregatePage>
  );
}

function CiScreen({ specId }: { readonly specId: string }) {
  const { collection, number } = ciRoute.useSearch();
  const navigate = ciRoute.useNavigate();
  const { content, read, refresh, refreshing } = useCiPage(specId, number);
  const outgoing = useRemoteState(specId)?.branch?.outgoing;
  const openRepository = (
    state: { specflowUpdateBranch?: true; specflowCreateChangeRequest?: true } = {},
  ) =>
    void navigate({
      to: '/specs/$specId/repository',
      params: { specId },
      search: { collection },
      state,
    });

  return (
    <CiView
      specId={specId}
      content={content}
      read={read}
      outgoing={outgoing}
      onSelect={(next) => void navigate({ search: { collection, number: next }, replace: true })}
      onRefresh={refresh}
      refreshing={refreshing}
      onOpenRepository={() => openRepository()}
      onUpdateBranch={() => openRepository({ specflowUpdateBranch: true })}
      onCreate={() => openRepository({ specflowCreateChangeRequest: true })}
    />
  );
}

function ChangesRouteScreen() {
  const { specId } = changesRoute.useParams();
  const { source, collection } = changesRoute.useSearch();
  const navigate = changesRoute.useNavigate();
  const { t } = useTranslation();

  return (
    <SpecificationAggregatePage
      specId={specId}
      title={t('specification.changesHeading')}
      section="changes"
      loadingShape="summary"
    >
      {(data) => (
        <ChangesView
          showHeading={false}
          changes={data.changes}
          currentSource={source}
          onSourceChange={(nextSource) => {
            void navigate({ search: { collection, source: nextSource } });
          }}
        />
      )}
    </SpecificationAggregatePage>
  );
}

export const gitAppRoutes = [repositoryRoute, changesRoute, ciRoute] as const;
