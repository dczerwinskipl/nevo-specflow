import type { CheckoutWriteLock, TurnOutcome } from '@nevo/specflow-contracts/sessions';
import { createHash } from 'node:crypto';
import type { Invocation } from '../providers/driver';

/**
 * The reason of a Turn refused because a record of the workflow does not read. Clients have no words for
 * it: a notice in the Turn names the record.
 */
export const WORKFLOW_RECORD_UNREADABLE = 'workflow-record-unreadable';

export interface SessionEffectIdentity {
  invocationId: string;
  sessionId: string;
  binding: string;
  workspace: string;
  workspaceIdentity?: string;
  /** The Specification whose workspace is claimed: admission re-checks its binding. */
  specId?: string;
  /**
   * The agent attempt the Turn belongs to (agent step execution), recorded in the claim's durable intent. A
   * recovery identity may lack it: the recorded intent is read then.
   */
  attemptId?: string;
  /**
   * The branch update whose conflicts the Turn resolves (Resolve with agent, #264), with the agent
   * the Turn runs with: recorded in the claim's intent; the admission records the agent on the
   * update in the same section that publishes the claim.
   */
  branchUpdate?: {
    readonly operationId: string;
    /** The Turn being admitted. */
    readonly turnId: string;
    readonly agent: { readonly provider: string; readonly model?: string };
  };
}
export interface SessionEffectClaim {
  /** The workspace root the Engine claimed. */
  readonly workspace: string;
  dispatch(): Promise<void>;
  abandon(): Promise<void>;
  unknown(): Promise<void>;
  /** Nobody waits for it: a busy project is waited for about a minute, or until `closing` aborts. */
  settle(
    evidence: { process: 'stopped'; outcome: TurnOutcome },
    closing: AbortSignal,
  ): Promise<void>;
}
export interface SessionEffects {
  /**
   * `admissible` runs inside the section that publishes the claim, with the project's control lock held;
   * what it throws refuses the Turn as never started (`TURN_CONFLICT`). It runs again each time the claim
   * is asked for: a busy project is waited for a short while, or until `signal` stops the Turn.
   */
  admit(
    identity: SessionEffectIdentity,
    options?: { readonly admissible?: () => Promise<void>; readonly signal?: AbortSignal },
  ): Promise<SessionEffectClaim>;
  /**
   * What keeps an agent from writing in `workspace` now: an unfinished Git operation in it
   * (`gitOperation`), else another unsettled writer; `undefined` when nothing does. Advisory for the
   * read-only conversation fallback and UI notice; write admission remains authoritative.
   */
  checkoutWriteLock?(
    workspace: string,
    options?: { excludeSessionId?: string },
  ): Promise<Pick<CheckoutWriteLock, 'gitOperation'> | undefined>;
  /**
   * The settlement the Engine recorded for the claim, if any. For an agent attempt it first finishes
   * what the busy project cut off after that settlement (the attempt's commit). With `closing` nobody
   * waits for the answer, as in {@link SessionEffectClaim.settle}.
   */
  reconcile(
    identity: SessionEffectIdentity & { nativeDispatched: boolean },
    closing?: AbortSignal,
  ): Promise<
    | {
        process: 'stopped';
        outcome: TurnOutcome;
        source: 'native-result' | 'not-dispatched';
      }
    | undefined
  >;
  /**
   * Settles a dispatched or unknown claim as interrupted on positive native-stop evidence (no
   * process of the recorded identity remains). Refuses anything the claim lifecycle refuses.
   * `closing` as in {@link SessionEffects.reconcile}.
   */
  settleStopped(identity: SessionEffectIdentity, closing?: AbortSignal): Promise<void>;
}
/**
 * Whether the Engine refused only because the project control lock stayed held: by a running
 * operation (`CONTROL_LOCK_BUSY`), or by a holder it can prove neither running nor gone
 * (`CONTROL_LOCK_RECOVERY_REQUIRED`: a Windows command-line process records no start time), which may
 * still release it. Both are thrown before the refused section runs, so a settlement may be asked
 * again: what it had written before is found and not repeated. Asking again never touches the lock.
 */
export function isProjectBusy(error: unknown): boolean {
  const code = engineCode(error);

  return code === 'CONTROL_LOCK_BUSY' || code === 'CONTROL_LOCK_RECOVERY_REQUIRED';
}

/** The Engine's own code of a failure that was mapped to a Session error (its cause). */
export function engineCode(error: unknown): unknown {
  return error instanceof Error ? (error.cause as { code?: unknown } | undefined)?.code : undefined;
}

export function executionBinding(
  sessionId: string,
  requestId: string,
  selection: Invocation['selection'],
  providerScope: string,
  workspaceIdentity: string,
) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        sessionId,
        requestId,
        providerId: selection.providerId,
        providerScope,
        workspaceIdentity,
        mode: selection.mode,
        providerModeId: selection.providerModeId ?? null,
        modelId: selection.modelId ?? null,
        effort: selection.effort ?? null,
      }),
    )
    .digest('hex');
}
