import { SharedResourceError, overlaps, type ClaimSource } from '../durable';
import { listCloseJournals } from './journal/store';
import {
  isCloseEffective,
  isFollowUpPending,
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

/**
 * After the merge only the worktree that is still to be removed, and its branch; with them the main
 * folder and the integration branch while a Close through a change request moves them.
 */
function claimedResources({ plan, stage, request }: CloseJournal): readonly string[] {
  if (!isCloseEffective(stage)) {
    return plan.resources;
  }

  if (!isFollowUpPending(stage) || plan.gitOff) {
    return [];
  }

  return [
    ...checkoutAndBranch(plan.source.workspaceId, plan.source.branch),
    ...(request?.level && plan.targetBranch !== undefined
      ? checkoutAndBranch(request.level.workspaceId, plan.targetBranch)
      : []),
  ];
}

const checkoutAndBranch = (workspaceId: string, branch: string): readonly string[] => [
  'checkout:' + workspaceId,
  'ref:refs/heads/' + branch.toLowerCase(),
];
