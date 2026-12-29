import type {
  CreateSession,
  StartTurn,
  ProviderDescriptor,
  RespondInteraction,
  TelemetryGroup,
  TelemetryLimitWindow,
  TurnStop,
} from '@nevo/specflow-contracts/sessions';
import type { DriverFact, MeasurementFact } from '../persistence/protocol';
import type { NativeProcessIdentity } from './process/process-identity';
import type { TurnArtifacts } from '../turn-artifacts/port';
import { PROVIDER_DISCOVERY_BUDGET_MS, SessionLimits } from '@nevo/specflow-contracts/sessions';

export interface ProviderTelemetryBinding {
  accountScope: string;
  credentialGeneration: string;
}
/**
 * The provider answered a read-only refresh with no reading now (for example Claude's
 * `rate_limits: null` before the account's first request). Not a failed read: nothing is observed,
 * nothing is marked failed, and the previous observation stays.
 */
export class ProviderObservationUnavailable extends Error {
  constructor() {
    super('The provider reported no observation now.');
    this.name = 'ProviderObservationUnavailable';
  }
}

export interface ProviderTelemetry {
  readonly refreshableGroups: readonly TelemetryGroup[];
  /** Read-only identity checks, bounded with refresh by the caller's shared deadline. */
  binding(signal: AbortSignal): Promise<ProviderTelemetryBinding>;
  /** No prompt, thread start/resume, authentication repair or model mutation. */
  refresh(
    request: {
      groups: readonly TelemetryGroup[];
      binding: ProviderTelemetryBinding;
    },
    signal: AbortSignal,
  ): Promise<MeasurementFact[]>;
  /**
   * Automatic refresh: the binding of the provider's last successful check, read without any
   * inspection (no credential is read). `undefined` while there is none.
   */
  checkedBinding?(): ProviderTelemetryBinding | undefined;
  /**
   * Automatic refresh: reads the account limits with the installation of the last successful
   * check while it still has `binding`, without inspecting it again; the caller verifies the
   * binding once, before it publishes. The same restrictions as `refresh`.
   */
  readLimits?(binding: ProviderTelemetryBinding, signal: AbortSignal): Promise<MeasurementFact[]>;
}

export interface Invocation {
  sessionId: string;
  turnId: string;
  invocationId: string;
  request: StartTurn;
  selection: Pick<CreateSession, 'providerId' | 'mode' | 'providerModeId' | 'modelId' | 'effort'>;
  executionContext:
    | { kind: 'no-effects' }
    | {
        kind: 'read-only';
        workspace: string;
        temporaryRoot: string;
        workspaceIdentity?: string;
        /** The Specification whose workspace this is (a Session associated with it). */
        specId?: string;
      }
    | {
        kind: 'workspace-write';
        workspace: string;
        temporaryRoot: string;
        workspaceIdentity: string;
        specId?: string;
        /** The Engine claim: `workspace` is the root it claimed, the only folder a write may use. */
        admission: { operationId: string; scope: 'project'; workspace: string };
      };
  providerContext?: { nativeSessionId: string; resume: boolean; scope?: string };
  /**
   * Per-invocation entries of the provider process environment: the write Turn's Git configuration
   * (`GIT_CONFIG_*`, no automatic housekeeping) and, for an agent attempt, its `NEVO_*` broker
   * endpoint and invocation capability (D11); and the values its diagnostics must redact. A writable
   * driver merges `values` into the environment of the process it launches for this invocation.
   */
  runtimeEnvironment?: {
    readonly values: Readonly<Record<string, string>>;
    readonly secrets: readonly string[];
  };
  /**
   * The provider's own allowlist for this Turn (agent step execution, D20): tool rules it may use without a
   * prompt, already limited to the rules the Runtime recognises. Never merged with owner or project
   * permissions. Read only by a driver with `supportsPermissionAllowlist`.
   */
  permissions?: { readonly allow: readonly string[] };
  /**
   * The Turn's artifacts, in every work mode. An adapter that offers them allows exactly their three
   * tool names (`turn-artifacts/tools.ts`); they refuse everything once the Turn ended.
   */
  artifacts?: TurnArtifacts;
  /**
   * Whether the agent may search the web and read public pages in this Turn, in every work mode:
   * the project's switch and its role's (`sessions.web.enabled`, `webAccess`). Absent: it may.
   */
  webAllowed?: boolean;
  beforeDispatch?: () => Promise<void>;
  /**
   * Durably records the native-stop evidence of the invocation's provider process; a driver passes
   * it as `record` to the launch of that process (never to discovery helpers). Present with
   * `beforeDispatch`.
   */
  recordProcess?: (identity: NativeProcessIdentity) => Promise<void>;
}
/**
 * The largest message a driver sends: the admitted message (checked at the start of the Turn) and
 * room for the note SpecFlow may put ahead of it (`lifecycle/read-only-fallback.ts`).
 */
export const providerMessageBytes = SessionLimits.messageBytes + 1024;
export type EmitFact = (fact: DriverFact) => Promise<void>;
/** Discovery may initialize several bounded native mode profiles on a cold machine. */
export const ProviderTimeouts = {
  discoveryMs: PROVIDER_DISCOVERY_BUDGET_MS,
  initializeMs: 10000,
} as const;
export interface ProviderOperation {
  done: Promise<void>;
  /**
   * Positive liveness evidence from the process owner; required for a writable driver.
   * `host-stopped`: SpecFlow stopped the process itself (it refused the provider's output) and
   * proved its tree ended; `result` is the interrupted outcome SpecFlow's own stop gives it.
   */
  settlement?: Promise<{
    process: 'stopped' | 'unknown';
    source: 'native-result' | 'not-started' | 'forced-stop' | 'host-stopped' | 'unverified';
    result?: Extract<DriverFact, { kind: 'outcome' }>;
    /** Who ended the process and why, when a dispatched operation has no native result. */
    stop?: TurnStop;
  }>;
  /**
   * Writes an owner message into the running Turn (`SessionDriver.supportsTurnInput`): the agent
   * reads it at its next step, and the driver reports an `owner-message` fact with `messageId` as
   * its key when it did. Resolves once the message crossed the native transport; refused
   * (`TURN_CONFLICT`, reason `turn-input-closed`) once the Turn takes no more input (it is ending, or ended).
   */
  input?(message: { readonly messageId: string; readonly text: string }): Promise<void>;
  /** Keys whose answers crossed the native transport, possibly an entire question group. */
  respond(key: string, response: RespondInteraction): Promise<{ deliveredKeys: readonly string[] }>;
}
/** What an agent is told that tries to finish a step in a Turn that only plans (`plansOnly`). */
export const PLAN_FINISH_REFUSED =
  'This Turn is in Plan mode, so it cannot finish a step. Give the plan in your answer; the owner must switch the mode before the step can be finished.';
export interface SessionDriver {
  readonly telemetryGroups?: readonly TelemetryGroup[];
  readonly telemetry?: ProviderTelemetry;
  /** Some native protocols allocate the persistent context during thread/start.
   * Its identity must be durably correlated before any user input is dispatched. */
  readonly nativeContextMode?: 'reserved' | 'provider-assigned';
  supportsManagedWrites?: boolean;
  /**
   * A running Turn takes an owner message (`ProviderOperation.input`), read by the agent at its next
   * step without stopping it.
   */
  supportsTurnInput?: boolean;
  /** The driver turns `Invocation.permissions` into its provider's native allowlist. */
  supportsPermissionAllowlist?: boolean;
  /**
   * Whether a write Turn with this selection only plans: it may not finish its workflow step. The
   * agent broker refuses the finish, whatever command sent it and whoever approved that command.
   */
  plansOnly?(selection: Invocation['selection']): boolean;
  /**
   * The driver runs invocations in the verified workspace its execution context names
   * (a Specification's worktree), not only in the Runtime's own checkout.
   */
  supportsSessionWorkspaces?: boolean;
  describe(): ProviderDescriptor;
  /** `recheck`: discover the executable again from scratch and probe again (an explicit recheck). */
  refresh?(signal: AbortSignal, options?: { recheck?: boolean }): Promise<ProviderDescriptor>;
  contextScope?(): string;
  /**
   * Whether `windows`, read from the account after the provider ended a Turn on the limit `limitId`
   * (its own name, from the `outcome` fact), show that this limit is over; `undefined` when they do
   * not carry it. Asked when a reading is stored; a `true` ends the stop for good. Which reading is
   * evidence for which limit is known only here. Absent: no reading ends a stop before its reset.
   */
  limitHasRoom?(limitId: string, windows: readonly TelemetryLimitWindow[]): boolean | undefined;
  /**
   * Ends the driver's own background work (a discovery the Runtime started at start or behind a
   * read): aborts it and resolves once its provider processes have settled. Later reads start none.
   */
  close?(): Promise<void>;
  /**
   * `productCommandsIn`: the checkout of a Turn whose agent has to run SpecFlow's own commands
   * (`Invocation.permissions`); a driver that already knows it could not refuses here, before the start.
   */
  validate(
    selection: Invocation['selection'],
    signal?: AbortSignal,
    options?: { readonly productCommandsIn?: string },
  ): void | Promise<void>;
  start(invocation: Invocation, emit: EmitFact, signal: AbortSignal): ProviderOperation;
}
