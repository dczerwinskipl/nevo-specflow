import { useEffect, useEffectEvent } from 'react';
import { createRoute, useRouterState } from '@tanstack/react-router';
import { AppWorkspaceProvider, useSecondaryNavigation } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { SpecificationAggregatePage, useCommitHistoryPanelChoice } from '../specs';
import { specificationRoute } from '../specs/routes';
import { parseSpecificationCollection } from '../../app/router/search';

import { BranchUpdatePanel } from './branch-update/BranchUpdatePanel';
import type { OpenBranchCommitChanges } from './branch-update/CommitHistory';
import {
  CommitHistoryLinksProvider,
  useCommitHistoryPanel,
} from './branch-update/CommitHistoryPanel';
import { useBranchUpdateStatus, useMergeWorkingTree } from './branch-update/queries';
import { changesStack } from './changes/changesStack';
import { CiView } from './change-requests/CiView';
import { CreatePullRequest } from './change-requests/create/CreatePullRequest';
import { useCreatePullRequest } from './change-requests/create/useCreatePullRequest';
import { PullRequestsSection } from './change-requests/PullRequestsSection';
import { useCiPage } from './change-requests/useCiPage';
import { usePullRequests } from './change-requests/usePullRequests';
import { useCheckoutGitState } from './read-model';
import { useRemoteState } from './remote/queries';
import { useRepositoryRemote } from './remote/useRepositoryRemote';
import { ChangesView } from './views/ChangesView';
import { integrationBranchOf, liveCurrentBranch } from './views/currentBranch';
import { RepositoryView } from './views/RepositoryView';
import { checkoutWorkingTree } from './views/checkoutWorkingTree';
import type { SpecificationWorkspaceData } from '../specs/read-model';

function parseChangesSource(source: unknown): 'base' | 'uncommitted' | 'mr' {
  return source === 'mr' || source === 'uncommitted' ? source : 'base';
}

export const repositoryRoute = createRoute({
  getParentRoute: () => specificationRoute,
  path: 'repository',
  validateSearch: (search: Record<string, unknown>) => ({
    collection: parseSpecificationCollection(search),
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
  const panelChoice = useCommitHistoryPanelChoice(specId);

  return (
    <AppWorkspaceProvider scopeKey={specId}>
      <CommitHistoryLinksProvider
        value={{
          panelChoice,
          onOpenTask: (taskSpecId, taskId) =>
            void navigate({
              to: '/specs/$specId/tasks/$taskId',
              params: { specId: taskSpecId, taskId },
              search: { collection },
            }),
        }}
      >
        {/* Keyed: another Specification starts from its own panel default, as the Overview does. */}
        <RepositoryPage key={specId} specId={specId} />
      </CommitHistoryLinksProvider>
    </AppWorkspaceProvider>
  );
}

/** The Repository page with its commit history behind the header's history control. */
function RepositoryPage({ specId }: { readonly specId: string }) {
  const { t } = useTranslation();
  const history = useCommitHistoryPanel(specId);

  return (
    <SpecificationAggregatePage
      specId={specId}
      title={t('specification.repositoryHeading')}
      section="repository"
      // The screen reads its own Git sources (the branch update status, the checkout's Git state,
      // the history): a workspace without a repository projection (the Engine) does not gate it.
      sectionGate={false}
      loadingShape="summary"
      headerActions={() => [history.action]}
      secondary={history.secondary}
    >
      {(data) => <RepositoryScreen specId={specId} data={data} />}
    </SpecificationAggregatePage>
  );
}

/** The Repository screen's content with the branch update (#264). */
function RepositoryScreen({
  specId,
  data,
}: {
  readonly specId: string;
  readonly data: SpecificationWorkspaceData;
}) {
  const { collection } = repositoryRoute.useSearch();
  const navigate = repositoryRoute.useNavigate();
  const secondaryNavigation = useSecondaryNavigation();
  // Only where the Changes page has a source (the repository projection), as in the navigation.
  const goToChanges =
    data.hasGit === false
      ? undefined
      : (source: 'base' | 'uncommitted') =>
          void navigate({
            to: '/specs/$specId/changes',
            params: { specId },
            search: { collection, source },
          });
  // Current Git facts come from reads this screen makes anyway, never from the registration.
  const status = useBranchUpdateStatus(specId).data;
  const git = useCheckoutGitState(specId).state;
  const currentBranch = liveCurrentBranch(status, git);
  const onOpenSession = (sessionId: string) =>
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId },
      search: { collection },
    });
  const onViewChanges = goToChanges ? () => goToChanges('uncommitted') : undefined;
  const onOpenDocuments = () =>
    void navigate({ to: '/specs/$specId/documents', params: { specId }, search: { collection } });
  // Over the history, as a commit's changes: Back or Close returns to it.
  const onOpenComparison: OpenBranchCommitChanges = (target) =>
    void secondaryNavigation.open(changesStack, target);
  const remote = useRepositoryRemote(specId, {
    onOpenSession,
    onViewChanges,
    onOpenDocuments,
    onOpenComparison,
  });
  const pullRequests = usePullRequests(specId);
  const creation = useCreatePullRequest(specId, {
    onOpenPullRequest: (number) =>
      void navigate({
        to: '/specs/$specId/ci',
        params: { specId },
        search: { collection, number },
      }),
  });
  const createRequested = useRouterState({
    select: (state) => state.location.state.specflowCreateChangeRequest === true,
  });
  const openRequested = useEffectEvent(() => {
    creation.open();
    // Without `state` the entry forgets the request: a reload or Back does not open it again.
    void navigate({ to: '.', search: true, replace: true });
  });
  useEffect(() => {
    if (createRequested) {
      openRequested();
    }
  }, [createRequested]);
  const updateRequested = useRouterState({
    select: (state) => state.location.state.specflowUpdateBranch === true,
  });
  const integrationBranch = integrationBranchOf(status) ?? remote?.integrationBranch;
  const workingTree = useMergeWorkingTree(specId) ?? checkoutWorkingTree(git);

  return (
    <>
      <CreatePullRequest
        specId={specId}
        creation={creation}
        uncommitted={
          git && { paths: git.files.map(({ path }) => path), complete: !git.incompleteCause }
        }
      />
      <RepositoryView
        showHeading={false}
        repoContext={data.repoContext}
        {...(data.checkout ? { checkout: data.checkout } : {})}
        {...(currentBranch ? { currentBranch } : {})}
        {...(integrationBranch ? { integrationBranch } : {})}
        remote={remote?.label}
        remoteSection={remote?.section}
        pullRequests={
          pullRequests ? (
            <PullRequestsSection
              specId={specId}
              collection={collection}
              pullRequests={pullRequests}
              onCreate={creation.open}
            />
          ) : undefined
        }
        attention={remote?.panel}
        onGoToChanges={goToChanges ? () => goToChanges('base') : undefined}
        branchStatus={(heading) => (
          <BranchUpdatePanel
            key={specId}
            heading={heading}
            specId={specId}
            sessions={data.sessions.map((session) => ({
              id: session.id,
              title: session.title,
              providerId: session.providerId,
              modelId: session.modelId,
              effort: session.effort,
              status: session.navigationStatus,
              lastActivityAt: session.lastActivityAt,
            }))}
            onOpenSession={onOpenSession}
            onViewChanges={onViewChanges}
            onOpenDocuments={onOpenDocuments}
            onOpenComparison={onOpenComparison}
            remote={remote?.branchUpdate}
            updateRequested={updateRequested}
            // Without `state` the entry forgets the request: a reload or Back does not open it again.
            onUpdateAnswered={() => void navigate({ to: '.', search: true, replace: true })}
          />
        )}
        {...(workingTree ? { workingTree } : {})}
      />
    </>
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
