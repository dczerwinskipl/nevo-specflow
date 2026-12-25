import { useQueryClient } from '@tanstack/react-query';
import { invalidateAgentNotes } from '../../../notes/read-model';
import { invalidateSpecificationWorkspace } from '../../../specs/read-model';
import { specificationActionsKey } from '../../read-model';
import { usePolling } from '../agent/usePolling';
import { automationKeys } from '../automation/useAutomation';

/** How often an open Overview reads its workspace and its workflow again. */
export const OVERVIEW_REFRESH_MS = 10_000;

/**
 * Keeps an open Specification Overview current without a reload: every 10 s while the page is
 * visible it reads again the workspace (NOW's Task progress, its work groups and their attention rows)
 * and the Specification's workflow projection and history (its Now), its agent notes, and the state
 * of automation (somebody else may switch it on or continue it). It always runs, not only
 * while an agent works: an attempt is started, continued, taken over or finished by the owner on
 * another device or page, and an agent finishes or moves the step by itself, so no state of this
 * page says that nothing will change (dogfood round 5, D2). Each read lands in place, without a
 * loading state.
 */
export function useSpecificationOverviewRefresh(specId: string) {
  const queryClient = useQueryClient();
  usePolling(
    true,
    () =>
      Promise.all([
        invalidateSpecificationWorkspace(queryClient, specId),
        invalidateAgentNotes(queryClient, specId),
        queryClient.invalidateQueries({ queryKey: specificationActionsKey(specId), exact: true }),
        queryClient.invalidateQueries({ queryKey: ['workflow', 'history', specId] }),
        queryClient.invalidateQueries({ queryKey: automationKeys.state(specId), exact: true }),
      ]),
    OVERVIEW_REFRESH_MS,
  );
}
