import { Type, type Static } from 'typebox';

import { GitOperationSchema } from '../documents/checkout-git';

/** A human-readable display title resolved by the Runtime (provider or model name). */
export const DisplayTitleSchema = Type.String({ minLength: 1, maxLength: 512 });

const closed = { additionalProperties: false } as const;
export const SessionLimits = {
  page: 40,
  previewBytes: 2048,
  pageBytes: 256 * 1024,
  contentBytes: 64 * 1024,
  chunkBytes: 16 * 1024,
  messageBytes: 128 * 1024,
  eventBytes: 64 * 1024,
  subscriberBytes: 256 * 1024,
  replayCount: 10_000,
  replayAgeMs: 86_400_000,
  /** The latest agent attempts a Session read names (`SessionInfo.stepAttempts`). */
  stepAttempts: 50,
} as const;
/** The UUID format of every Sessions API identifier: lowercase, as the Session store generates it. */
const SESSION_UUID_PATTERN = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
/**
 * The identifiers of the Sessions API share one format. The `title` of an entity id names its
 * shared OpenAPI component: the Runtime document references it wherever the id is used.
 */
const sessionEntityId = (title: string) => Type.String({ title, pattern: SESSION_UUID_PATTERN });
export const SessionIdSchema = sessionEntityId('SessionId');
export const TurnIdSchema = sessionEntityId('TurnId');
export const WorkIdSchema = sessionEntityId('WorkId');
export const ContentIdSchema = sessionEntityId('ContentId');
export const InteractionIdSchema = sessionEntityId('InteractionId');
/** A Sessions API UUID without a component of its own: command request ids, ToolActions, entries. */
export const SessionUuidSchema = Type.String({ pattern: SESSION_UUID_PATTERN });
export const SessionSequenceSchema = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const text = (maxLength: number) => Type.String({ maxLength });
export const SessionModeSchema = Type.Union([
  Type.Literal('read-only'),
  Type.Literal('workspace-write'),
  Type.Literal('unrestricted'),
]);
export type SessionMode = Static<typeof SessionModeSchema>;

/** Whether a Session execution mode can modify files or run host commands. */
export function isWritingSessionMode(mode: SessionMode): boolean {
  return mode === 'workspace-write' || mode === 'unrestricted';
}

export const TurnStateSchema = Type.Union([
  Type.Literal('active'),
  Type.Literal('waiting'),
  Type.Literal('waitingForUser'),
  Type.Literal('cancelling'),
  Type.Literal('unknown'),
  Type.Literal('terminal'),
]);
export const TurnOutcomeSchema = Type.Union([
  Type.Literal('completed'),
  Type.Literal('failed'),
  Type.Literal('cancelled'),
  Type.Literal('interrupted'),
]);
export const WorkKindSchema = Type.Union([
  Type.Literal('commentary'),
  Type.Literal('reasoning'),
  Type.Literal('interaction'),
  Type.Literal('tool'),
]);
export const WorkStateSchema = Type.Union([
  Type.Literal('queued'),
  Type.Literal('active'),
  Type.Literal('waiting'),
  Type.Literal('completed'),
  Type.Literal('failed'),
  Type.Literal('cancelled'),
  Type.Literal('interrupted'),
  Type.Literal('expired'),
]);
export const ContentRefSchema = Type.Object(
  {
    contentId: ContentIdSchema,
    revision: text(128),
    byteLength: SessionSequenceSchema,
  },
  closed,
);
export const TextPreviewSchema = Type.Union([
  Type.Object(
    { text: text(2048), complete: Type.Literal(true), content: Type.Optional(ContentRefSchema) },
    closed,
  ),
  Type.Object(
    { text: text(2048), complete: Type.Literal(false), content: ContentRefSchema },
    closed,
  ),
]);
export const CommandPermissionActionSchema = Type.Object(
  {
    operation: Type.Literal('command'),
    command: Type.String({ minLength: 1, maxLength: 7000 }),
    cwd: Type.String({ minLength: 1, maxLength: 1024 }),
    authority: Type.Union([Type.Literal('workspace-write'), Type.Literal('host-execution')]),
    approval: Type.Literal('once'),
  },
  closed,
);
export const QuestionItemSchema = Type.Object(
  {
    /** A short label of the question the provider gave (Claude's `header`, e.g. "Scope"). */
    header: Type.Optional(text(128)),
    prompt: text(8192),
    options: Type.Optional(
      Type.Array(
        Type.Object(
          {
            id: text(128),
            label: text(512),
            /** What choosing the option means, as the provider explains it (one per option). */
            description: Type.Optional(text(2048)),
          },
          closed,
        ),
        { maxItems: 20 },
      ),
    ),
    allowText: Type.Boolean(),
    maxSelections: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
  },
  closed,
);
export const InteractionSchema = Type.Union([
  Type.Object(
    {
      interactionId: InteractionIdSchema,
      turnId: TurnIdSchema,
      workId: WorkIdSchema,
      revision: SessionSequenceSchema,
      kind: Type.Literal('question'),
      ...QuestionItemSchema.properties,
      /** Remaining parts of the same native request, in order. */
      additionalQuestions: Type.Optional(
        Type.Array(QuestionItemSchema, { minItems: 1, maxItems: 3 }),
      ),
    },
    closed,
  ),
  Type.Object(
    {
      interactionId: InteractionIdSchema,
      turnId: TurnIdSchema,
      workId: WorkIdSchema,
      revision: SessionSequenceSchema,
      kind: Type.Literal('permission'),
      prompt: text(8192),
      actionSummary: text(8192),
      action: Type.Optional(CommandPermissionActionSchema),
    },
    closed,
  ),
]);
/**
 * The agent step attempt an agent step execution Session was made for (its first attempt; a reused
 * Session keeps it), derived on each read from the committed attempt records, never stored: the
 * step's id and title in the pinned workflow (the id when the workflow no longer defines it), the
 * attempt number and, for a Task subject, the Task. Present only to a caller who may view the
 * Session's Specification. A client words the Session's lines from it; the Session `title` stays
 * the title line when the owner gave one.
 */
export const AgentStepOriginSchema = Type.Object(
  {
    stepId: text(128),
    stepTitle: text(512),
    attempt: Type.Integer({ minimum: 1 }),
    taskId: Type.Optional(text(128)),
    taskTitle: Type.Optional(text(512)),
  },
  closed,
);
export type AgentStepOrigin = Static<typeof AgentStepOriginSchema>;

/**
 * An agent step attempt that worked in a Session, oldest first in `SessionInfo.stepAttempts`: a
 * Session reused by later attempts (of the same step, or of the next steps) holds them all.
 * `finishedTurnId`: the Turn that finished the attempt (the last Turn bound to it), absent while it
 * is open; a client places what the workflow says of an ended attempt at the end of that Turn, and
 * shows it once that Turn is in the history it loaded. Derived on each read from the attempt
 * records and their journals, never stored.
 */
export const SessionStepAttemptSchema = Type.Object(
  {
    attemptId: SessionUuidSchema,
    stepId: text(128),
    stepTitle: text(512),
    attempt: Type.Integer({ minimum: 1 }),
    taskId: Type.Optional(text(128)),
    finishedTurnId: Type.Optional(TurnIdSchema),
  },
  closed,
);
export type SessionStepAttempt = Static<typeof SessionStepAttemptSchema>;

/**
 * A change of the attempt's own Task the agent proposed to the owner (ADR 0026 D24): the new text of
 * `task.md` and why. The texts are read on demand (`GET .../agent-execution/task-changes`).
 *
 * - `open`: waits for the owner, whether or not the agent's Turn still runs;
 * - `allowed`: SpecFlow wrote exactly the proposed text;
 * - `denied`: nothing was written;
 * - `outdated`: the owner allowed it, but `task.md` had changed meanwhile, so nothing was written and
 *   the agent was told to ask again;
 * - `replaced`: the agent proposed another change before the owner answered this one;
 * - `closed`: the attempt ended first; the note `noteId` was left in its place.
 *
 * `messageId`: the message the answer reached the agent with. It is one of the attempt's `messages`
 * until delivered, then the conversation entry of that id, whose `origin` says what it is
 * (`TaskChangeAnswerOriginSchema`): show the answer there, not its text.
 */
export const AgentTaskChangeSchema = Type.Object(
  {
    proposalId: SessionUuidSchema,
    taskId: text(128),
    reason: text(2000),
    proposedAt: text(40),
    /** The Turn it was proposed in. */
    turnId: Type.Optional(TurnIdSchema),
    state: Type.Union([
      Type.Literal('open'),
      Type.Literal('allowed'),
      Type.Literal('denied'),
      Type.Literal('outdated'),
      Type.Literal('replaced'),
      Type.Literal('closed'),
    ]),
    closedAt: Type.Optional(text(40)),
    messageId: Type.Optional(SessionUuidSchema),
    noteId: Type.Optional(text(128)),
  },
  closed,
);
export type AgentTaskChange = Static<typeof AgentTaskChangeSchema>;

export const SessionInfoSchema = Type.Object(
  {
    sessionId: SessionIdSchema,
    projectId: Type.String({ minLength: 1, maxLength: 256 }),
    title: Type.Optional(text(256)),
    providerId: Type.String({ minLength: 1, maxLength: 128 }),
    /**
     * Presentational: the provider's display title from the Runtime's catalogue, resolved like a
     * list row's, so `session.view` alone can name the executor. Absent when it is not listed.
     */
    providerTitle: Type.Optional(DisplayTitleSchema),
    modelId: Type.Optional(text(256)),
    /** Presentational: the display title of `modelId` in that catalogue; absent when not listed. */
    modelTitle: Type.Optional(DisplayTitleSchema),
    mode: SessionModeSchema,
    providerModeId: Type.Optional(text(128)),
    /** The mode chosen when this Session was created; changes to its current mode never rewrite it. */
    initialMode: Type.Optional(SessionModeSchema),
    initialProviderModeId: Type.Optional(text(128)),
    effort: Type.Optional(text(64)),
    readiness: Type.Union([
      Type.Literal('ready'),
      Type.Literal('busy'),
      Type.Literal('requiresAttention'),
      Type.Literal('unknown'),
      Type.Literal('unavailable'),
      Type.Literal('authenticationRequired'),
    ]),
    capabilities: Type.Object(
      {
        view: Type.Boolean(),
        manage: Type.Boolean(),
        start: Type.Boolean(),
        cancel: Type.Boolean(),
        /**
         * The caller may write a message to the Session's open agent attempt
         * (`agentAttempt.open`), whether or not its Turn runs: the attempt decides delivery
         * (ADR 0026 D23). Unlike `start`, it does not wait for the running Turn; false while the
         * Turn's outcome is unknown.
         */
        message: Type.Optional(Type.Boolean()),
        /**
         * The caller may allow or deny the open attempt's proposed change of its Task
         * (`agentAttempt.taskChanges`, the `open` one): `spec.manage`, never a Session right.
         */
        taskChange: Type.Optional(Type.Boolean()),
        questions: Type.Boolean(),
        permissions: Type.Boolean(),
        executeWrite: Type.Optional(Type.Boolean()),
        delete: Type.Optional(Type.Boolean()),
      },
      closed,
    ),
    /** Present while archived: the Session is read-only until unarchived. */
    archivedAt: Type.Optional(text(40)),
    createdAt: text(40),
    updatedAt: text(40),
    agentStep: Type.Optional(AgentStepOriginSchema),
    /**
     * The agent step attempts that worked in this Session, oldest first (the latest 50), each with
     * the Turn that finished it ({@link SessionStepAttemptSchema}). Present with `agentStep`, to the
     * same callers, in the Session read only: a live change never carries them (the client keeps
     * the ones it read and reads the Session again when the workflow changes).
     */
    stepAttempts: Type.Optional(
      Type.Array(SessionStepAttemptSchema, { maxItems: SessionLimits.stepAttempts }),
    ),
    /**
     * The agent attempt that works (`open`) or last worked in this Session. While `open`, an owner
     * message (Start a Turn) belongs to that attempt, with its scope, permissions and journal, never
     * to a separate chat: while its Turn runs the message reaches the agent at its next step
     * (`input: live`) or waits until the current step ends (`after-step`); with no Turn running it
     * continues the attempt. A client sends `attemptId` back with the message
     * (`StartTurn.agentAttempt`) only while `open`. `messages`: the owner's messages not delivered,
     * in the order sent: `queued` while the attempt is open (its next Turn carries them),
     * `not-delivered` once it ended without them. Present for an ended attempt only while it has
     * such messages or `taskChanges`: the changes of its own Task's `task.md` the agent proposed
     * (ADR 0026 D24), oldest first, at most one of them `open`. `continueRefusal`: why the attempt did not continue by itself with its queued
     * messages, with the workflow's sentence (`reason`: the agent option's reason, else a code).
     */
    agentAttempt: Type.Optional(
      Type.Object(
        {
          attemptId: SessionUuidSchema,
          open: Type.Boolean(),
          input: Type.Union([Type.Literal('live'), Type.Literal('after-step')]),
          messages: Type.Array(
            Type.Object(
              {
                messageId: SessionUuidSchema,
                text: text(4000),
                sentAt: text(40),
                state: Type.Union([Type.Literal('queued'), Type.Literal('not-delivered')]),
              },
              closed,
            ),
            // The owner's own, and one per answered `taskChanges`.
            { maxItems: 50 },
          ),
          taskChanges: Type.Optional(Type.Array(AgentTaskChangeSchema, { maxItems: 10 })),
          continueRefusal: Type.Optional(
            Type.Object({ reason: text(100), message: text(4000) }, closed),
          ),
        },
        closed,
      ),
    ),
  },
  closed,
);
export const ActiveTurnSchema = Type.Object(
  {
    mode: Type.Optional(SessionModeSchema),
    providerModeId: Type.Optional(text(128)),
    turnId: TurnIdSchema,
    state: Type.Union([
      Type.Literal('active'),
      Type.Literal('waiting'),
      Type.Literal('waitingForUser'),
      Type.Literal('cancelling'),
      Type.Literal('unknown'),
    ]),
    revision: SessionSequenceSchema,
    startedAt: text(40),
  },
  closed,
);
/** Closed ToolAction classification, taken only from the provider's own tool identity. */
export const ToolOperationSchema = Type.Union([
  Type.Literal('read'),
  Type.Literal('edit'),
  Type.Literal('write'),
  Type.Literal('list'),
  Type.Literal('search'),
  Type.Literal('command'),
  Type.Literal('test'),
  Type.Literal('web'),
  /** Publishing an artifact; its subject is the artifact's title. */
  Type.Literal('publish'),
  Type.Literal('other'),
]);
/**
 * What a tool operation acts on, language-neutral and short: a path relative to the Session's
 * workspace for a file tool, the first line of a command, a search pattern, a URL, the title of a
 * published artifact. The client names the operation in its own words before it.
 */
export const ToolSubjectSchema = text(1024);
export const CurrentActivitySchema = Type.Object(
  {
    kind: Type.Union([
      Type.Literal('responding'),
      Type.Literal('commentary'),
      Type.Literal('reasoning'),
      Type.Literal('tool'),
      Type.Literal('waiting'),
      Type.Literal('attention'),
      Type.Literal('cancelling'),
      Type.Literal('unknown'),
    ]),
    turnId: TurnIdSchema,
    workId: Type.Optional(WorkIdSchema),
    /** The running tool's classification and what it acts on (`tool` only), so a client names
     * it in its own words; `label` stays the provider's own title. */
    operation: Type.Optional(ToolOperationSchema),
    subject: Type.Optional(ToolSubjectSchema),
    label: text(1024),
  },
  closed,
);
const operationCounts = Type.Object(
  {
    read: Type.Optional(SessionSequenceSchema),
    edit: Type.Optional(SessionSequenceSchema),
    write: Type.Optional(SessionSequenceSchema),
    list: Type.Optional(SessionSequenceSchema),
    search: Type.Optional(SessionSequenceSchema),
    command: Type.Optional(SessionSequenceSchema),
    test: Type.Optional(SessionSequenceSchema),
    web: Type.Optional(SessionSequenceSchema),
    publish: Type.Optional(SessionSequenceSchema),
    other: Type.Optional(SessionSequenceSchema),
  },
  closed,
);
/** Turn-wide ToolAction tally by operation: `opened` counts every opened action, `failed` those
 * that ended failed. Maintained transactionally by Runtime, never computed at read time. */
export const WorkDigestSchema = Type.Object(
  {
    /** Every ToolAction the Turn opened, per operation, regardless of the state it reached
     * (active, completed, failed, cancelled or interrupted). */
    opened: operationCounts,
    /** The ToolActions whose state became `failed`; each is also counted in `opened`. */
    failed: Type.Optional(operationCounts),
  },
  closed,
);
/** How serious a notice SpecFlow writes into a conversation is. */
export const NoticeSeveritySchema = Type.Union([
  Type.Literal('error'),
  Type.Literal('warning'),
  Type.Literal('info'),
]);
/** The provider's own classification of the limit that stopped a Turn. */
export const PROVIDER_LIMIT_KINDS = ['usage', 'rate', 'budget', 'unspecified'] as const;
export type ProviderLimitKind = (typeof PROVIDER_LIMIT_KINDS)[number];
/**
 * The limit a provider reported as the cause of a Turn's failure (`TurnError.reason`
 * `provider-limit`), in a provider-neutral form: `usage` (a plan or account usage window), `rate`
 * (a request rate), `budget` (a spending or session budget), `unspecified` (the provider said it was
 * a limit, not which). `resetsAt` only when the provider reported, in the same Turn and for the same
 * account, when that limit resets; never estimated.
 */
export const ProviderLimitSchema = Type.Object(
  {
    kind: Type.Union([
      Type.Literal('usage'),
      Type.Literal('rate'),
      Type.Literal('budget'),
      Type.Literal('unspecified'),
    ]),
    resetsAt: Type.Optional(text(40)),
  },
  closed,
);
export type ProviderLimit = Static<typeof ProviderLimitSchema>;
/** `TurnError.reason` of a Turn the provider stopped because one of its limits was reached. */
export const PROVIDER_LIMIT_REASON = 'provider-limit';
/**
 * `TurnError.reason` of a Turn whose provider refused to resume its native conversation, classified
 * by the adapter from the phase and shape of the provider's answer to the resume (never its text):
 * Codex's `thread/resume` failing with JSON-RPC `-32600` or naming another thread, Antigravity
 * answering a resume with an `ERROR` result of no Turn before any `init`, or with an `init` of
 * another conversation. The conversation may be missing or only not resumable now: a later resume
 * may succeed (ADR 0036).
 */
export const NATIVE_RESUME_REFUSED_REASON = 'native-resume-refused';

/**
 * The Turn error code of a Turn the Runtime itself stopped (its shutdown abort, its restart settle);
 * outcome `interrupted`.
 */
export const RUNTIME_STOPPED = 'RUNTIME_STOPPED';
/**
 * Who ended a Turn's provider process and why, recorded only from evidence. `by`: `specflow`
 * (SpecFlow stopped it itself), `provider` (it exited normally on its own), `owner` (a stop
 * request) or `unknown` (no evidence, e.g. its output closed, or the Runtime crashed).
 */
export const TurnStopSchema = Type.Object(
  {
    by: Type.Union([
      Type.Literal('specflow'),
      Type.Literal('provider'),
      Type.Literal('owner'),
      Type.Literal('unknown'),
    ]),
    /** SpecFlow's own sentence. From the provider it holds only names, numbers and versions. */
    detail: Type.Optional(text(1024)),
    /** The last message SpecFlow received from the provider, by its native method or type name. */
    lastMethod: Type.Optional(text(128)),
    cliVersion: Type.Optional(text(128)),
    /** How the process exited. After SpecFlow stopped it, this describes that stop. */
    exit: Type.Optional(
      Type.Object(
        {
          code: Type.Union([Type.Integer(), Type.Null()]),
          signal: Type.Union([text(32), Type.Null()]),
        },
        closed,
      ),
    ),
  },
  closed,
);
export type TurnStop = Static<typeof TurnStopSchema>;
export const TurnErrorSchema = Type.Object(
  {
    code: text(64),
    message: text(2048),
    /** A stable reason a client words itself (e.g. `claude-policy-check-failed`); `message` is the
     * Runtime's English fallback for a reason the client does not know. */
    reason: Type.Optional(text(128)),
    /** With reason `provider-limit`: which limit, from the provider's structured report only. */
    limit: Type.Optional(ProviderLimitSchema),
    /** Who ended the provider process and why, when the Turn has no outcome from the provider. */
    stop: Type.Optional(TurnStopSchema),
  },
  closed,
);
/**
 * Who wrote a `request` entry when it was not a person: `specflow-step-brief`, the brief agent step
 * execution sent to start or continue an agent attempt. The entry's `text` is the brief as sent (its
 * `content` reference reads all of it): the full brief, or an incremental one (`omittedSections`); a client shows a short line naming the step and the attempt
 * and opens the brief on demand. `handoff` is what the previous step handed over, as data.
 */
export const SESSION_HANDOFF_FEEDBACK_MAX_CHARS = 16384;

export const RequestOriginSchema = Type.Object(
  {
    kind: Type.Literal('specflow-step-brief'),
    specId: text(128),
    /** The Task subject of the attempt, with its title. */
    task: Type.Optional(Type.Object({ id: text(128), title: text(512) }, closed)),
    step: Type.Object({ id: text(128), title: text(512) }, closed),
    attempt: Type.Integer({ minimum: 1 }),
    /** The agent archetype the step runs with, by its id and title. Absent on older briefs. */
    archetype: Type.Optional(Type.Object({ id: text(128), title: text(512) }, closed)),
    /**
     * The request continues the same attempt (a Continue of its Session's agent) instead of
     * starting it: a client says "execution resumed", never a new attempt. Absent for the brief
     * that started the attempt.
     */
    continuation: Type.Optional(Type.Literal(true)),
    /**
     * The owner's note sent with this brief (after it, in the same Turn): a client shows it as the
     * owner's own message, after the brief (after "execution resumed" for a Continue).
     */
    ownerNote: Type.Optional(text(4000)),
    /**
     * The brief's sections this request left out because SpecFlow delivered them unchanged earlier
     * in the same native conversation (an incremental brief), by section id. Absent: the full brief.
     * `nevo-specflow workflow brief` prints the full brief of the Turn.
     */
    omittedSections: Type.Optional(Type.Array(text(64), { maxItems: 32 })),
    handoff: Type.Optional(
      Type.Object(
        {
          kind: Type.Union([Type.Literal('transition'), Type.Literal('return')]),
          /** A transition: the step and attempt that finished, and its result. */
          from: Type.Optional(
            Type.Object(
              {
                step: text(128),
                attempt: Type.Integer({ minimum: 1 }),
                /** The step's title in the pinned definition; absent on older briefs. */
                title: Type.Optional(text(512)),
              },
              closed,
            ),
          ),
          transition: Type.Optional(text(128)),
          /** The transition's display label in the definition, when it gives one. */
          label: Type.Optional(text(256)),
          result: Type.Optional(text(128)),
          feedback: Type.Optional(text(SESSION_HANDOFF_FEEDBACK_MAX_CHARS)),
          artifacts: Type.Optional(Type.Array(text(1024), { maxItems: 64 })),
        },
        closed,
      ),
    ),
  },
  closed,
);
export type RequestOrigin = Static<typeof RequestOriginSchema>;

/**
 * What a `request` entry is when it told the agent the owner's answer to a change of its Task it
 * proposed (`AgentTaskChangeSchema`): SpecFlow's words, never the owner's. `outdated`: the owner
 * allowed it, but `task.md` had changed, so nothing was written. Kept with the entry, so it is known
 * after later attempts of the Session too.
 */
export const TaskChangeAnswerOriginSchema = Type.Object(
  {
    kind: Type.Literal('specflow-task-change-answer'),
    proposalId: SessionUuidSchema,
    taskId: text(128),
    answer: Type.Union([Type.Literal('allowed'), Type.Literal('denied'), Type.Literal('outdated')]),
  },
  closed,
);
export type TaskChangeAnswerOrigin = Static<typeof TaskChangeAnswerOriginSchema>;

export const ConversationEntrySchema = Type.Object(
  {
    id: SessionUuidSchema,
    ordinal: SessionSequenceSchema,
    revision: SessionSequenceSchema,
    turnId: TurnIdSchema,
    kind: Type.Union([
      Type.Literal('request'),
      Type.Literal('commentary'),
      Type.Literal('work-summary'),
      Type.Literal('answer'),
      Type.Literal('outcome'),
    ]),
    text: TextPreviewSchema,
    workId: Type.Optional(WorkIdSchema),
    /** The Turn's latest `work-summary` entry carries the current digest once a ToolAction opened;
     * an earlier entry keeps the value it had while it was the latest. */
    digest: Type.Optional(WorkDigestSchema),
    /** An `outcome` entry of a Turn that ended with an error: the Turn's safe reason (`code` lets a
     * client say why and what to do). Also on the `notice` that repeats a provider's error. */
    error: Type.Optional(TurnErrorSchema),
    /**
     * Only on a `commentary` entry SpecFlow wrote itself (a provider error it relays, a process it
     * stopped, a recovery it made), never on the agent's own words: a client shows it as a notice
     * of this severity, apart from the agent's commentary.
     */
    notice: Type.Optional(Type.Object({ severity: NoticeSeveritySchema }, closed)),
    /**
     * Only on a `request` entry SpecFlow wrote itself: the brief of an agent attempt, or the owner's
     * answer to a Task change its agent proposed.
     */
    origin: Type.Optional(Type.Union([RequestOriginSchema, TaskChangeAnswerOriginSchema])),
    /**
     * Only on a `request` entry that is the owner's message to an open agent attempt: `delivered`,
     * the provider took it into the agent's conversation at this point (Claude echoed it with its
     * own id, or a Continue's request carried it). It says the agent was given the message, never
     * that the model acted on it. The entry's id is the message's id.
     */
    delivery: Type.Optional(Type.Literal('delivered')),
    createdAt: text(40),
  },
  closed,
);
export const HistoryCursorSchema = Type.Object(
  { hasOlder: Type.Boolean(), before: Type.Optional(text(2048)) },
  closed,
);
export const CheckoutWriteLockSchema = Type.Object(
  {
    active: Type.Boolean(),
    /**
     * Whether a message is answered in a read-only Turn meanwhile: the Session's provider supports it
     * and no agent attempt is open here (`agentAttempt.open`), whose messages are the attempt's.
     */
    readOnlyFallback: Type.Boolean(),
    /**
     * The Git operation the checkout is in the middle of: no agent writes there until it ends,
     * whoever else works in it. Absent: another writer holds the checkout.
     */
    gitOperation: Type.Optional(GitOperationSchema),
  },
  closed,
);
export type CheckoutWriteLock = Static<typeof CheckoutWriteLockSchema>;
export const SessionSnapshotSchema = Type.Object(
  {
    session: SessionInfoSchema,
    revision: SessionSequenceSchema,
    eventSeq: SessionSequenceSchema,
    activeTurn: Type.Optional(ActiveTurnSchema),
    currentActivity: Type.Optional(CurrentActivitySchema),
    interaction: Type.Optional(InteractionSchema),
    entries: Type.Array(ConversationEntrySchema, { maxItems: 40 }),
    history: HistoryCursorSchema,
    /**
     * Present while this Session cannot write in its checkout: another unsettled writer holds it, or a
     * Git operation in it is unfinished. The Session's own mode does not change.
     */
    checkoutWriteLock: Type.Optional(CheckoutWriteLockSchema),
  },
  closed,
);
export const HistoryPageSchema = Type.Object(
  {
    sessionId: SessionIdSchema,
    eventSeq: SessionSequenceSchema,
    entries: Type.Array(ConversationEntrySchema, { maxItems: 40 }),
    history: HistoryCursorSchema,
  },
  closed,
);
export const ContentPageSchema = Type.Object(
  {
    contentId: ContentIdSchema,
    revision: text(128),
    offset: SessionSequenceSchema,
    text: text(65536),
    nextOffset: Type.Optional(SessionSequenceSchema),
    complete: Type.Boolean(),
  },
  closed,
);
const turnFields = {
  mode: Type.Optional(SessionModeSchema),
  providerModeId: Type.Optional(text(128)),
  turnId: TurnIdSchema,
  revision: SessionSequenceSchema,
  createdAt: text(40),
  updatedAt: text(40),
  userMessage: TextPreviewSchema,
  finalAnswer: Type.Optional(TextPreviewSchema),
  error: Type.Optional(TurnErrorSchema),
  usage: Type.Optional(
    Type.Object(
      {
        inputTokens: Type.Optional(SessionSequenceSchema),
        outputTokens: Type.Optional(SessionSequenceSchema),
        cachedTokens: Type.Optional(SessionSequenceSchema),
        cacheWriteTokens: Type.Optional(SessionSequenceSchema),
        reasoningTokens: Type.Optional(SessionSequenceSchema),
      },
      {
        ...closed,
        description:
          "The provider's native token counters for this Turn, kept as raw provenance: inputTokens may or may not include cachedTokens and cacheWriteTokens, depending on the provider. Use the Session telemetry projection for total input and other normalized usage.",
      },
    ),
  ),
};
export const TurnSummarySchema = Type.Union([
  Type.Object({ ...turnFields, state: ActiveTurnSchema.properties.state }, closed),
  Type.Object(
    {
      ...turnFields,
      state: Type.Literal('terminal'),
      outcome: TurnOutcomeSchema,
      completedAt: text(40),
    },
    closed,
  ),
]);
const AnsweredQuestionSchema = Type.Object(
  {
    header: Type.Optional(text(128)),
    text: text(1024),
    options: Type.Optional(
      Type.Array(Type.Object({ id: text(128), label: text(512) }, closed), { maxItems: 20 }),
    ),
    answer: Type.Object(
      {
        optionIds: Type.Array(text(128), { maxItems: 20 }),
        text: Type.Optional(text(2048)),
      },
      closed,
    ),
  },
  closed,
);
export const WorkSummarySchema = Type.Object(
  {
    workId: WorkIdSchema,
    ordinal: SessionSequenceSchema,
    revision: SessionSequenceSchema,
    kind: WorkKindSchema,
    state: WorkStateSchema,
    title: TextPreviewSchema,
    content: Type.Optional(ContentRefSchema),
    actionCount: Type.Optional(SessionSequenceSchema),
    /** Tool Work: its first ToolAction's operation and subject; a permission: what it asks for. */
    operation: Type.Optional(ToolOperationSchema),
    subject: Type.Optional(ToolSubjectSchema),
    /** Tool Work with a failed ToolAction: the first one's subject and the provider's reason. */
    failure: Type.Optional(
      Type.Object(
        {
          subject: Type.Optional(ToolSubjectSchema),
          message: text(1024),
          /** A stable reason a client words itself (`outside-worktree`); `message` stays raw. */
          reason: Type.Optional(text(128)),
        },
        closed,
      ),
    ),
    /** An interaction Work: whether it asks for a permission or asks a question. */
    interaction: Type.Optional(Type.Union([Type.Literal('permission'), Type.Literal('question')])),
    /** A permission the person answered: what they decided. */
    decision: Type.Optional(Type.Union([Type.Literal('allowed'), Type.Literal('denied')])),
    /**
     * A question the person answered, as asked and as answered, recorded when the answer is
     * accepted (bounded: the question's first paragraph, the option labels, the free text). Absent
     * for questions answered before it was recorded; a client then never guesses the answer.
     */
    question: Type.Optional(AnsweredQuestionSchema),
    additionalQuestions: Type.Optional(
      Type.Array(AnsweredQuestionSchema, { minItems: 1, maxItems: 3 }),
    ),
    createdAt: text(40),
    updatedAt: text(40),
  },
  closed,
);
export const ToolActionSummarySchema = Type.Object(
  {
    actionId: SessionUuidSchema,
    ordinal: SessionSequenceSchema,
    revision: SessionSequenceSchema,
    state: WorkStateSchema,
    title: TextPreviewSchema,
    operation: Type.Optional(ToolOperationSchema),
    subject: Type.Optional(ToolSubjectSchema),
    input: Type.Optional(ContentRefSchema),
    output: Type.Optional(ContentRefSchema),
    error: Type.Optional(TurnErrorSchema),
    createdAt: text(40),
    updatedAt: text(40),
  },
  closed,
);
/** Turn-wide Work aggregate, maintained transactionally with each Work open/state change. */
export const WorkCountsSchema = Type.Object(
  {
    total: SessionSequenceSchema,
    inProgress: SessionSequenceSchema,
    byKind: Type.Object(
      {
        commentary: SessionSequenceSchema,
        reasoning: SessionSequenceSchema,
        interaction: SessionSequenceSchema,
        tool: SessionSequenceSchema,
      },
      closed,
    ),
    /**
     * Of `byKind.commentary`, the notes SpecFlow wrote itself (a notice: an automatic approval, a
     * relayed error), not the agent's progress notes. Absent for Turns counted before it existed.
     */
    notices: Type.Optional(SessionSequenceSchema),
  },
  closed,
);
export const WorkPageSchema = Type.Object(
  {
    sessionId: SessionIdSchema,
    turn: TurnSummarySchema,
    eventSeq: SessionSequenceSchema,
    items: Type.Array(WorkSummarySchema, { maxItems: 40 }),
    history: HistoryCursorSchema,
    /** Omitted for Turns created before Runtime maintained the aggregate. */
    counts: Type.Optional(WorkCountsSchema),
  },
  closed,
);
export const ActionPageSchema = Type.Object(
  {
    sessionId: SessionIdSchema,
    workId: WorkIdSchema,
    eventSeq: SessionSequenceSchema,
    items: Type.Array(ToolActionSummarySchema, { maxItems: 40 }),
    history: HistoryCursorSchema,
  },
  closed,
);
export const LiveProjectionSchema = Type.Object(
  {
    session: SessionInfoSchema,
    activeTurn: Type.Union([ActiveTurnSchema, Type.Null()]),
    currentActivity: Type.Union([CurrentActivitySchema, Type.Null()]),
    interaction: Type.Union([InteractionSchema, Type.Null()]),
  },
  closed,
);
const event = { sessionId: SessionIdSchema, eventSeq: SessionSequenceSchema };
export const SessionChangeSchema = Type.Union([
  Type.Object(
    {
      ...event,
      kind: Type.Literal('telemetry'),
      changes: Type.Object({ telemetryRevision: SessionSequenceSchema }, closed),
    },
    closed,
  ),
  Type.Object(
    {
      ...event,
      /** The Session published a version or began to show an artifact: read its list again. */
      kind: Type.Literal('artifacts'),
      changes: Type.Object({ artifactId: SessionUuidSchema }, closed),
    },
    closed,
  ),
  Type.Object(
    {
      ...event,
      kind: Type.Literal('session'),
      // The full projection, not the bare SessionInfo: Turn-dependent capabilities (Start,
      // Cancel) and effective readiness are only correct with the activeTurn of this eventSeq.
      changes: Type.Object({ projection: LiveProjectionSchema }, closed),
    },
    closed,
  ),
  Type.Object(
    {
      ...event,
      kind: Type.Literal('turn'),
      changes: Type.Object({ turn: TurnSummarySchema, projection: LiveProjectionSchema }, closed),
    },
    closed,
  ),
  Type.Object(
    {
      ...event,
      kind: Type.Literal('conversation'),
      changes: Type.Object(
        {
          entries: Type.Array(ConversationEntrySchema, { maxItems: 8 }),
          projection: Type.Optional(LiveProjectionSchema),
        },
        closed,
      ),
    },
    closed,
  ),
  Type.Object(
    {
      ...event,
      kind: Type.Literal('work'),
      changes: Type.Object(
        {
          turnId: TurnIdSchema,
          items: Type.Array(WorkSummarySchema, { maxItems: 8 }),
          projection: Type.Optional(LiveProjectionSchema),
        },
        closed,
      ),
    },
    closed,
  ),
  Type.Object(
    {
      ...event,
      kind: Type.Literal('interaction'),
      changes: Type.Object({ projection: LiveProjectionSchema }, closed),
    },
    closed,
  ),
]);
export type SessionInfo = Static<typeof SessionInfoSchema>;
export type SessionSnapshot = Static<typeof SessionSnapshotSchema>;
export type ConversationEntry = Static<typeof ConversationEntrySchema>;
export type NoticeSeverity = Static<typeof NoticeSeveritySchema>;
export type TextPreview = Static<typeof TextPreviewSchema>;
export type ContentRef = Static<typeof ContentRefSchema>;
export type ContentPage = Static<typeof ContentPageSchema>;
export type HistoryPage = Static<typeof HistoryPageSchema>;
export type WorkPage = Static<typeof WorkPageSchema>;
export type ActionPage = Static<typeof ActionPageSchema>;
export type WorkSummary = Static<typeof WorkSummarySchema>;
export type WorkCounts = Static<typeof WorkCountsSchema>;
export type WorkDigest = Static<typeof WorkDigestSchema>;
export type ToolOperation = Static<typeof ToolOperationSchema>;
export type ToolActionSummary = Static<typeof ToolActionSummarySchema>;
export type TurnSummary = Static<typeof TurnSummarySchema>;
export type TurnState = Static<typeof TurnStateSchema>;
export type TurnOutcome = Static<typeof TurnOutcomeSchema>;
export type TurnError = Static<typeof TurnErrorSchema>;
export type Interaction = Static<typeof InteractionSchema>;
export type SessionChange = Static<typeof SessionChangeSchema>;
export type LiveProjection = Static<typeof LiveProjectionSchema>;
