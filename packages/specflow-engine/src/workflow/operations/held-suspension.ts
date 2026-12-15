import {
  namedAttempt,
  type SpecificationAttemptCommitWait,
} from '../../specs/uncommitted/attempts';
import { WorkflowError } from '../errors';
import type { ExecutionHolds } from './loaded-execution';

/**
 * The refusal of an operation that would end, move or compete with an attempt whose suspension
 * waits for the owner (#328 S3a): `what` says what was refused; the message names the attempt and
 * the actions that are available.
 */
export function suspensionHeld(wait: SpecificationAttemptCommitWait, what: string): WorkflowError {
  return new WorkflowError(
    'WORKFLOW_SUSPENSION_HELD',
    `The agent proposed to suspend ${namedAttempt(wait)} with uncommitted work, and that waits for ` +
      `your decision, so ${what}. Confirm the suspension (its work is committed as work in ` +
      'progress and the Task goes on hold), reject it (the agent continues the step), or take the ' +
      'attempt over; then try again.',
  );
}

/**
 * Refuses (`WORKFLOW_SUSPENSION_HELD`) while a suspension is held for the owner (#328 S3a), naming
 * it and the available actions: `checkout`, any held in the checkout the Specification works in (a
 * new attempt of any step there: the held work stays the only uncommitted work until the owner
 * decided); `specification`, any of this Specification (its abandon).
 */
export async function assertNoHeldSuspension(
  holds: Pick<ExecutionHolds, 'heldSuspensions'> | undefined,
  specId: string,
  scope: 'checkout' | 'specification',
  what: string,
): Promise<void> {
  const held = (await holds?.heldSuspensions?.(specId)) ?? [];
  const wait = held.find(
    (entry) => scope === 'checkout' || entry.wait.subject.specId === specId,
  )?.wait;
  if (wait !== undefined) {
    throw suspensionHeld(wait, what);
  }
}

/**
 * Refuses (`WORKFLOW_SUSPENSION_HELD`) a status decision on a Task whose active attempt holds a
 * suspension for the owner (hold or cancel, by the owner or a Specification step's Task decisions):
 * finishing or returning the step, as the usual refusal says, is impossible while it is held, so
 * the refusal names Confirm, Reject and Take over instead. Reads the holds only for a decision the
 * active attempt refuses anyway (`blocked`).
 */
export async function assertNoHeldSuspensionOfTasks(
  holds: Pick<ExecutionHolds, 'heldSuspensions'> | undefined,
  specId: string,
  blocked: readonly { readonly taskId: string; readonly status: string }[],
): Promise<void> {
  if (blocked.length === 0) {
    return;
  }

  const held = (await holds?.heldSuspensions?.(specId)) ?? [];
  for (const decision of blocked) {
    const wait = held.find(
      (entry) =>
        entry.wait.subject.specId === specId && entry.wait.subject.taskId === decision.taskId,
    )?.wait;
    if (wait !== undefined) {
      throw suspensionHeld(wait, `the Task "${decision.taskId}" cannot go ${decision.status}`);
    }
  }
}
