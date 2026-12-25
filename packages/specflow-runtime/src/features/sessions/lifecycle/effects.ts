import type { TurnOutcome } from '@nevo/specflow-contracts/sessions';
import { createHash } from 'node:crypto';
import type { Invocation } from '../providers/driver';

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
  admit(identity: SessionEffectIdentity): Promise<SessionEffectClaim>;
  /**
   * Whether another unsettled writer currently holds the exclusive write lock for `workspace`.
   * Advisory for read-only conversation fallback and UI notice; write admission remains authoritative.
   */
  hasActiveWriter?(workspace: string, options?: { excludeSessionId?: string }): Promise<boolean>;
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
 * Whether the Engine refused only because the project control lock stayed held by another operation.
 * A settlement refused so may be asked again: what it had written before is found and not repeated.
 */
export function isProjectBusy(error: unknown): boolean {
  const cause =
    error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;

  return cause?.code === 'CONTROL_LOCK_BUSY';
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
