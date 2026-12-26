import { SharedResourceError, overlaps, type ClaimSource } from '../durable';
import { listCloseJournals } from './journal/store';
import { resourcesForClosePlan, type CloseJournal } from './model';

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

      if (record.stage === 'completed' || record.stage === 'archived-linked-awaiting-integration') {
        continue;
      }

      if (overlaps(requested, record.plan.resources)) {
        throw new SharedResourceError(
          'RESOURCE_CONFLICT',
          'Unfinished Close reserves a conflicting checkout/ref; inspect or recover it.',
          { kind: 'close', operationId: record.plan.operationId },
        );
      }
    }
  },
};
