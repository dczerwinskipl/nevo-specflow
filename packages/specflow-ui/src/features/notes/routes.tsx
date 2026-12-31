import { useEffect, useMemo } from 'react';
import {
  createRoute,
  useNavigate,
  useParams,
  useRouterState,
  useSearch,
} from '@tanstack/react-router';
import { parseSpecificationCollection } from '../../app/router/search';
import { isLastingCause, unreadableCauseOf } from '../../shared/unreadable/unreadable';
import { useSpecificationWorkspace } from '../specs/read-model/useSpecificationWorkspace';
import { specificationRoute } from '../specs/routes';
import { tasksStepOf } from '../tasks/execution/decisions/useCreateTasks';
import { useSpecificationActions } from '../tasks/read-model';
import type { NoteDialogTask } from './actions/NoteActionDialog';
import { NotesPage } from './page/NotesPage';
import { NOTES_VIEWS, type NotesView } from './page/noteEntries';
import { useNotesPageRefresh } from './page/useNotesPageRefresh';
import { useAgentNotes } from './read-model';
import { checkoutBusyOf, returnBlockOf } from './decisions/decisionRequests';

interface NotesSearch {
  collection: ReturnType<typeof parseSpecificationCollection>;
  show?: NotesView;
}

/** `show`; a link of before it named a status, and the closed ones are in All. */
function parseNotesSearch(search: Record<string, unknown>): NotesSearch {
  const named =
    NOTES_VIEWS.find((view) => view === search.show) ??
    (['done', 'rejected', 'all'].includes(String(search.status)) ? 'all' : undefined);

  return {
    collection: parseSpecificationCollection(search),
    ...(named ? { show: named } : {}),
  };
}

/**
 * The Notes routes. Like Documents, one pathless layout spans `notes` and `notes/$noteId`, so
 * selecting a note only changes `noteId` and the page keeps its state (an open dialog, the list's
 * scroll). The list is `show` (absent: Needs attention, or All once the Specification has ended).
 */
export const notesLayoutRoute = createRoute({
  getParentRoute: () => specificationRoute,
  id: 'notes-layout',
  component: NotesLayout,
});
export const notesRoute = createRoute({
  getParentRoute: () => notesLayoutRoute,
  path: 'notes',
  validateSearch: parseNotesSearch,
});
export const noteRoute = createRoute({
  getParentRoute: () => notesLayoutRoute,
  path: 'notes/$noteId',
  validateSearch: parseNotesSearch,
});
export const notesAppRoutes = [notesLayoutRoute.addChildren([notesRoute, noteRoute])] as const;

function NotesLayout() {
  const { specId, noteId } = useParams({
    strict: false,
    select: (params) => ({ specId: params.specId ?? '', noteId: params.noteId }),
  });
  const search: { collection?: string; show?: NotesView } = useSearch({ strict: false });
  const navigate = useNavigate();
  // Opened from Now with a dialog: once, so a reload or a Back to this entry shows the note alone.
  const opening = useRouterState({
    select: (state) => state.location.state.specflowNoteAction,
  });
  useEffect(() => {
    if (opening) {
      void navigate({ to: '.', search: true, replace: true, state: {} });
    }
  }, [navigate, opening]);
  const notes = useAgentNotes(specId);
  useNotesPageRefresh(specId);
  const workspace = useSpecificationWorkspace(specId);
  const specificationCause = unreadableCauseOf(workspace.error);
  // The workflow's position says whether the Specification has ended (completed or abandoned):
  // then no note can be changed, and the page says so instead of offering the actions.
  const workflow = useSpecificationActions(specId);
  const specEnded = workflow.data?.position.kind === 'terminal';
  // Decision requests (#328 S2): the checkpoints a decision may return to, what holds the
  // checkout now and why a return cannot be decided: all from the Specification's projection.
  const decisions = workflow.data?.decisions;
  const busy = checkoutBusyOf(workflow.data);
  const returnBlock = returnBlockOf(workflow.data);
  const tasksStep = tasksStepOf(workflow.data);
  const defaultView: NotesView = specEnded ? 'all' : 'attention';
  const view = search.show ?? defaultView;
  const collection: 'archive' | 'current' = search.collection === 'archive' ? 'archive' : 'current';
  const tasks = useMemo<NoteDialogTask[]>(
    () =>
      (workspace.data?.taskGroups ?? []).flatMap((group) =>
        group.tasks.map((task) => ({
          id: task.id,
          title: task.title,
          cancelled: task.statusId === 'cancelled',
          finished: task.statusId === 'completed' || task.statusId === 'abandoned',
        })),
      ),
    [workspace.data],
  );
  // The Specification's workflow items come with its Tasks section.
  const workflowItems = workspace.data?.featureAttention?.tasks;
  const holdsCompletion =
    workflowItems?.state === 'available' &&
    workflowItems.items.some((item) => item.code === 'notes-open');
  const names = useMemo(
    () => ({
      taskTitles: new Map(tasks.map((task): [string, string] => [task.id, task.title])),
      sessionTitles: new Map(
        (workspace.data?.sessions ?? []).map((session): [string, string] => [
          session.id,
          session.title,
        ]),
      ),
    }),
    [tasks, workspace.data],
  );
  const listSearch = (next: NotesView): NotesSearch => ({
    collection,
    ...(next === defaultView ? {} : { show: next }),
  });
  const openNote = (id: string, replace = false) =>
    void navigate({
      to: '/specs/$specId/notes/$noteId',
      params: { specId, noteId: id },
      search: listSearch(view),
      replace,
    });

  return (
    <NotesPage
      key={specId}
      specId={specId}
      entries={notes.entries}
      names={names}
      tasks={tasks}
      holdsCompletion={holdsCompletion}
      view={view}
      noteId={noteId}
      specEnded={specEnded}
      unreadable={notes.unreadable}
      loading={notes.isPending}
      // A failed background read keeps the notes already shown (the next read replaces them).
      loadFailed={notes.isError && notes.data === undefined}
      {...(isLastingCause(specificationCause) ? { loadFailedCause: specificationCause } : {})}
      onRetry={() => void notes.refetch()}
      {...(decisions ? { decisions } : {})}
      {...(busy ? { busy } : {})}
      {...(returnBlock ? { returnBlock } : {})}
      {...(tasksStep ? { tasksStep } : {})}
      {...(opening ? { opening } : {})}
      onViewChange={(next) =>
        void navigate({
          to: '/specs/$specId/notes',
          params: { specId },
          search: listSearch(next),
          replace: true,
        })
      }
      onOpenNote={(id) => openNote(id)}
      onKeepNote={(id) => {
        if (id !== noteId) {
          openNote(id, true);
        }
      }}
      onBackToList={() =>
        void navigate({
          to: '/specs/$specId/notes',
          params: { specId },
          search: listSearch(view),
        })
      }
    />
  );
}
