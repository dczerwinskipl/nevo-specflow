import type { SpecFlowEngine } from '../../../application';
import { mergeConflictRefusal } from '../admission/refusals';
import { prepareCloseGitIntegration } from '../git/preparation';
import {
  proveAlreadyIntegratedClose,
  proveExternallyMergedClose,
  publishCloseGitFastForward,
  publishDivergentCloseCandidate,
  reconcileCloseGitPublication,
  requireVerifiedCloseIntegration,
} from '../git/publication';
import { prepareDivergentCloseCandidate } from '../git/scratch';
import { CloseOperationError, type CloseJournal } from '../model';
import { rebindVerifiedClose } from './rebind';
import type { HeldClose } from './release';

/**
 * Shared Close integration progression. The caller owns archive admission, the release of a
 * refused operation and the removal of the worktree; this function owns only integration
 * preparation/publication and the verified rebind. A merge conflict is a refusal.
 *
 * An uncertain published Git effect is intentionally NOT replayed here. `held` follows every finished
 * step, also when a later one fails.
 */
export async function advanceCloseIntegration(
  engine: SpecFlowEngine,
  held: HeldClose,
): Promise<CloseJournal> {
  const { operationId } = held.journal.plan;

  // An earlier call ended around its merge: prove what Git did.
  if (held.journal.stage === 'integration-publish-initiated') {
    held.journal = await reconcileCloseGitPublication(engine, operationId, true);
  }

  if (
    held.journal.stage === 'reserved' &&
    (held.journal.plan.kind === 'worktree-close' || held.journal.plan.kind === 'workspace-close')
  ) {
    held.journal = await prepareCloseGitIntegration(engine, operationId);
  }

  if (held.journal.stage === 'integration-preparation-initiated') {
    // Finish after external merge (#157) is person-initiated, never inferred from
    // `relationship === 'divergent'`: it proves content-equivalence instead of switching on the
    // true, ancestry-derived relationship, so a real merge the person actually wants is never
    // silently skipped.
    if (held.journal.plan.finishAfterExternalMerge === true) {
      held.journal = await proveExternallyMergedClose(engine, operationId);
    } else {
      switch (held.journal.integration?.relationship) {
        case 'already-integrated':
          held.journal = await proveAlreadyIntegratedClose(engine, operationId);
          break;
        case 'fast-forward':
          held.journal = await publishCloseGitFastForward(engine, operationId);
          break;
        case 'divergent':
          held.journal = await prepareDivergentCloseCandidate(engine, operationId);
          break;
        default:
          throw new CloseOperationError(
            'CLOSE_RECOVERY_REQUIRED',
            'Integration relationship is missing or unverified.',
          );
      }
    }
  }

  if (held.journal.stage === 'integration-scratch-candidate') {
    held.journal = await publishDivergentCloseCandidate(engine, operationId);
  }

  // The preview predicts the conflict; this one was missed by it (a Git older than 2.38).
  if (held.journal.stage === 'integration-scratch-conflict') {
    throw mergeConflictRefusal(
      held.journal.scratch?.conflictPaths ?? [],
      held.journal.plan.targetBranch ?? 'the target branch',
    );
  }

  if (held.journal.stage === 'integration-verified') {
    await requireVerifiedCloseIntegration(engine, operationId);
    held.journal = await rebindVerifiedClose(engine, operationId);
  }

  return held.journal;
}
