import { createRoute } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { SpecificationAggregatePage } from '../specs';
import { specificationRoute } from '../specs/routes';
import { parseSpecificationCollection } from '../../app/router/search';

import { BranchUpdatePanel } from './branch-update/BranchUpdatePanel';
import { useCommitHistorySection } from './branch-update/CommitHistory';
import { useMergeWorkingTree } from './branch-update/queries';
import { ChangesView } from './views/ChangesView';
import { RepositoryView } from './views/RepositoryView';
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

function RepositoryRouteScreen() {
  const { specId } = repositoryRoute.useParams();
  const { t } = useTranslation();

  return (
    <SpecificationAggregatePage
      specId={specId}
      title={t('specification.repositoryHeading')}
      section="repository"
      loadingShape="summary"
    >
      {(data) => <RepositoryScreen specId={specId} data={data} />}
    </SpecificationAggregatePage>
  );
}

/** The Repository screen with the branch update (#264) and the branch's commit history. */
function RepositoryScreen({
  specId,
  data,
}: {
  readonly specId: string;
  readonly data: SpecificationWorkspaceData;
}) {
  const { collection } = repositoryRoute.useSearch();
  const navigate = repositoryRoute.useNavigate();
  const goToChanges = (source: 'base' | 'uncommitted') =>
    void navigate({
      to: '/specs/$specId/changes',
      params: { specId },
      search: { collection, source },
    });
  const tasks = data.taskGroups.flatMap((group) => group.tasks);
  const workingTree = useMergeWorkingTree(specId);
  const history = useCommitHistorySection({
    specId,
    taskTitle: (taskId) => tasks.find((task) => task.id === taskId)?.title,
    sessionTitle: (sessionId) => data.sessions.find((session) => session.id === sessionId)?.title,
    onOpenTask: (taskSpecId, taskId) =>
      void navigate({
        to: '/specs/$specId/tasks/$taskId',
        params: { specId: taskSpecId, taskId },
        search: { collection },
      }),
  });

  return (
    <RepositoryView
      showHeading={false}
      repoContext={data.repoContext}
      onGoToChanges={() => goToChanges('base')}
      branchStatus={
        <BranchUpdatePanel
          key={specId}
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
          onOpenSession={(sessionId) =>
            void navigate({
              to: '/sessions/$sessionId',
              params: { sessionId },
              search: { collection },
            })
          }
          onViewChanges={() => goToChanges('uncommitted')}
          onOpenDocuments={() =>
            void navigate({
              to: '/specs/$specId/documents',
              params: { specId },
              search: { collection },
            })
          }
        />
      }
      {...(workingTree ? { workingTree } : {})}
      {...(history ? { history } : {})}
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

export const gitAppRoutes = [repositoryRoute, changesRoute] as const;
