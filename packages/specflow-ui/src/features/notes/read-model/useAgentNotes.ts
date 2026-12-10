import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { AgentNote } from '@nevo/specflow-contracts/documents';
import type { AgentNoteListResponse } from '@nevo/specflow-contracts/notes';
import { useAppServices } from '../../../app/useAppServices';

export const agentNotesKey = (specId: string) => ['notes', 'list', specId] as const;

const NO_NOTES: readonly AgentNote[] = [];

/** The notes themselves: the Overview does not show their lifecycle state yet. */
const notesOf = (response: AgentNoteListResponse) => ({
  notes: response.notes.map((entry) => entry.note),
  total: response.total,
});

/**
 * Reads a Specification's notes again where they are shown: the open Overview's refresh
 * (`useSpecificationOverviewRefresh`) calls it with the workspace, so a note an agent just recorded
 * shows with the Task it changed.
 */
export function invalidateAgentNotes(queryClient: QueryClient, specId: string) {
  return queryClient.invalidateQueries({
    queryKey: agentNotesKey(specId),
    exact: true,
    refetchType: 'active',
  });
}

/**
 * The agent notes of a Specification, oldest first. Agents add them during their Turns, so the list
 * is read again when the window regains focus and with the open Overview's refresh. A Runtime that cannot answer shows no notes: notes
 * never block or explain anything on the Overview.
 */
export function useAgentNotes(specId: string) {
  const { agentNotesApi } = useAppServices();
  const query = useQuery({
    queryKey: agentNotesKey(specId),
    queryFn: ({ signal }) => agentNotesApi.list(specId, signal),
    select: notesOf,
    retry: false,
    refetchOnWindowFocus: true,
  });

  return { ...query, notes: query.data?.notes ?? NO_NOTES, total: query.data?.total ?? 0 };
}
