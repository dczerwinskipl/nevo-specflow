import { useQuery, type QueryClient } from '@tanstack/react-query';
import type {
  AgentNoteCounts,
  AgentNoteEntry,
  AgentNoteListResponse,
} from '@nevo/specflow-contracts/notes';
import { useAppServices } from '../../../app/useAppServices';

export const agentNotesKey = (specId: string) => ['notes', 'list', specId] as const;

const NO_ENTRIES: readonly AgentNoteEntry[] = [];
const NO_FILES: NonNullable<AgentNoteListResponse['unreadable']> = [];
const NO_COUNTS: AgentNoteCounts = {
  open: 0,
  done: 0,
  rejected: 0,
  outside: 0,
  attention: 0,
  planned: 0,
};

/**
 * Reads a Specification's notes again where they are shown: the open Overview's and the open Notes
 * page's refresh (`useSpecificationOverviewRefresh`, `useNotesPageRefresh`) call it with the
 * workspace, so a note an agent just recorded or resolved shows with the Task it changed; an owner's
 * change calls it when it settles.
 */
export function invalidateAgentNotes(queryClient: QueryClient, specId: string) {
  return queryClient.invalidateQueries({
    queryKey: agentNotesKey(specId),
    exact: true,
    refetchType: 'active',
  });
}

/**
 * Every agent note of a Specification with its state and history (one list read, all statuses),
 * and the counts by effective status. The Notes page and the Overview preview share it: the page
 * filters and orders it, the preview picks three. Agents record and change notes during their
 * Turns, so the list is read again when the window regains focus and with the refresh of the open
 * Overview or Notes page (every 10 s while visible); the query itself has no interval.
 */
export function useAgentNotes(specId: string, enabled = true) {
  const { agentNotesApi } = useAppServices();
  const query = useQuery({
    queryKey: agentNotesKey(specId),
    queryFn: ({ signal }) => agentNotesApi.list(specId, signal),
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
  });

  return {
    ...query,
    entries: query.data?.notes ?? NO_ENTRIES,
    counts: query.data?.counts ?? NO_COUNTS,
    /** The note files that do not read back: their notes are in neither. */
    unreadable: query.data?.unreadable ?? NO_FILES,
  };
}
