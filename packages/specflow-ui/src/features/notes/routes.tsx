import { useMemo } from 'react';
import { createRoute, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { parseSpecificationCollection } from '../../app/router/search';
import { useSpecificationWorkspace } from '../specs/read-model/useSpecificationWorkspace';
import { specificationRoute } from '../specs/routes';
import type { NoteDialogTask } from './actions/NoteActionDialog';
import { NotesPage } from './page/NotesPage';
import { useAgentNotesMockSource } from './page/NotesSource';
import type { AgentNoteFilter } from './page/noteEntries';

const NO_ENTRIES = [] as const;

function parseNotesSearch(search: Record<string, unknown>) {
  const status = search.status;

  return {
    collection: parseSpecificationCollection(search),
    ...(status === 'done' || status === 'rejected' || status === 'all' ? { status } : {}),
  } as { collection: ReturnType<typeof parseSpecificationCollection>; status?: AgentNoteFilter };
}

/**
 * MOCK (#350 S2): the Notes routes. Like Documents, one pathless layout spans `notes` and
 * `notes/$noteId`, so selecting a note only changes `noteId`. The filter is `status` (absent:
 * Open).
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
  const source = useAgentNotesMockSource();
  const workspace = useSpecificationWorkspace(specId);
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

  return (
    <NotesPage
      key={specId}
      specId={specId}
      entries={source?.entries ?? NO_ENTRIES}
      names={names}
      tasks={tasks}
      filter={filter}
      noteId={noteId}
      initialAction={source?.initialAction}
      showValidation={source?.showValidation}
      specEnded={source?.specEnded}
      loadFailed={source?.loadError}
      // Mock: Retry has nothing to read again; the implementation refetches the S1 list.
      onRetry={() => undefined}
      onFilterChange={(next) =>
        void navigate({
          to: '/specs/$specId/notes',
          params: { specId },
          search: listSearch(next),
          replace: true,
        })
      }
      onOpenNote={(id) =>
        void navigate({
          to: '/specs/$specId/notes/$noteId',
          params: { specId, noteId: id },
          search: listSearch(filter),
        })
      }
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
