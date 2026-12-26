import { activeAttempt } from '@nevo/workflow';

import { WorkflowError } from '../../errors';
import { assertOwner } from '../../operations/actors';
import { isoNow, loadSubject } from '../../operations/loaded-execution';
import {
  planReturn,
  readReturnNotes,
  withReturnCommitted,
  type ReturnToStepInput,
  type ReturnToStepResult,
} from '../../operations/return';
import { agentAttemptBindingOf, type WorkflowSubject } from '../../state/model';
import { ownOperationIds } from '../../state/store';
import type { AgentAttemptDependencies } from '../dependencies';
import {
  isAttemptJournalSettled,
  type AgentAttemptJournal,
  type AgentReturnRequest,
} from '../journal/model';
import { leaveTaskChangeAsNote } from '../task-change/leave-note';
import { admitUnderOwnTurn, currentTurnClaim, isUnsettled } from './claim';
import { serializeSettling, settleOwnerOutcome } from './settle';
import { assertNotInterrupted } from '../interruption/lock-out';

/**
 * What the owner's Return did:
 *
 * - `returned`: the run moved back now (no agent attempt was active, or its Turn's claim was
 *   settled);
 * - `return-requested`: an agent attempt's Turn may still run (its claim is unsettled, D19): the
 *   return is recorded on the attempt and applied by its finalize once the Turn is proven stopped.
 *   The caller stops the Turn (`sessionId`, `turnId`); the step stays where it is until then.
 */
export type OwnerReturnResult =
  | ({ readonly kind: 'returned' } & ReturnToStepResult)
  | {
      readonly kind: 'return-requested';
      readonly subject: WorkflowSubject;
      /** The return target. */
      readonly to: string;
      readonly attemptId: string;
      readonly step: string;
      readonly attempt: number;
      readonly sessionId: string;
      readonly turnId: string;
      readonly requestedAt: string;
      /**
       * Whether the Runtime's stop of the Turn was sent (`sent`) or could not be (`failed`: Stop
       * again); absent where nothing stops it (the offline CLI).
       */
      readonly stop?: 'sent' | 'failed';
    };

/**
 * The owner's Return of a subject (A2). Every rule of the return is judged now, on the current
 * state, so a return the finalize would refuse is refused at once. Then:
 *
 * - no agent attempt is active, or its last Turn's claim is settled (or was never admitted): the
 *   return applies now, as `returnToStep` does (committed by the owner's commit after the section);
 *   an agent attempt it ends records the return as applied in its journal;
 * - the agent's Turn may still run: the return is recorded on the attempt (`returnRequest`,
 *   `requested`), admitted under that Turn's own claim only; the step state is not written. A
 *   repeated request replaces the recorded one while it is not applied.
 */
export function returnDuringAgentAttempt(
  dependencies: AgentAttemptDependencies,
  request: ReturnToStepInput,
): Promise<OwnerReturnResult> {
  const { workflow } = dependencies;
  const operation = workflow.operation ?? ((work) => work());

  return operation(async () => {
    const { result, operationIds } = await returnInSection(dependencies, request);

    // A return that applied now is the owner's change: committed by the owner's commit.
    return result.kind === 'returned'
      ? withReturnCommitted(workflow, request, result, operationIds)
      : result;
  });
}

/** The result, with the commit operation id of the return's own change when it applied now. */
function returnInSection(
  dependencies: AgentAttemptDependencies,
  request: ReturnToStepInput,
): Promise<{ readonly result: OwnerReturnResult; readonly operationIds: readonly string[] }> {
  const { workflow } = dependencies;

  return serializeSettling(dependencies, async (onReturned) => {
    assertOwner(request.actor, 'returns a run to an earlier step');
    let snapshot = await workflow.store.read(request.subject.specId);
    const activeJournal = async () => {
      const active = activeAttempt(loadSubject(workflow.catalogue, snapshot, request.subject).run);
      const binding = agentAttemptBindingOf(active);

      return binding ? dependencies.journal.read(binding.attemptId) : undefined;
    };

    let journal = await activeJournal();
    if (journal) {
      // An earlier request whose Turn was abandoned before dispatch applies first.
      const settled = await settleOwnerOutcome(dependencies, journal, snapshot, onReturned);
      if (settled !== journal) {
        snapshot = await workflow.store.read(request.subject.specId);
        journal = await activeJournal();
      }
    }

    assertNotInterrupted(journal);
    // A suspension held for the owner is decided first (#328 S3a): a Return would end the attempt
    // and leave its work behind without the owner's disposition.
    if (journal?.proposal?.state === 'held') {
      throw new WorkflowError(
        'WORKFLOW_SUSPENSION_HELD',
        `The agent proposed to suspend ${journal.step}#${String(journal.attempt)} with uncommitted work, and that waits for your decision, so it cannot be returned now. Confirm the suspension, reject it (the agent continues), or take the attempt over; then return it.`,
      );
    }

    const plan = planReturn(
      workflow,
      snapshot,
      request,
      await readReturnNotes(workflow, snapshot, request),
    );
    const claim = journal ? await currentTurnClaim(dependencies, journal) : undefined;
    const at = isoNow(workflow);
    const returnRequest = (state: AgentReturnRequest['state']): AgentReturnRequest => ({
      step: request.step,
      ...(request.feedback !== undefined ? { feedback: request.feedback } : {}),
      actor: request.actor,
      requestedAt: at,
      state,
    });

    if (!journal || !claim || !isUnsettled(claim.phase)) {
      const ending =
        journal && (await leaveTaskChangeAsNote(dependencies, workflow.store, journal));
      const applied = await workflow.store.apply(request.subject.specId, plan.change);
      if (ending) {
        await recordApplied(dependencies, { ...ending, returnRequest: returnRequest('applied') });
      }

      return {
        result: { kind: 'returned', ...plan.result },
        operationIds: ownOperationIds(applied),
      };
    }

    await admitUnderOwnTurn(dependencies, request.subject.specId, claim.turn.invocationId);
    await dependencies.journal.publish({ ...journal, returnRequest: returnRequest('requested') });

    return {
      result: {
        kind: 'return-requested',
        subject: request.subject,
        to: request.step,
        attemptId: journal.operationId,
        step: journal.step,
        attempt: journal.attempt,
        sessionId: journal.actor.details.sessionId ?? '',
        turnId: claim.turn.turnId,
        requestedAt: at,
      },
      operationIds: [],
    };
  });
}

/** The journal of an attempt the return ended now: recorded, then settled (nothing is left). */
async function recordApplied(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<void> {
  await dependencies.journal.publish(journal);
  if (isAttemptJournalSettled(journal)) {
    await dependencies.journal.settle(journal.operationId);
  }
}
