import { useMemo } from 'react';
import { createRoute, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { parseSpecificationCollection } from '../../app/router/search';
import { useSpecificationWorkspace } from '../specs/read-model/useSpecificationWorkspace';
import { specificationRoute } from '../specs/routes';
import { useSpecificationActions } from '../tasks/read-model';
import type { NoteDialogTask } from './actions/NoteActionDialog';
import { NotesPage } from './page/NotesPage';
import type { AgentNoteFilter } from './page/noteEntries';
import { useNotesPageRefresh } from './page/useNotesPageRefresh';
import { useAgentNotes } from './read-model';
import { checkoutBusyOf, returnBlockOf } from './decisions/decisionRequests';

function parseNotesSearch(search: Record<string, unknown>) {
  const status = search.status;

  return {
    collection: parseSpecificationCollection(search),
    ...(status === 'done' || status === 'rejected' || status === 'all' ? { status } : {}),
  } as { collection: ReturnType<typeof parseSpecificationCollection>; status?: AgentNoteFilter };
}

/**
 * The Notes routes. Like Documents, one pathless layout spans `notes` and `notes/$noteId`, so
 * selecting a note only changes `noteId` and the page keeps its state (an open dialog, the list's
 * scroll). The filter is `status` (absent: Open).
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
  const search: { collection?: string; status?: AgentNoteFilter } = useSearch({ strict: false });
  const navigate = useNavigate();
  const notes = useAgentNotes(specId);
  useNotesPageRefresh(specId);
  const workspace = useSpecificationWorkspace(specId);
  // The workflow's position says whether the Specification has ended (completed or abandoned):
  // then no note can be changed, and the page says so instead of offering the actions.
  const workflow = useSpecificationActions(specId);
  const specEnded = workflow.data?.position.kind === 'terminal';
  // Decision requests (#328 S2): who carries out a decision and the checkpoints, what holds the
  // checkout now and why a return cannot be decided: all from the Specification's projection.
  const decisions = workflow.data?.decisions;
  const busy = checkoutBusyOf(workflow.data);
  const returnBlock = returnBlockOf(workflow.data);
  const filter = search.status ?? 'open';
  const collection: 'archive' | 'current' = search.collection === 'archive' ? 'archive' : 'current';
  const tasks = useMemo<NoteDialogTask[]>(
    () =>
      (workspace.data?.taskGroups ?? []).flatMap((group) =>
        group.tasks.map((task) => ({
          id: task.id,
          title: task.title,
          cancelled: task.statusId === 'cancelled',
        })),
      ),
    [workspace.data],
  );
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
  const listSearch = (
    status: AgentNoteFilter,
  ): { collection: typeof collection; status?: AgentNoteFilter } => ({
    collection,
    ...(status === 'open' ? {} : { status }),
  });
  const openNote = (id: string, replace = false) =>
    void navigate({
      to: '/specs/$specId/notes/$noteId',
      params: { specId, noteId: id },
      search: listSearch(filter),
      replace,
    });

  return (
    <NotesPage
      key={specId}
      specId={specId}
      entries={notes.entries}
      counts={notes.counts}
      names={names}
      tasks={tasks}
      filter={filter}
      noteId={noteId}
      specEnded={specEnded}
      loading={notes.isPending}
      // A failed background read keeps the notes already shown (the next read replaces them).
      loadFailed={notes.isError && notes.data === undefined}
      onRetry={() => void notes.refetch()}
      {...(decisions ? { decisions } : {})}
      {...(busy ? { busy } : {})}
      {...(returnBlock ? { returnBlock } : {})}
      onNewSession={() =>
        void navigate({
          to: '/specs/$specId/sessions/new',
          params: { specId },
          search: { collection } as never,
        })
      }
      onFilterChange={(next) =>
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
          search: listSearch(filter),
        })
      }
    />
  );
}
