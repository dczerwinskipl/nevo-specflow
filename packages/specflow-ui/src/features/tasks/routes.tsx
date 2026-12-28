import { createRoute, useRouter, useRouterState } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { SpecificationAggregatePage } from '../specs';
import { specificationRoute } from '../specs/routes';
import { parseSpecificationCollection } from '../../app/router/search';
import {
  backByHistory,
  specificationParentTarget,
  taskBackParent,
} from '../../app/navigation/backParent';
import { WorkspaceVisitScroll } from '../../app/navigation/WorkspaceVisitScroll';
import { productIcons } from '../../shared/product-icons';
import { useSpecificationTask } from './useSpecificationTask';
import { SpecificationTaskPage } from './pages/SpecificationTaskPage';
import { TasksScreen } from './list/TasksScreen';

const GROUP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * The Tasks page search (routing contract: router-owned, validated, absence is the default):
 * `blocking=specification` keeps only the Tasks blocking the Specification (never an id list; the
 * Runtime resolves them when read), `group` lists one group only (the Overview's "N more in
 * <group>"). The two filters never combine: `blocking` wins. Any other value is dropped.
 */
export function validateTasksSearch(search: Record<string, unknown>): {
  collection: 'current' | 'archive';
  blocking?: 'specification';
  group?: string;
} {
  return {
    collection: parseSpecificationCollection(search),
    ...(search.blocking === 'specification' ? { blocking: 'specification' as const } : {}),
    ...(search.blocking !== 'specification' &&
    typeof search.group === 'string' &&
    GROUP_ID.test(search.group)
      ? { group: search.group }
      : {}),
  };
}

export const specificationTasksRoute = createRoute({
  getParentRoute: () => specificationRoute,
  path: 'tasks',
  validateSearch: validateTasksSearch,
  component: SpecificationTasksRouteScreen,
});

export const specificationTaskRoute = createRoute({
  getParentRoute: () => specificationRoute,
  path: 'tasks/$taskId',
  validateSearch: (search: Record<string, unknown>) => ({
    collection: parseSpecificationCollection(search),
  }),
  component: SpecificationTaskRouteScreen,
});

function SpecificationTasksRouteScreen() {
  const { t } = useTranslation();
  const { specId } = specificationTasksRoute.useParams();
  const { collection, blocking, group } = specificationTasksRoute.useSearch();
  const navigate = specificationTasksRoute.useNavigate();
  const router = useRouter();
  const fullTaskHref = (taskId: string) =>
    `/specs/${encodeURIComponent(specId)}/tasks/${encodeURIComponent(taskId)}?collection=${collection}`;

  return (
    <SpecificationAggregatePage
      specId={specId}
      title={t('specification.viewTasks')}
      icon={productIcons.task.collection}
      section="tasks"
    >
      {(data) => (
        <>
          <WorkspaceVisitScroll key={specId} id="specification-tasks" />
          <TasksScreen
            key={specId}
            specId={specId}
            collection={collection}
            data={data}
            blocking={blocking === 'specification'}
            {...(group ? { group } : {})}
            fullTaskHref={fullTaskHref}
            onOpenTask={(taskId) =>
              void navigate({
                to: '/specs/$specId/tasks/$taskId',
                params: { specId, taskId },
                search: { collection },
                // The Task's Back steps back to this visit, its filter included (spec §5.7).
                state: {
                  specflowTaskReturnTo: 'tasks',
                  specflowTaskReturnIndex: router.state.location.state.__TSR_index,
                },
              })
            }
            onOpenNote={(noteId) =>
              void navigate({
                to: '/specs/$specId/notes/$noteId',
                params: { specId, noteId },
                search: { collection },
              })
            }
            // Clearing the filter replaces the entry Review tasks or "N more" pushed.
            onClearFilter={() => void navigate({ search: { collection }, replace: true })}
          />
        </>
      )}
    </SpecificationAggregatePage>
  );
}

function SpecificationTaskRouteScreen() {
  const { specId, taskId } = specificationTaskRoute.useParams();
  const { collection } = specificationTaskRoute.useSearch();
  const { services } = specificationTaskRoute.useRouteContext();
  const navigate = specificationTaskRoute.useNavigate();
  const router = useRouter();
  const taskState = useSpecificationTask(specId, taskId, services.taskApi);
  // The Task's parent is where it was opened from: the Overview or the Tasks page (this visit's
  // router state), else the Tasks page, a deep link included.
  const parent = taskBackParent(
    useRouterState({ select: (state) => state.location.state.specflowTaskReturnTo }),
  );
  // Back steps back when the previous entry is that visit (the Overview returns at its scroll with
  // focus on its title, the Tasks page with its filter), also after a reload; otherwise it
  // navigates to the parent, unfiltered (a deep link, a later push such as another Task).
  const onBack = () => {
    const state = router.state.location.state;
    if (
      backByHistory({
        parentIndex: state.specflowTaskReturnIndex,
        currentIndex: state.__TSR_index,
      })
    ) {
      router.history.back();

      return;
    }

    void navigate({
      ...specificationParentTarget(parent, specId, collection),
      ...(parent === 'overview' ? { state: { specflowFocusTitle: true } } : {}),
    });
  };

  return (
    <SpecificationTaskPage
      specId={specId}
      taskId={taskId}
      taskState={taskState}
      parent={parent}
      onBack={onBack}
    />
  );
}

export const taskAppRoutes = [specificationTasksRoute, specificationTaskRoute] as const;
