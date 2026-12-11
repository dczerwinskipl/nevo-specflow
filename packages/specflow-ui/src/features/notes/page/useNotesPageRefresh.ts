import { useQueryClient } from '@tanstack/react-query';
import { invalidateSpecificationWorkspace } from '../../specs/read-model';
import { usePolling } from '../../tasks/execution/agent/usePolling';
import { OVERVIEW_REFRESH_MS } from '../../tasks/execution/specification/useSpecificationOverviewRefresh';
import { specificationActionsKey } from '../../tasks/read-model';
import { invalidateAgentNotes } from '../read-model';

/**
 * Keeps an open Notes page current while agents work, as the open Overview is: on the Overview's
 * cadence, only while the page is visible, it reads again the notes and what the page names with them
 * (the workspace's Tasks and Sessions, the workflow's position for an ended Specification). Each read
 * lands in place: the selected note, the list's scroll and an open dialog with what was typed stay.
 */
export function useNotesPageRefresh(specId: string) {
  const queryClient = useQueryClient();
  usePolling(
    true,
    () =>
      Promise.all([
        invalidateAgentNotes(queryClient, specId),
        invalidateSpecificationWorkspace(queryClient, specId),
        queryClient.invalidateQueries({ queryKey: specificationActionsKey(specId), exact: true }),
      ]),
    OVERVIEW_REFRESH_MS,
  );
}
