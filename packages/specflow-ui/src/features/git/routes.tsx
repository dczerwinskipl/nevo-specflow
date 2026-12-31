import { useMemo } from 'react';
import { Navigate, Outlet, createRoute, redirect, useRouterState } from '@tanstack/react-router';
import {
  AppContent,
  AppWorkspace,
  AppWorkspaceBody,
  AppWorkspaceProvider,
  WorkspaceHeader,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { SpecificationAggregatePage } from '../specs';
import { specificationRoute } from '../specs/routes';
import { appRoute } from '../../app/router/root';
import { parseSpecificationCollection } from '../../app/router/search';

import { CommitHistoryLinksProvider } from './branch-update/CommitHistoryPanel';
import { CheckDetails } from './change-requests/CheckDetails';
import { CiLoading } from './change-requests/CiLoading';
import { CiView } from './change-requests/CiView';
import { useCheckSelection } from './change-requests/useCheckSelection';
import { useCiPage } from './change-requests/useCiPage';
import { CHECK_DETAILS } from './change-requests/pageTexts';
import {
  AllBranchesPage,
  BranchPageLoading,
  OnceRead,
  ProjectBranchPage,
  ProjectRepositoryFrame,
  ProjectRepositoryPage,
  ProjectRepositoryProvider,
  pageOfSpecification,
  useBranchEntries,
  useProjectRepositoryState,
  type ShownRepository,
} from './project';
import { useRemoteState } from './remote/queries';
import {
  DetailBody,
  DetailHeader,
  FileReviewProvider,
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
import { useSpecificationWorkspace } from '../specs/read-model';
import { useMessage } from '../../i18n/message';

const formerSources = { base: 'branch', uncommitted: 'uncommitted', mr: 'pull' } as const;

function parseChangesSource(source: unknown): keyof typeof formerSources {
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

/**
 * The addresses of the former Changes page, kept for saved links: each of its sources is a choice
 * on the Repository page.
 */
export const changesRoute = createRoute({
  getParentRoute: () => specificationRoute,
  path: 'changes',
  validateSearch: (search: Record<string, unknown>) => ({
    collection: parseSpecificationCollection(search),
    source: parseChangesSource(search.source),
  }),
  beforeLoad: ({ params, search }) =>
    redirect({
      to: '/specs/$specId/repository',
      params: { specId: params.specId },
      search: { collection: search.collection, show: formerSources[search.source] },
      replace: true,
    }),
});

/** The router reads a number or `true` from an address as such. */
const textOf = (value: unknown): string | undefined => {
  const text = typeof value === 'number' || typeof value === 'boolean' ? String(value) : value;

  return typeof text === 'string' && text !== '' ? text : undefined;
};

/**
 * One pull request of the Specification's branch with its checks; `number` names which, and `check`
 * the one whose details are open.
 */
export const ciRoute = createRoute({
  getParentRoute: () => specificationRoute,
  path: 'ci',
  validateSearch: (
    search: Record<string, unknown>,
  ): { collection: 'current' | 'archive'; number?: number; check?: string } => {
    const number = Number(search.number);
    const check = textOf(search.check);

    return {
      collection: parseSpecificationCollection(search),
      ...(Number.isInteger(number) && number > 0 ? { number } : {}),
      ...(check === undefined ? {} : { check }),
    };
  },
  component: CiRouteScreen,
});

function RepositoryRouteScreen() {
  const { specId } = repositoryRoute.useParams();
  const { collection } = repositoryRoute.useSearch();
  const navigate = repositoryRoute.useNavigate();
  const { data } = useSpecificationWorkspace(specId);
  if (data?.hasCheckout === false) {
    // It has no branch to show, as after a Close that removed the worktree.
    return <Navigate to="/specs/$specId" params={{ specId }} search={{ collection }} replace />;
  }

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
    onOpenOverview: () =>
      void navigate({ to: '/specs/$specId', params: { specId }, search: { collection } }),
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
    <FileReviewProvider page={page} selection={selection}>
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
            <AppWorkspace.Secondary header={<DetailHeader of={specId} shown={shown} />}>
              <DetailBody
                of={specId}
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
    </FileReviewProvider>
  );
}

function CiRouteScreen() {
  const { specId } = ciRoute.useParams();

  // As the Branch page: on a phone Back returns from the details of a check to the page.
  return (
    <AppWorkspaceProvider browserHistory scopeKey={specId}>
      <CiPage key={specId} specId={specId} />
    </AppWorkspaceProvider>
  );
}

/** The chosen pull request, and beside it the check that was opened. */
function CiPage({ specId }: { readonly specId: string }) {
  const { t } = useTranslation();
  const say = useMessage();
  const { collection, number, check } = ciRoute.useSearch();
  const navigate = ciRoute.useNavigate();
  const { content, facts, read, refresh, refreshing } = useCiPage(specId, number);
  const branch = useRemoteState(specId)?.branch;
  // In the entry's state, as the operations of the Branch page (`useAskedOperation`).
  const isMergeAsked = useRouterState({
    select: ({ location: { state } }) => state.specflowMergeChangeRequest === true,
  });
  const openBranch = (
    selection: SelectionSearch = {},
    state: { specflowUpdateBranch?: true; specflowCreateChangeRequest?: true } = {},
  ) =>
    void navigate({
      to: '/specs/$specId/repository',
      params: { specId },
      search: { collection, ...selection },
      state,
    });
  const shown = content.kind === 'change-request' ? content : undefined;
  const { choice, isSplit, close } = useCheckSelection(
    { specId, number: shown?.selected.number },
    check,
    (next) =>
      void navigate({
        search: {
          collection,
          ...(number === undefined ? {} : { number }),
          ...(next === undefined ? {} : { check: next }),
        },
        replace: true,
        resetScroll: false,
      }),
  );

  return (
    <SpecificationAggregatePage
      specId={specId}
      title={t('specification.viewCi')}
      view="ci"
      loading={<CiLoading />}
      fills
      secondary={
        isSplit && shown && check !== undefined ? (
          <AppWorkspace.Secondary
            open
            onOpenChange={close}
            header={<WorkspaceHeader headingLevel={2} title={say(CHECK_DETAILS.title)} />}
          >
            <AppContent className="w-full">
              <AppWorkspaceBody padding="none" scroll="area">
                <CheckDetails
                  key={check}
                  checks={shown.checks}
                  checkKey={check}
                  read={{
                    readAt: shown.readAt,
                    isOld: shown.failure !== undefined || shown.unread,
                  }}
                  awaited={facts?.awaitedCi?.isOfCi ? facts.awaitedCi.text : undefined}
                />
              </AppWorkspaceBody>
            </AppContent>
          </AppWorkspace.Secondary>
        ) : null
      }
    >
      {() => (
        <CiView
          specId={specId}
          content={content}
          facts={facts}
          read={read}
          branch={branch}
          onSelect={(next) =>
            void navigate({ search: { collection, number: next }, replace: true })
          }
          onRefresh={refresh}
          refreshing={refreshing}
          links={{
            onOpenBranch: () => openBranch(),
            onOpenChanges: (of) => openBranch(selectionSearch({ show: 'pull', item: String(of) })),
            onUpdateBranch: () => openBranch({}, { specflowUpdateBranch: true }),
          }}
          onCreate={() => openBranch({}, { specflowCreateChangeRequest: true })}
          checkChoice={choice}
          asked={{
            isAsked: isMergeAsked,
            onAnswered: () => void navigate({ to: '.', search: true, replace: true }),
          }}
        />
      )}
    </SpecificationAggregatePage>
  );
}

/**
 * The Repository of the whole project (`/repository`), not the Branch page of a Specification. One
 * pathless layout holds what its screens read, so opening the list of all branches reads nothing.
 */
const projectRepositoryLayoutRoute = createRoute({
  getParentRoute: () => appRoute,
  id: 'project-repository-layout',
  component: () => (
    <ProjectRepositoryProvider>
      <Outlet />
    </ProjectRepositoryProvider>
  ),
});

export const projectRepositoryRoute = createRoute({
  getParentRoute: () => projectRepositoryLayoutRoute,
  path: '/repository',
  validateSearch: ({ show }: Record<string, unknown>): { show?: 'unpushed' } =>
    show === 'unpushed' ? { show } : {},
  component: ProjectRepositoryRouteScreen,
});

export const projectBranchesRoute = createRoute({
  getParentRoute: () => projectRepositoryLayoutRoute,
  // The slash makes it the index: without it the route of one branch takes this address too.
  path: '/repository/branches/',
  // What is searched for.
  validateSearch: ({ q }: Record<string, unknown>): { q?: string } => {
    const search = textOf(q);

    return search === undefined ? {} : { q: search };
  },
  component: ProjectBranchesRouteScreen,
});

/** A branch by its name, which can hold slashes. */
export const projectBranchRoute = createRoute({
  getParentRoute: () => projectRepositoryLayoutRoute,
  path: '/repository/branches/$',
  validateSearch: (search: Record<string, unknown>): SelectionSearch => parseSelection(search),
  component: ProjectBranchRouteScreen,
});

function ProjectRepositoryRouteScreen() {
  const state = useProjectRepositoryState();
  const isOpen = projectRepositoryRoute.useSearch().show === 'unpushed';
  const navigate = projectRepositoryRoute.useNavigate();

  return (
    <OnceRead
      state={state}
      inFrame={(content, kind) => (
        <ProjectRepositoryFrame screen="repository" isEmpty={kind === 'empty'}>
          {content}
        </ProjectRepositoryFrame>
      )}
    >
      {(page) => (
        <ProjectRepositoryFrame screen="repository">
          <ProjectRepositoryPage
            page={page}
            isOpen={isOpen}
            onToggle={() =>
              void navigate({
                search: isOpen ? {} : { show: 'unpushed' },
                replace: true,
                resetScroll: false,
              })
            }
          />
        </ProjectRepositoryFrame>
      )}
    </OnceRead>
  );
}

function ProjectBranchesRouteScreen() {
  const state = useProjectRepositoryState();
  const { q: search = '' } = projectBranchesRoute.useSearch();
  const navigate = projectBranchesRoute.useNavigate();

  return (
    <OnceRead
      state={state}
      inFrame={(content, kind) => (
        <ProjectRepositoryFrame screen="branches" isEmpty={kind === 'empty'}>
          {content}
        </ProjectRepositoryFrame>
      )}
    >
      {(page) => (
        <ProjectRepositoryFrame screen="branches">
          <AllBranchesPage
            page={page}
            search={search}
            onSearch={(q) =>
              // The state is the way back.
              void navigate({
                search: q === '' ? {} : { q },
                state: true,
                replace: true,
                resetScroll: false,
              })
            }
          />
        </ProjectRepositoryFrame>
      )}
    </OnceRead>
  );
}

function ProjectBranchRouteScreen() {
  const state = useProjectRepositoryState();
  const { _splat: branch = '' } = projectBranchRoute.useParams();
  const of = useMemo(() => ({ branch }), [branch]);
  if (branch === '') {
    return <Navigate to="/repository/branches" replace />;
  }

  // Keyed and `browserHistory` as the Branch page of a Specification.
  return (
    <AppWorkspaceProvider key={branch} browserHistory scopeKey={`branch:${branch}`}>
      <OnceRead
        state={state}
        inFrame={(content, kind) =>
          kind === 'loading' ? (
            <BranchPageLoading of={of} />
          ) : (
            <ProjectRepositoryFrame screen="branch" isEmpty={kind === 'empty'}>
              {content}
            </ProjectRepositoryFrame>
          )
        }
      >
        {(project) => <ListedBranchPage of={of} project={project} />}
      </OnceRead>
    </AppWorkspaceProvider>
  );
}

/** With what the project knows of the branch: the one of an active Specification has its page there. */
function ListedBranchPage({
  of,
  project,
}: {
  readonly of: { readonly branch: string };
  readonly project: ShownRepository;
}) {
  const navigate = projectBranchRoute.useNavigate();
  const inAddress = parseSelection(projectBranchRoute.useSearch());
  const entry = useBranchEntries(project).find(({ branch }) => branch.name === of.branch);
  const { integration, remote } = project.repository;

  return entry?.specId !== undefined ? (
    <Navigate {...pageOfSpecification(entry.specId)} replace />
  ) : (
    <ProjectBranchPage
      of={of}
      entry={entry}
      isIntegration={integration?.branch === of.branch}
      remote={remote?.name}
      inAddress={inAddress}
      onSelect={(selection) =>
        // The state is the way back.
        void navigate({
          search: selectionSearch(selection),
          state: true,
          replace: true,
          resetScroll: false,
        })
      }
    />
  );
}

/** Of the project, beside the routes of a Specification. */
export const projectRepositoryAppRoutes = [
  projectRepositoryLayoutRoute.addChildren([
    projectRepositoryRoute,
    projectBranchesRoute,
    projectBranchRoute,
  ]),
] as const;

export const gitAppRoutes = [repositoryRoute, changesRoute, ciRoute] as const;
