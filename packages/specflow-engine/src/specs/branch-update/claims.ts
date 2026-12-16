import {
  SharedResourceError,
  overlaps,
  type ClaimSelf,
  type ClaimSource,
  type MutationResource,
} from '../durable/claims';
import { listBranchUpdateJournals } from './journal-store';
import {
  BRANCH_UPDATE_STAGE_FACTS,
  currentResolver,
  resourcesForBranchUpdate,
  type BranchUpdateJournal,
} from './model';

/**
 * The branch update journals as a claim source (#264): while an update has not settled it holds its
 * checkout and branch exclusively and its Specifications, so an agent Turn or attempt in the
 * checkout, a Close, a Create, a document change, a manual commit, a workflow write of an occupant
 * and another update are refused. One exemption (owner decision Q0, §8.1): while the update waits in
 * `conflicts`, an agent Turn bound to this very operation (`branchUpdateOperationId`) whose Session
 * is the operation's current resolver. A Session id alone never grants the checkout.
 */

/** The Turn a host is about to admit, as its durable intent names it. */
export interface BranchUpdateTurnBinding {
  /** The `branchUpdateOperationId` of the Turn's intent. */
  readonly operationId: string;
  /** The Session the Turn runs in (the intent's `ownerId`). */
  readonly sessionId: string;
}

/**
 * Whether the open update `journal` admits the agent Turn `binding`: the Turn names this operation,
 * the update waits in `conflicts` and the Turn's Session is its current resolver. Pure.
 */
export function branchUpdateAdmitsTurn(
  journal: Pick<BranchUpdateJournal, 'operationId' | 'stage' | 'resolvers'>,
  binding: BranchUpdateTurnBinding | undefined,
): boolean {
  return (
    binding !== undefined &&
    journal.stage === 'conflicts' &&
    binding.operationId === journal.operationId &&
    currentResolver(journal)?.sessionId === binding.sessionId
  );
}

/** The conflict rule of branch update journals for the shared claim check. Pure. */
export function assertBranchUpdateClaimsAvailable(
  records: readonly BranchUpdateJournal[],
  requested: readonly MutationResource[],
  self: ClaimSelf | undefined,
): void {
  for (const record of records) {
    if (!BRANCH_UPDATE_STAGE_FACTS[record.stage].holdsClaim) {
      continue;
    }

    if (self?.kind === 'branch-update' && self.operationId === record.operationId) {
      continue;
    }

    if (self?.kind === 'external' && branchUpdateAdmitsTurn(record, self.branchUpdate)) {
      continue;
    }

    if (overlaps(requested, resourcesForBranchUpdate(record.plan))) {
      throw new SharedResourceError(
        'RESOURCE_CONFLICT',
        record.stage === 'conflicts'
          ? 'A branch update of this checkout waits for its conflicts to be resolved: ' +
              'only its resolver Session works here until it is continued or aborted.'
          : record.stage === 'recovery-required'
            ? 'A branch update of this checkout stopped and needs a check: recover it first.'
            : 'A branch update of this checkout is in progress; retry when it has finished.',
        { kind: 'branch-update', operationId: record.operationId },
      );
    }
  }
}

export const branchUpdateClaims: ClaimSource<BranchUpdateJournal> = {
  list: (context) => listBranchUpdateJournals(context),
  assertAvailable: assertBranchUpdateClaimsAvailable,
};
