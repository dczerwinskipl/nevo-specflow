import { useQuery } from '@tanstack/react-query';
import type { AgentNote } from '@nevo/specflow-contracts/documents';
import { useAppServices } from '../../../app/useAppServices';

export const agentNotesKey = (specId: string) => ['notes', 'list', specId] as const;

const NO_NOTES: readonly AgentNote[] = [];

/**
 * The agent notes of a Specification, oldest first. Agents add them during their Turns, so the list
 * is read again when the window regains focus. A Runtime that cannot answer shows no notes: notes
 * never block or explain anything on the Overview.
 */
export function useAgentNotes(specId: string) {
  const { agentNotesApi } = useAppServices();
  const query = useQuery({
    queryKey: agentNotesKey(specId),
    queryFn: ({ signal }) => agentNotesApi.list(specId, signal),
    retry: false,
    refetchOnWindowFocus: true,
  });

  return { ...query, notes: query.data?.notes ?? NO_NOTES, total: query.data?.total ?? 0 };
}
