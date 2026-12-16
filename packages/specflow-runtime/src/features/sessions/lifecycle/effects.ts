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
  settle(evidence: { process: 'stopped'; outcome: TurnOutcome }): Promise<void>;
}
export interface SessionEffects {
  admit(identity: SessionEffectIdentity): Promise<SessionEffectClaim>;
  /**
   * Whether another unsettled writer currently holds the exclusive write lock for `workspace`.
   * Advisory for read-only conversation fallback and UI notice; write admission remains authoritative.
   */
  hasActiveWriter?(workspace: string, options?: { excludeSessionId?: string }): Promise<boolean>;
  reconcile(identity: SessionEffectIdentity & { nativeDispatched: boolean }): Promise<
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
   */
  settleStopped(identity: SessionEffectIdentity): Promise<void>;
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
