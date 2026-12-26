import type { SpecFlowEngine } from '../../../application';
import { mergeConflictRefusal } from '../admission/refusals';
import { prepareCloseGitIntegration } from '../git/preparation';
import {
  proveAlreadyIntegratedClose,
  proveExternallyMergedClose,
  publishCloseGitFastForward,
  publishDivergentCloseCandidate,
  requireVerifiedCloseIntegration,
} from '../git/publication';
import { prepareDivergentCloseCandidate } from '../git/scratch';
import { CloseOperationError, type CloseJournal } from '../model';
import { disposeReboundWorktree, rebindVerifiedClose } from '../worktree-disposal';

/**
 * Shared Close integration progression. The caller owns archive admission, the release of a
 * refused operation and terminal business verification; this function owns only integration
 * preparation/publication and verified rebind/disposal. A merge conflict is a refusal.
 *
 * An uncertain published Git effect is intentionally NOT replayed here.
 */
export async function advanceCloseIntegration(
  engine: SpecFlowEngine,
  initial: CloseJournal,
): Promise<CloseJournal> {
  let journal = initial;
  const operationId = journal.plan.operationId;

  if (
    journal.stage === 'reserved' &&
    (journal.plan.kind === 'worktree-close' || journal.plan.kind === 'workspace-close')
  ) {
    journal = await prepareCloseGitIntegration(engine, operationId);
  }

  if (journal.stage === 'integration-preparation-initiated') {
    // Finish after external merge (#157) is person-initiated, never inferred from
    // `relationship === 'divergent'`: it proves content-equivalence instead of switching on the
    // true, ancestry-derived relationship, so a real merge the person actually wants is never
    // silently skipped.
    if (journal.plan.finishAfterExternalMerge === true) {
      journal = await proveExternallyMergedClose(engine, operationId);
    } else {
      switch (journal.integration?.relationship) {
        case 'already-integrated':
          journal = await proveAlreadyIntegratedClose(engine, operationId);
          break;
        case 'fast-forward':
          journal = await publishCloseGitFastForward(engine, operationId);
          break;
        case 'divergent':
          journal = await prepareDivergentCloseCandidate(engine, operationId);
          break;
        default:
          throw new CloseOperationError(
            'CLOSE_RECOVERY_REQUIRED',
            'Integration relationship is missing or unverified.',
          );
      }
    }
  }

  if (journal.stage === 'integration-scratch-candidate') {
    journal = await publishDivergentCloseCandidate(engine, operationId);
  }

  // The preview predicts the conflict; this one was missed by it (a Git older than 2.38).
  if (journal.stage === 'integration-scratch-conflict') {
    throw mergeConflictRefusal(
      journal.scratch?.conflictPaths ?? [],
      journal.plan.targetBranch ?? 'the target branch',
    );
  }

  if (journal.stage === 'integration-verified') {
    await requireVerifiedCloseIntegration(engine, operationId);
    journal = await rebindVerifiedClose(engine, operationId);
  }

  if (journal.stage === 'binding-rebound') {
    journal = await disposeReboundWorktree(engine, operationId);
  }

  return journal;
}
