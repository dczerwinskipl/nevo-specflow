import type {
  CreateSession,
  StartTurn,
  ReconcileTurnResult,
  RespondInteraction,
  Interaction,
  WorkSummary,
  SessionSnapshot,
  TurnSummary,
  TurnError,
  TurnOutcome,
  TurnStop,
  SessionChange,
  RefreshTelemetry,
  TelemetryGroup,
  TelemetryContextUsage,
  TelemetryLimitsUsage,
  TelemetryLimitWindow,
  TelemetryReading,
  RenameSession,
  ArchiveSession,
  SelectSessionMode,
  SessionInfo,
  ToolOperation,
  SessionListFilter,
  SessionListOrder,
  NoticeSeverity,
  RequestOrigin,
  TaskChangeAnswerOrigin,
} from '@nevo/specflow-contracts/sessions';
import type { NativeProcessIdentity } from '../providers/process/process-identity';
import type { WorkAggregate } from '../lifecycle/work-aggregate';
import type { AssociationWrite } from './associations';
import type { SessionListPosition } from './catalogue';
import type { ArtifactPublication, ArtifactReader, PublishedContent } from './artifacts';

/** A message of the owner to the agent of a step; `origin` when it is SpecFlow's, telling an answer of theirs. */
export interface OwnerMessage {
  readonly messageId: string;
  readonly text: string;
  readonly origin?: TaskChangeAnswerOrigin;
}

export type { AssociationWrite, StoredAssociation } from './associations';
export type {
  ArtifactPublication,
  ArtifactReader,
  ListedArtifact,
  PublishedContent,
  ShownPicture,
  StoredArtifactVersion,
} from './artifacts';
export type {
  SessionIdentity,
  SessionListRow,
  SessionListPosition,
  SessionListScan,
  SessionListSummary,
  StoredListSummary,
} from './catalogue';

/** One reading of a provider account's limits: its windows and whether it can spend beyond them. */
export interface AccountLimitsReading {
  windows: TelemetryLimitWindow[];
  /**
   * Whether the provider says that usage bought beyond the plan (extra usage, credits) would be used
   * now. Absent when it does not say. Never stored and never ends a stop: only the owner's check
   * reads it (`lifecycle/limit-checks.ts`), because bought usage costs money.
   */
  extraUsage?: 'on' | 'off';
}

export type MeasurementFact =
  | {
      kind: 'measurement';
      sampleId: string;
      metric: 'cost';
      basis: 'delta' | 'turn-total' | 'session-cumulative';
      /** Establishes accounting origin without claiming measured Turn spend. */
      baseline?: true;
      value: {
        currency: 'USD';
        amount: string;
        basis: 'provider-reported';
        meaning: 'api-equivalent' | 'billed' | 'unknown';
      };
    }
  | { kind: 'measurement'; sampleId: string; metric: 'context'; value: TelemetryContextUsage }
  | {
      kind: 'measurement';
      sampleId: string;
      metric: 'limits';
      /** Native push updates only these windows; full read snapshots omit this flag. */
      windowUpdate?: true;
      value: AccountLimitsReading;
    };

export type DriverFact =
  | MeasurementFact
  | { kind: 'interaction-expired'; key: string }
  | { kind: 'correlation'; providerSessionId: string }
  /** The model the provider says this Turn runs on, by its own id; the last one said counts. */
  | { kind: 'model'; model: string }
  | {
      kind: 'work-open';
      key: string;
      workKind: WorkSummary['kind'];
      title: string;
      /** A permission: the operation it asks for and its subject (`WorkSummary.subject`). */
      operation?: ToolOperation;
      subject?: string;
    }
  | { kind: 'work-update'; key: string; state: WorkSummary['state'] }
  | {
      kind: 'action-open';
      key: string;
      parentKey: string;
      title: string;
      /** Only from the provider's own tool identity; Runtime records `other` when absent. */
      operation?: ToolOperation;
      /** What it acts on (`ToolActionSummary.subject`): workspace-relative, never absolute. */
      subject?: string;
    }
  | {
      kind: 'action-update';
      key: string;
      state: WorkSummary['state'];
      /** What it acted on, when only the result says it; the subject it was opened with stays. */
      subject?: string;
      /** A failed action: the provider's own short reason, and a stable one when known. */
      error?: { code: string; message: string; reason?: string };
    }
  | {
      kind: 'usage';
      sampleId: string;
      basis: 'delta' | 'turn-total' | 'session-cumulative';
      baseline?: true;
      counters: NonNullable<TurnSummary['usage']>;
    }
  | { kind: 'progress'; activity: 'waiting' | 'responding'; label: string }
  | {
      kind: 'text';
      key: string;
      channel: 'commentary' | 'reasoning' | 'answer' | 'tool-input' | 'tool-output';
      text: string;
      /**
       * Commentary SpecFlow writes itself (a relayed provider error, a stopped process, a
       * recovery), never the agent's words: the conversation shows it as a notice of this severity.
       */
      notice?: NoticeSeverity;
      /** The Turn's error a notice repeats, kept with it: who may read the one may read the other. */
      error?: TurnError;
    }
  | {
      kind: 'interaction';
      key: string;
      interaction:
        | Omit<
            Extract<Interaction, { kind: 'question' }>,
            'interactionId' | 'turnId' | 'workId' | 'revision'
          >
        | Omit<
            Extract<Interaction, { kind: 'permission' }>,
            'interactionId' | 'turnId' | 'workId' | 'revision'
          >;
    }
  | {
      kind: 'outcome';
      outcome: TurnOutcome;
      error?: TurnError;
      /** The limit that ended the Turn, by the provider's own name for it (`StoredTurn.limitId`). */
      limitId?: string;
    }
  /** `stop`: who ended the provider process and why, as far as the driver has evidence. */
  | { kind: 'lost'; message: string; stop?: TurnStop }
  /**
   * The agent read an owner message written into its running Turn (`ProviderOperation.input`), at
   * this point of the Turn: the conversation records it as the owner's own `request`. `key` is the
   * message id the input named.
   */
  | { kind: 'owner-message'; key: string; text: string }
  /**
   * The provider compacted (summarised) the native conversation: what SpecFlow delivered into it is
   * no longer there verbatim, so its brief delivery registry is forgotten (`brief-deliveries.ts`).
   */
  | { kind: 'context-compacted' };

export type StoreCommand =
  | {
      op: 'replay';
      actor: string;
      command: string;
      scope: string;
      requestId: string;
      input: unknown;
    }
  /** `association` is an opaque sidecar written verbatim in the same transaction. */
  | {
      op: 'create';
      actor: string;
      input: CreateSession;
      association?: AssociationWrite;
      /** In-process only (agent step execution): the id the trusted host chose for the Session. */
      sessionId?: string;
    }
  /** `boolean`: a Session with this id exists (archived included). */
  | { op: 'has-session'; sessionId: string }
  /** `boolean`: the Session's conversation has this entry (an owner message's entry is its id). */
  | { op: 'has-entry'; sessionId: string; entryId: string }
  /** `boolean`: the Session has this Turn (in any state). */
  | { op: 'has-turn'; sessionId: string; turnId: string }
  /**
   * Whether the Session exists and, once its Turn ended, how (`TurnEnding`): the outcome, the error
   * it recorded, whether a stop request (`cancel`) asked for it and whether it is proven that no agent
   * ran for the Turn (`neverDispatched`). No `ending` while the Turn has
   * not ended, its outcome is unknown, or the Session does not have it. `reportedModel`: the model
   * the provider said the Turn runs on, ended or not.
   */
  | { op: 'turn-ending'; sessionId: string; turnId: string }
  /**
   * The Turns a provider ended on a limit that still hold at `now` (`RecordedLimitStop[]`,
   * `recordedLimitStops`). `accounts`: the account each provider runs under now; one whose account
   * is not known is left out. `withAllowed`: also those the owner's permission suspends now.
   */
  | {
      op: 'limit-stops';
      now: number;
      accounts: { readonly providerId: string; readonly account: string }[];
      withAllowed?: true;
    }
  /**
   * The questions of the Turn the owner answered but whose answers never reached the agent (their
   * Work did not complete: the Turn ended before the native batch was answered), in the order
   * asked; `WorkSummary['question'][]`.
   */
  | { op: 'undelivered-answers'; sessionId: string; turnId: string }
  /**
   * The brief sections in effect in the native conversation the Session's next Turn resumes, with
   * the registry state they were read at (`BriefDeliveries`).
   */
  | { op: 'brief-deliveries'; sessionId: string }
  | {
      op: 'start';
      actor: string;
      sessionId: string;
      input: StartTurn;
      /**
       * Effective per-Turn mode when the coordinator narrows a conversational Turn (e.g. read-only
       * fallback while another writer holds the checkout), without mutating `input` (idempotency
       * fingerprint) or `session.mode`.
       */
      effectiveMode?: SessionInfo['mode'];
      effectiveProviderModeId?: string;
      /** The Turn is read-only only because another writer holds the checkout; the agent is told. */
      readOnlyFallback?: true;
      nativeWorkspace?: string;
      nativeScope?: string;
      nativeContextMode?: 'reserved' | 'provider-assigned';
      nativeWorkspaceIdentity?: string;
      effectBinding?: string;
      /**
       * In-process only (agent step execution): the Turn and invocation ids the trusted host chose before the
       * Turn exists, because the Engine binds them to an agent attempt first. Never from a request.
       */
      ids?: { turnId: string; invocationId: string };
      /** In-process only (agent step execution): the Turn's `request` entry is SpecFlow's brief. */
      origin?: RequestOrigin;
      /** In-process only: the owner's messages the brief carries, recorded after it in order. */
      ownerMessages?: OwnerMessage[];
      /**
       * In-process only (agent step execution): the brief sections this Turn delivers, recorded once
       * the provider answered it, and the registry state its request was composed against.
       */
      briefDelivery?: BriefDelivery & { basis: string };
      /** In-process only: execution origin and initiator recorded at Turn admission. */
      execution?: { origin: 'manual' | 'automation'; initiator?: string };
    }
  | { op: 'notification-context'; sessionId: string; turnId?: string }
  | { op: 'pending-notification-interactions' }
  | { op: 'dispatch-intent'; sessionId: string; turnId: string; invocationId: string }
  /** The invocation's native-stop evidence, recorded once, before the dispatch barrier. */
  | {
      op: 'process-identity';
      sessionId: string;
      turnId: string;
      invocationId: string;
      identity: NativeProcessIdentity;
    }
  | { op: 'effect-candidates'; sessionId?: string; turnId?: string; afterSession?: string }
  /** The Sessions with an unsettled native Turn in the checkout at `root` (`checkout-turns.ts`). */
  | { op: 'checkout-turns'; root: string }
  | {
      op: 'reconcile-effect';
      sessionId: string;
      turnId: string;
      invocationId: string;
      actor: string;
      requestId: string;
      /** Absent for a Turn without an Engine claim (settled on native-stop evidence alone). */
      binding?: string;
      source: 'native-result' | 'not-dispatched' | 'native-stopped';
      outcome: TurnOutcome;
      error?: TurnError;
      /** The provider's own name of the limit that ended the Turn (the `outcome` fact's). */
      limitId?: string;
      recovered?: boolean;
    }
  | {
      op: 'fact';
      sessionId: string;
      turnId: string;
      invocationId: string;
      driverSeq: number;
      fact: DriverFact;
      /** In-process only: what the delivered owner message (`owner-message`) is, when SpecFlow wrote it. */
      origin?: TaskChangeAnswerOrigin;
      /** The stopped Turns whose limit has room in the fact's windows (`limitStopsWithRoom`). */
      endedLimitStops?: readonly string[];
    }
  | { op: 'cancel'; actor: string; sessionId: string; turnId: string; requestId: string }
  | {
      op: 'response-delivered';
      sessionId: string;
      turnId: string;
      invocationId: string;
      nativeKeys: readonly string[];
    }
  | {
      op: 'respond';
      actor: string;
      sessionId: string;
      interactionId: string;
      input: RespondInteraction;
    }
  | { op: 'snapshot'; sessionId: string; actor: string }
  | { op: 'workspace-identity'; sessionId: string }
  | { op: 'rename'; actor: string; sessionId: string; input: RenameSession }
  | { op: 'select-mode'; actor: string; sessionId: string; input: SelectSessionMode }
  | { op: 'archive'; actor: string; sessionId: string; input: ArchiveSession }
  | { op: 'unarchive'; actor: string; sessionId: string; input: ArchiveSession }
  | { op: 'delete'; sessionId: string }
  /**
   * Says that what a Session read composes beside the store (its agent attempt) changed.
   * `taskChangeOpen`: whether its agent waits for the answer to a change of its Task
   * (`StoredSession.taskChangeOpen`).
   */
  | { op: 'announce'; sessionId: string; taskChangeOpen: boolean }
  /** The Sessions stored with `taskChangeOpen` (a start of the Runtime checks them again). */
  | { op: 'task-change-sessions' }
  | { op: 'telemetry'; sessionId: string; expectedScope?: string }
  | { op: 'telemetry-source'; sessionId: string }
  | { op: 'telemetry-migrate' }
  | {
      op: 'telemetry-refresh-admit';
      sessionId: string;
      actor: string;
      input: RefreshTelemetry;
      binding: { accountScope: string; credentialGeneration: string };
    }
  | { op: 'telemetry-refresh-replay'; sessionId: string; actor: string; input: RefreshTelemetry }
  | {
      op: 'telemetry-refresh-state';
      sessionId: string;
      state: 'queued' | 'running' | 'idle';
      groups: TelemetryGroup[];
      failed?: boolean;
      expectedGeneration?: string;
    }
  | { op: 'telemetry-observation-fence'; sessionId: string; scope: string; generation: string }
  | {
      op: 'telemetry-retire-observations';
      sessionId: string;
      nativeScope: string;
      observedScope: string;
      observedGeneration: string;
      expectedFence?: { scope: string; generation: string };
    }
  /** Automatic account-limits refresh: its plan, a full read of the account and a failed read. */
  | { op: 'provider-limits-plan'; providerId: string; account: string; watched: string[] }
  /**
   * The shared limits of each provider's current account, in order (`StoredAccountLimits`,
   * `undefined` for a provider without one); reads only, no Session needed.
   */
  | {
      op: 'provider-limits-read';
      accounts: { providerId: string; account: string | undefined }[];
    }
  | {
      op: 'provider-limits-observe';
      providerId: string;
      account: string;
      measurements: Extract<DriverFact, { kind: 'measurement' }>[];
      observedAt: string;
      /** The stopped Turns whose limit has room in these windows (`limitStopsWithRoom`). */
      endedLimitStops?: readonly string[];
    }
  | { op: 'provider-limits-failed'; providerId: string; account: string }
  /**
   * The owner allows starts on the account until `until` although its limit is reached: its stops
   * from before `at` hold nothing until then, the next stop or a withdrawal. Answers false, and
   * changes nothing, when a limit stopped a Turn of the account since `at`.
   */
  | {
      op: 'provider-limits-allow';
      providerId: string;
      account: string;
      at: string;
      until: string;
    }
  /** Takes back the permission given at `at`, and no other: one that is gone changes nothing. */
  | { op: 'provider-limits-withdraw'; providerId: string; at: string }
  | { op: 'telemetry-expiry-deadline'; sessionId: string }
  | { op: 'telemetry-expire'; sessionId: string }
  /** `SessionIdentity`, including the home `specId` of an associated Session. */
  | { op: 'identity'; sessionId: string }
  /** `SessionIdentity[]` of the known IDs; at most 500 unique IDs, one indexed query. */
  | { op: 'identities'; sessionIds: string[] }
  /** `StoredAssociation | null`. */
  | { op: 'association'; sessionId: string }
  /** In-process workflow orchestrator only; refused for another home or a standalone Session. */
  | {
      op: 'associate-tasks';
      sessionId: string;
      specId: string;
      taskIds: string[];
      origin: 'workflow';
    }
  /** `ArtifactVersion`: publishes content whose file is already written, for a Turn that runs. */
  | {
      op: 'publish-artifact';
      sessionId: string;
      turnId: string;
      invocationId: string;
      /** The model the Turn was started with; what the provider said it runs on counts first. */
      modelId?: string;
      publication: ArtifactPublication;
      content: PublishedContent;
    }
  /** `ListedArtifact[]`: the artifacts the reader may read through this Session, newest first. */
  | { op: 'artifacts'; sessionId: string; reader: ArtifactReader }
  /** `StoredArtifactVersion`: one version, the latest without `version`. */
  | {
      op: 'artifact';
      sessionId: string;
      reader: ArtifactReader;
      artifactId: string;
      version?: number;
    }
  /** `string[]`: the digests some version names; any other content file is unused. */
  | { op: 'artifact-digests' }
  /**
   * `SessionListScan`: at most `scanBudget` (<= 500) index rows in `order` (default `created`)
   * after the row `after` names or after the row a signed `cursor` of the same filter and order
   * names (never both).
   */
  | {
      op: 'list';
      filter: SessionListFilter;
      order?: SessionListOrder;
      after?: SessionListPosition;
      cursor?: string;
      scanBudget: number;
    }
  /** A signed list cursor continuing after `after`, bound to the store, project, filter and order. */
  | {
      op: 'list-cursor';
      filter: SessionListFilter;
      order?: SessionListOrder;
      after: SessionListPosition;
    }
  /** `StoredListSummary[]` for at most 100 Sessions, decoding only those rows. */
  | { op: 'summaries'; sessionIds: string[] }
  | { op: 'history'; sessionId: string; actor: string; before: string; limit: number }
  | { op: 'work'; sessionId: string; turnId: string; actor: string; before?: string; limit: number }
  | {
      op: 'actions';
      sessionId: string;
      workId: string;
      actor: string;
      before?: string;
      limit: number;
    }
  | {
      op: 'content';
      sessionId: string;
      contentId: string;
      revision: string;
      offset: number;
      limitBytes: number;
    }
  | { op: 'events'; sessionId: string; after: number }
  | { op: 'close' };

export interface StartAdmission {
  turnId: string;
  invocationId: string;
  fresh: boolean;
  providerContext?: { nativeSessionId: string; resume: boolean; scope: string };
  /** This writing Turn resumes a conversation whose agent was last told that it cannot write. */
  writingRestored?: true;
}
/** Current stored Session projection after a management command, before HTTP authorization. */
export interface SessionView {
  session: SessionInfo;
  activeTurn?: SessionSnapshot['activeTurn'];
}
export interface SnapshotSource {
  snapshot: SessionSnapshot;
  olderOrdinal?: number;
}
export interface EventBatch {
  /** At most three events right after the cursor. */
  events: SessionChange[];
  latest: number;
  /** The events right after the cursor are past retention: the reader needs a fresh snapshot. */
  expired: boolean;
}
export interface WorkerRequest {
  id: number;
  command: StoreCommand;
}
export interface StoreReadMetrics {
  rows: number;
  contentBytes: number;
}
export interface WorkerReply {
  /** Absent for unsolicited notifications after a Worker-owned commit. */
  id?: number;
  /** Sessions whose outbox changed in a committed transaction, never speculative facts. */
  changed?: string[];
  result?: unknown;
  metrics?: StoreReadMetrics;
  error?: { code: string; message: string; details?: { turnId?: string; reason?: string } };
}
export interface StoredSession {
  nativeWorkspaceIdentity?: string;
  /**
   * The native conversation whose agent was told that its Turn is read-only (a fallback) and has
   * completed no writing Turn since. A new native conversation of the Session never held that note.
   */
  toldReadOnly?: string;
  /**
   * Its agent waits for the owner's answer to a change of its Task (ADR 0026 D24). A copy of what the
   * attempt's journal says, for the lists alone: the stored readiness, which decides whether a Turn
   * can start, stays the Session's own.
   */
  taskChangeOpen?: true;
  snapshot: SessionSnapshot;
  ordinal: number;
}
/** A Turn's brief delivery: each section's fingerprint, `null` for a withdrawn one. */
export interface BriefDelivery {
  sections: { section: string; sha256: string | null }[];
}
/** What the store knows of a provider account's limits. */
export interface StoredAccountLimits {
  readonly reading: TelemetryReading<TelemetryLimitsUsage>;
  /** The owner's permission to start although the limit is reached, while it is in force. */
  readonly allowed?: { readonly at: string; readonly until: string };
}
/** A provider its own limit stops: when it ended a Turn on it and until when no agent can start. */
export interface ProviderLimitStop {
  readonly providerId: string;
  readonly at: string;
  readonly resetsAt: string;
}
/** A recorded stop with what only its provider can judge (`SessionDriver.limitHasRoom`). */
export interface RecordedLimitStop extends ProviderLimitStop {
  /** The Turn the provider ended. */
  readonly turnId: string;
  /** Absent when the provider named no limit, or the Turn ended before Runtime recorded it. */
  readonly limitId?: string;
}

export interface StoredTurn {
  nativeContextMode?: 'reserved' | 'provider-assigned';
  effectBinding?: string;
  summary: TurnSummary;
  invocationId: string;
  cancelRequested: boolean;
  /** Execution origin and initiator recorded at Turn admission (machine-local Runtime state). */
  execution?: { origin: 'manual' | 'automation'; initiator?: string };
  /** The Turn ended with proof that no agent ran for it. Absent for Turns that ended before it was kept. */
  neverDispatched?: true;
  /** Read-only only because another writer held the checkout (`StoredSession.toldReadOnly`). */
  readOnlyFallback?: true;
  /**
   * The limit that ended the Turn, by the provider's own name for it. Read by that provider's driver
   * only and never shown. Absent when the provider named none, and for Turns recorded before.
   */
  limitId?: string;
  /**
   * When the limit that ended the Turn was shown to be over before its reset (`limit-stops.ts`).
   * Final: it is never removed. Absent until then.
   */
  limitEndedAt?: string;
  /**
   * When the owner first allowed starts in spite of that limit. It suspends the stop only while a
   * permission is in force; a Turn started since then may run on bought usage and shows nothing
   * about the limit.
   */
  limitAllowedAt?: string;
  /** The model the provider said the Turn runs on; absent when it said none. */
  reportedModel?: string;
  /** Absent for Turns created before Runtime maintained it (never backfilled). */
  work?: WorkAggregate;
  /** The Turn's latest `work-summary` entry, which carries the current Work digest. */
  workSummaryEntryId?: string;
  /**
   * The provider process's native-stop evidence, recorded before the dispatch barrier. Absent for a
   * Turn that never launched its process, and for Turns recorded before Runtime kept it.
   */
  nativeProcess?: NativeProcessIdentity;
  /**
   * The brief sections this Turn delivers, until the provider's first answer records them in the
   * Session's brief delivery registry (then removed). Absent: none, or recorded already.
   */
  briefDelivery?: BriefDelivery;
}
/** The answer of `reconcile-effect`. */
export interface EffectReconciliation extends ReconcileTurnResult {
  /** The answer an earlier call with the same request got: this one changed nothing. Never public. */
  replayed?: true;
}

/** A nonterminal Turn whose outcome positive evidence may establish: an Engine claim, or a
 * recorded native process, or both. */
export interface EffectRecoveryCandidate {
  sessionId: string;
  turnId: string;
  invocationId: string;
  /** The Engine claim's binding; absent for a Turn that took no claim. */
  binding?: string;
  nativeDispatched: boolean;
  workspace: string;
  workspaceIdentity?: string;
  nativeProcess?: NativeProcessIdentity;
}
