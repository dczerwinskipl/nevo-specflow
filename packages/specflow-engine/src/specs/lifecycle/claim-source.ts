import { SharedResourceError, overlaps, type ClaimSource } from '../durable';
import { listCloseJournals } from './journal/store';
import {
  isCleanupPending,
  isCloseEffective,
  resourcesForClosePlan,
  type CloseJournal,
} from './model';

export const closeClaims: ClaimSource<CloseJournal> = {
  list: listCloseJournals,
  assertAvailable(records, requested, self) {
    for (const record of records) {
      if (
        record.plan.resources.join('\0') !==
        resourcesForClosePlan(record.plan, record.projectId).join('\0')
      ) {
        throw new SharedResourceError(
          'RESOURCE_JOURNAL_CORRUPT',
          'Close journal resource inventory is inconsistent.',
        );
      }

      if (self?.kind === 'close' && self.operationId === record.plan.operationId) {
        continue;
      }

      if (overlaps(requested, claimedResources(record))) {
        throw new SharedResourceError(
          'RESOURCE_CONFLICT',
          'Unfinished Close reserves a conflicting checkout/ref; inspect or recover it.',
          { kind: 'close', operationId: record.plan.operationId },
        );
      }
    }
  },
};

/** After the merge only the worktree that is still to be removed, and its branch. */
function claimedResources({ plan, stage }: CloseJournal): readonly string[] {
  if (!isCloseEffective(stage)) {
    return plan.resources;
  }

  return isCleanupPending(stage) && !plan.gitOff
    ? ['checkout:' + plan.source.workspaceId, 'ref:refs/heads/' + plan.source.branch.toLowerCase()]
    : [];
}
