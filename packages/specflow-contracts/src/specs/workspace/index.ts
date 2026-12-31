import { Type, type Static } from 'typebox';
import { TaskGroupSummarySchema, TaskOverviewSchema, WorkspaceTaskSchema } from '../../tasks';
import {
  AnswerRefusalSchema,
  ATTENTION_ACTIONS,
  BlockingTaskSchema,
  HeldTaskBlocksSchema,
  NoteFileProblemSchema,
} from '../../workflow/projection';
import { TransitionVerdictSchema } from '../../documents/workflow-definition-files';
import { FindingSignalSchema } from '../../workflow/findings';
import { AgentStepOriginSchema, SessionIdSchema } from '../../sessions/model';
import { SpecIdSchema, TaskIdSchema, WorkspaceIdSchema } from '../../identifiers';
import { DocumentContentStateSchema } from '../../documents/vocabulary';
import { CommitShaSchema } from '../../documents/commit-changes';
import {
  BranchChangeRequestSchema,
  ChangeRequestLink,
  SpecificationClosingSchema,
} from '../closing';
import {
  AGENT_UNAVAILABLE_CAUSES,
  AGENT_UNAVAILABLE_REASONS,
  AgentTurnEndSchema,
} from '../../workflow/projection';

/** A closed string union of `values`. */
const literals = <const T extends readonly string[]>(values: T) =>
  Type.Unsafe<T[number]>(Type.Union(values.map((value) => Type.Literal(value))));
export * from '../../tasks';
export * from '../../documents';
export * from './attention-placement';

const IdSchema = Type.String({
  minLength: 1,
  maxLength: 200,
  pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]*$',
});
export const SpecificationWorkspaceParamsSchema = Type.Object(
  { specId: SpecIdSchema },
  { additionalProperties: false },
);
export const ReadSectionSchema = <T extends ReturnType<typeof Type.Object>>(data: T) =>
  Type.Union([
    Type.Object({ state: Type.Literal('available'), data }),
    Type.Object({
      state: Type.Literal('unavailable'),
      /**
       * `source_busy`: the source is held by another writer (the project control lock) longer than
       * a read waits; a retry soon can succeed. `source_recovery`: the lock is held by a process
       * nothing proves stopped (or is corrupt); only an operator's recovery helps.
       * `source_unavailable`: it cannot be read now.
       */
      reason: Type.Union([
        Type.Literal('not_implemented'),
        Type.Literal('source_unavailable'),
        Type.Literal('source_busy'),
        Type.Literal('source_recovery'),
      ]),
    }),
    Type.Object({ state: Type.Literal('forbidden') }),
  ]);

export const WorkspaceTaskGroupSchema = Type.Object({
  id: IdSchema,
  name: Type.String(),
  /** How the Overview summary shows the group (its own row, or the compact line). */
  summary: TaskGroupSummarySchema,
  /** The Tasks page collapses it by default. */
  collapsed: Type.Boolean(),
  tasks: Type.Array(WorkspaceTaskSchema),
});
export const WorkspaceDocumentSchema = Type.Object({
  id: IdSchema,
  title: Type.String(),
  filename: Type.Optional(Type.String()),
  required: Type.Optional(Type.Boolean()),
  revision: Type.Optional(Type.String()),
  /**
   * The document TYPE id of the archetype vocabulary (for example `behaviour`), not the content kind
   * (`text`, `image`, `binary`) of the document tree. The name is kept for wire compatibility.
   */
  kind: Type.String({
    description: 'Archetype document type id, not the document content kind text/image/binary.',
  }),
  summary: Type.Optional(Type.String()),
  /** `DocumentContentState`; absent when the source cannot tell (the demo Runtime). */
  contentState: Type.Optional(DocumentContentStateSchema),
});
export const WorkspaceSessionSchema = Type.Object(
  {
    id: SessionIdSchema,
    /** Absent for an untitled Session; the server never invents a title. */
    title: Type.Optional(Type.String()),
    taskIds: Type.Array(TaskIdSchema),
    /** Effective Session readiness only (the single-Session read's provider projection). */
    status: Type.Union(
      [
        Type.Literal('active'),
        Type.Literal('attention'),
        Type.Literal('quiet'),
        /** The provider needs a sign-in and no Turn is active. */
        Type.Literal('authenticationRequired'),
        Type.Literal('unavailable'),
        Type.Literal('unknown'),
      ],
      {
        description:
          'Effective Session provider readiness, not Task run status: active, attention, quiet, authenticationRequired, unavailable or unknown.',
      },
    ),
    providerId: Type.String({ minLength: 1, maxLength: 128 }),
    /** Display titles from the Runtime's provider catalogue; absent when not listed. */
    providerTitle: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
    modelId: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    modelTitle: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
    /** The model's effort the Session runs with ("high"); absent for the provider's default. */
    effort: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    /** The title of the provider mode the Session runs in (for Claude: Auto, Manual, ...). */
    providerModeTitle: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
    updatedAt: Type.String({ minLength: 1, maxLength: 40 }),
    /** The Session's last meaningful activity (sessions `SessionListItem.lastActivityAt`). */
    lastActivityAt: Type.String({ minLength: 1, maxLength: 40 }),
    /** An agent step execution Session's step and attempt (sessions `AgentStepOrigin`). */
    agentStep: Type.Optional(AgentStepOriginSchema),
  },
  { additionalProperties: false },
);
/**
 * The actions of workspace attention items: the workflow's, and `answer-session` for a Session that
 * waits for the person's input: the Session owner's item, and the item of an agent attempt whose
 * agent ended its Turn without a result (`attempt-interrupted`).
 */
export const WORKSPACE_ATTENTION_ACTIONS = [...ATTENTION_ACTIONS, 'answer-session'] as const;
export const WorkspaceAttentionSchema = Type.Object({
  id: IdSchema,
  kind: Type.Union([
    Type.Literal('task'),
    Type.Literal('session'),
    Type.Literal('git'),
    Type.Literal('specification'),
  ]),
  title: Type.String(),
  reason: Type.String(),
  targetId: Type.Optional(IdSchema),
  priority: Type.Optional(
    Type.Union([Type.Literal('critical'), Type.Literal('high'), Type.Literal('normal')]),
  ),
  /**
   * Workflow items (the Tasks owner, from the Engine's attention projection): the stable reason
   * code (`reason` is then its display text), who has to act, the one action and the Tasks it names
   * (`tasks-stuck`: the Tasks to resolve, with why each blocks; `on-hold-blocking`: what the held
   * Task holds up, `blocks`). Absent on other items.
   */
  code: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  /** The title of the step the item is about (its action names it: "Start Implementation"). */
  stepTitle: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
  actor: Type.Optional(Type.Union([Type.Literal('owner'), Type.Literal('agent')])),
  action: Type.Optional(
    Type.Unsafe<(typeof WORKSPACE_ATTENTION_ACTIONS)[number]>(
      Type.Union(WORKSPACE_ATTENTION_ACTIONS.map((action) => Type.Literal(action))),
    ),
  ),
  secondaryAction: Type.Optional(
    Type.Unsafe<(typeof WORKSPACE_ATTENTION_ACTIONS)[number]>(
      Type.Union(WORKSPACE_ATTENTION_ACTIONS.map((action) => Type.Literal(action))),
    ),
  ),
  /** `awaiting-confirmation`: the owner answered, and the answer could not be applied (ADR 0049). */
  answer: Type.Optional(Type.Literal('needs-review')),
  taskIds: Type.Optional(Type.Array(TaskIdSchema)),
  brokenTaskIds: Type.Optional(Type.Array(TaskIdSchema)),
  blocking: Type.Optional(Type.Array(BlockingTaskSchema)),
  blocks: Type.Optional(HeldTaskBlocksSchema),
  /**
   * `decision-required`, `decision-unexecuted` (#328 S2): the decision requests, oldest first; the
   * item's `title` is the first one's. `notes-open`: the open notes that hold the completion.
   */
  notes: Type.Optional(
    Type.Array(
      Type.Object(
        { noteId: Type.String({ minLength: 1, maxLength: 64 }), title: Type.String() },
        { additionalProperties: false },
      ),
    ),
  ),
  /** `notes-unreadable`: the files (paths in the repository) and why each does not read back. */
  noteFiles: Type.Optional(Type.Array(NoteFileProblemSchema)),
  /** `findings-repeat` (ADR 0040): what repeats in the findings of the run. */
  findingSignals: Type.Optional(Type.Array(FindingSignalSchema)),
});
const ActivitySchema = Type.Object({
  id: IdSchema,
  occurredAt: Type.String(),
  kind: Type.Union([
    Type.Literal('task'),
    Type.Literal('session'),
    Type.Literal('doc'),
    Type.Literal('info'),
  ]),
  /**
   * The semantic event of a known Runtime event, which clients localize; `title` and `description`
   * then carry English fallback text. Absent for a source-written event shown as delivered.
   */
  event: Type.Optional(
    Type.Union(
      [
        Type.Literal('specification_created'),
        Type.Literal('session_started'),
        Type.Literal('first_step_not_started'),
      ],
      {
        description:
          'Known Runtime event for client localization (specification_created, session_started, or first_step_not_started: the agent Create was asked to start on the first step did not start; title names the step, description the reason); title and description are fallbacks.',
      },
    ),
  ),
  title: Type.String(),
  description: Type.String(),
  targetId: Type.Optional(IdSchema),
  /** Session provenance for generic events carrying Session data. */
  relatedSessionId: Type.Optional(SessionIdSchema),
  /**
   * `first_step_not_started` with an agent reason: the agent option's `reason` and `cause`, so a
   * client says why in its own words (`description` is then the Runtime's English fallback).
   */
  agentReason: Type.Optional(literals(AGENT_UNAVAILABLE_REASONS)),
  agentCause: Type.Optional(literals(AGENT_UNAVAILABLE_CAUSES)),
});
/**
 * The Git checkout the Specification is registered in, while the project has Git on: what its
 * registration and the Git configuration say (what Create made, what is configured), never the
 * checkout's current Git state. Its presence makes the Specification's Repository a destination;
 * the current branch and working tree are read with Git where they are shown (the branch update
 * status, the checkout's Git state), never in this read.
 */
export const WorkspaceCheckoutSchema = Type.Object(
  {
    kind: Type.Union([Type.Literal('primary'), Type.Literal('linked')], {
      description:
        'primary: the Project Home checkout (the main folder); linked: a registered worktree.',
    }),
    createdBranch: Type.Optional(
      Type.String({
        minLength: 1,
        description:
          'The branch Create made for this linked checkout, as registered; the checkout may be on another branch or detached now. Absent on the primary checkout and on worktrees registered before it was recorded.',
      }),
    ),
    integrationBranch: Type.Optional(
      Type.Object(
        {
          branch: Type.String({ minLength: 1 }),
          source: Type.Union([Type.Literal('pinned'), Type.Literal('configured')]),
        },
        {
          additionalProperties: false,
          description:
            "The integration branch the checkout is configured with: pinned on its registration, else the project's git.integrationTargetBranch. Not checked against Git; absent when none is configured.",
        },
      ),
    ),
  },
  { additionalProperties: false },
);
export type WorkspaceCheckout = Static<typeof WorkspaceCheckoutSchema>;
const RepoSchema = Type.Object({
  repositoryName: Type.Optional(Type.String()),
  branch: Type.Optional(Type.String()),
  baseBranch: Type.Optional(Type.String()),
  uncommittedCount: Type.Optional(Type.Integer({ minimum: 0 })),
  attention: Type.Array(WorkspaceAttentionSchema),
});
/**
 * Where an open attempt of a Task stands, as the Specification's Now lists it:
 *
 * - `working`: the agent's Turn runs (or its proposed result is being applied);
 * - `waiting-for-owner`: its Session waits for the owner's answer (the Session's own Requires
 *   attention item, `session-input`);
 * - `awaiting-confirmation`: its result waits for the owner's Confirm or Reject (the Task's
 *   `awaiting-confirmation` item);
 * - `answer-saved`: the owner confirmed or rejected its result while an agent worked in the checkout;
 *   it is applied after that agent (ADR 0049) and nothing waits for them;
 * - `stopped`: its Turn ended without a result that moved the run, or it never got its Session;
 *   the owner decides (the Task's `attempt-interrupted` item). Not the owner's interrupt of an
 *   attempt (ADR 0036), which ends it: an interrupted attempt is no longer open;
 * - `outcome-unknown`: SpecFlow cannot tell whether its process still runs (every write in its
 *   checkout waits); the owner checks the outcome (the Task's `attempt-outcome-unknown` item);
 * - `stopping`: the owner stopped it and its process has not ended yet;
 * - `owner-working`: a person works on the attempt themself (they started it, or took it over from
 *   the agent); nothing waits for them, and no agent or Session is involved.
 */
export const ACTIVE_WORK_STATES = [
  'working',
  'waiting-for-owner',
  'awaiting-confirmation',
  'answer-saved',
  'stopped',
  'outcome-unknown',
  'stopping',
  'owner-working',
] as const;
export type ActiveWorkState = (typeof ACTIVE_WORK_STATES)[number];
/**
 * The states of open attempts whose agent work runs now: an agent's Turn (`working`, or `stopping`
 * until its process ends). A person's own attempt (`owner-working`) is counted and shown apart from
 * agent execution; the other states are started work that waits (for the owner, a decision or a
 * continuation).
 */
export const RUNNING_WORK_STATES: ReadonlySet<ActiveWorkState> = new Set(['working', 'stopping']);
/** The agent working on an open attempt, as the attempt recorded it. */
export const ActiveWorkAgentSchema = Type.Object(
  {
    provider: Type.String({ minLength: 1 }),
    providerTitle: Type.Optional(Type.String()),
    model: Type.Optional(Type.String()),
    modelTitle: Type.Optional(Type.String()),
    effort: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type ActiveWorkAgent = Static<typeof ActiveWorkAgentSchema>;
/** The person working on an open attempt themself (`owner-working`). */
export const ActiveWorkPersonSchema = Type.Object(
  { actorId: Type.String({ minLength: 1 }) },
  { additionalProperties: false },
);
export type ActiveWorkPerson = Static<typeof ActiveWorkPersonSchema>;
export const ActiveWorkSchema = Type.Object(
  {
    taskId: TaskIdSchema,
    taskTitle: Type.String(),
    step: Type.Object(
      { id: Type.String({ minLength: 1 }), title: Type.String() },
      { additionalProperties: false },
    ),
    attempt: Type.Integer({ minimum: 1 }),
    state: Type.Unsafe<ActiveWorkState>(
      Type.Union(ACTIVE_WORK_STATES.map((state) => Type.Literal(state))),
    ),
    /**
     * The owner has to act: `waiting-for-owner`, `awaiting-confirmation`, `stopped` or
     * `outcome-unknown`.
     */
    needsOwner: Type.Boolean(),
    /**
     * Who works on the attempt, as it recorded it: the agent (the tool, the model and the effort it
     * was started with, for the agent's display name), or, for `owner-working`, the person (their
     * actor id, as a Task's attempt names them).
     */
    actor: Type.Union([ActiveWorkAgentSchema, ActiveWorkPersonSchema]),
    /**
     * When its state began: the current Turn's start (`working`, `stopping`, `waiting-for-owner`),
     * the end of its Turn (`stopped`; its start for `outcome-unknown`), of its attempt
     * (`awaiting-confirmation`), when the owner answered (`answer-saved`), or the attempt's start (`owner-working`).
     */
    activityAt: Type.String({ minLength: 1, maxLength: 40 }),
    /**
     * The owner's answer to its result while it is not applied (ADR 0049): `saved` with `answer-saved`,
     * `needs-review` with `awaiting-confirmation`, when it could not be applied. `reason`: what refused
     * it last, as in the subject's `position.answer`.
     */
    answer: Type.Optional(
      Type.Object(
        {
          state: Type.Union([Type.Literal('saved'), Type.Literal('needs-review')]),
          decision: Type.Union([Type.Literal('confirm'), Type.Literal('reject')]),
          reason: Type.Optional(AnswerRefusalSchema),
        },
        { additionalProperties: false },
      ),
    ),
    /** The attempt's Session; absent when it has none or the caller may not view it. */
    sessionId: Type.Optional(SessionIdSchema),
    /**
     * `stopped` after its Turn ended: why it stopped, as the attempt view says it
     * (`AgentAttemptView.turn.end`); absent when the Session did not record it. Cause
     * `native-resume-refused`: the provider refused to resume the conversation (ADR 0036); Switch
     * agent leads, Resume agent stays possible.
     */
    stop: Type.Optional(AgentTurnEndSchema),
    /**
     * `outcome-unknown` because this Project has no record of the attempt
     * (`AgentAttemptView.turn.state: unrecorded`): there is no Turn to check, and the Task's Now says
     * how to go on.
     */
    unrecorded: Type.Optional(Type.Literal(true)),
    /**
     * `waiting-for-owner` after its Turn ended (the agent asked for a change of its Task and
     * finished): there is no Turn to stop. Absent while the Turn runs.
     */
    turnEnded: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false },
);
export type ActiveWork = Static<typeof ActiveWorkSchema>;

/** At most this many items `recentResults` returns. */
export const WORKSPACE_RECENT_RESULTS_LIMIT = 10;
const StepRefSchema = Type.Object(
  { id: Type.String({ minLength: 1 }), title: Type.String() },
  { additionalProperties: false },
);
/** Who worked on or decided a result: the agent (as the attempt recorded it) or a person. */
const RecentResultActorSchema = Type.Union([ActiveWorkAgentSchema, ActiveWorkPersonSchema]);
/**
 * One completed result of the Specification's or one of its Tasks' workflow: an attempt of a work
 * step that ended with a transition whose confirmation is absent, `confirmed` or `rejected` (a
 * result pending confirmation, wait-step attempts, returned, abandoned and taken-over attempts, and
 * owner returns are never items).
 *
 * - `step`: the attempt's step (its title is the step id when the pinned definition is missing);
 * - `at`: the confirmation's time when one was decided, otherwise when the attempt ended;
 * - `transition`: the transition taken, its label (absent when the pinned definition is missing)
 *   and the definition's `result` as recorded; `verdict`: what it says about the work the step
 *   judged, absent when nothing or when the pinned definition is missing; no tone: presentation is
 *   the client's;
 * - `target`: where the result handed the work: the step (with its title) or the end its
 *   transition leads to; for a rejected result, the attempt's own step, where the run went back;
 * - `actor`: the agent (provider, model, their titles, effort) or the person (`actorId`);
 * - `sessionId`: an agent attempt's Session; absent when it has none or the caller may not view it;
 * - `commit`: the attempt commit an agent attempt made (its journal records it), which the Changes
 *   viewer opens (`GET .../git/commits/:sha`); `workInProgress` when the attempt was suspended or
 *   interrupted and the commit holds its unfinished work. Absent for a person's result, an attempt
 *   without a commit, or when its journal could not be read;
 * - `hasFeedback`: the outcome carries feedback, or the rejection does.
 */
export const RecentResultSchema = Type.Object(
  {
    subject: Type.Union([
      Type.Object({ kind: Type.Literal('specification') }, { additionalProperties: false }),
      Type.Object(
        { kind: Type.Literal('task'), taskId: TaskIdSchema, taskTitle: Type.String() },
        { additionalProperties: false },
      ),
    ]),
    step: StepRefSchema,
    attempt: Type.Integer({ minimum: 1 }),
    sequence: Type.Integer({ minimum: 1 }),
    at: Type.String({ minLength: 1, maxLength: 40 }),
    transition: Type.Object(
      {
        id: Type.String({ minLength: 1 }),
        label: Type.Optional(Type.String()),
        result: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
        verdict: TransitionVerdictSchema,
      },
      { additionalProperties: false },
    ),
    target: Type.Union([
      Type.Object(
        { kind: Type.Literal('step'), step: StepRefSchema },
        { additionalProperties: false },
      ),
      Type.Object(
        {
          kind: Type.Literal('terminal'),
          outcome: Type.Union([Type.Literal('completed'), Type.Literal('abandoned')]),
        },
        { additionalProperties: false },
      ),
    ]),
    confirmation: Type.Optional(
      Type.Object(
        {
          state: Type.Union([Type.Literal('confirmed'), Type.Literal('rejected')]),
          at: Type.String({ minLength: 1, maxLength: 40 }),
          actor: RecentResultActorSchema,
        },
        { additionalProperties: false },
      ),
    ),
    actor: RecentResultActorSchema,
    sessionId: Type.Optional(SessionIdSchema),
    commit: Type.Optional(
      Type.Object(
        { sha: CommitShaSchema, workInProgress: Type.Optional(Type.Literal(true)) },
        { additionalProperties: false },
      ),
    ),
    hasFeedback: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type RecentResult = Static<typeof RecentResultSchema>;
/**
 * The newest completed results across the Specification and its Tasks, newest first by `at`; ties:
 * the Specification before Tasks, then Task id ascending, then the run's `sequence` descending.
 * `hasMore`: older results exist than `items` holds.
 */
export const RecentResultsSchema = Type.Object(
  {
    items: Type.Array(RecentResultSchema, { maxItems: WORKSPACE_RECENT_RESULTS_LIMIT }),
    hasMore: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type RecentResults = Static<typeof RecentResultsSchema>;
const TaskCollectionSchema = Type.Object({
  /** The configured dashboard grouping, non-empty groups in display order. */
  groups: Type.Array(WorkspaceTaskGroupSchema),
  completed: Type.Integer({ minimum: 0 }),
  total: Type.Integer({ minimum: 0 }),
  /** Cancelled, ended and on hold Tasks, named apart from the progress. */
  cancelled: Type.Optional(Type.Integer({ minimum: 0 })),
  /** Ended without completing by their own workflow (abandoned, not cancelled). */
  ended: Type.Optional(Type.Integer({ minimum: 0 })),
  onHold: Type.Optional(Type.Integer({ minimum: 0 })),
  attention: Type.Array(WorkspaceAttentionSchema),
  /** The Overview's compact summary of the groups and Now's explanation when stuck. */
  overview: TaskOverviewSchema,
  /**
   * The Tasks' open attempts (an agent's or a person's) and the agent results that wait for the
   * owner, one per Task: those that need the owner first, then the most recent activity. Derived
   * from the same reading as `attention` (and the Sessions' `session-input` items), so an entry
   * that needs the owner always has its Requires attention item.
   */
  activeWorks: Type.Array(ActiveWorkSchema),
  /**
   * The newest completed results of the Specification and its Tasks (Last completed), composed
   * from the same reading as the rest of the section, so they never disagree with it.
   */
  recentResults: RecentResultsSchema,
});
const DocumentCollectionSchema = Type.Object({
  items: Type.Array(WorkspaceDocumentSchema),
  folders: Type.Optional(Type.Array(Type.String())),
  /**
   * The id of the Specification's overview among `items` (the document the workspace description is
   * read from), whatever its position. Absent when the overview is not listed; clients then offer no
   * expand action and never substitute another document.
   */
  overviewDocumentId: Type.Optional(IdSchema),
});
const SessionCollectionSchema = Type.Object({
  /** Most recent activity first (`lastActivityAt`, ties by creation order), non-archived only. */
  items: Type.Array(WorkspaceSessionSchema),
  /** More associated Sessions exist than the bounded section returns. */
  hasMore: Type.Optional(
    Type.Boolean({
      description: 'True when more than the bounded 100 non-archived associated Sessions exist.',
    }),
  ),
  attention: Type.Array(WorkspaceAttentionSchema),
});
const ActivityCollectionSchema = Type.Object({ items: Type.Array(ActivitySchema) });
const ActionSchema = Type.Object({
  available: Type.Boolean(),
  reason: Type.Optional(Type.String()),
});
const StartSessionActionSchema = Type.Object({
  ...ActionSchema.properties,
  /**
   * The start route when it is not the composed `POST /api/specs/:specId/sessions`: the demo
   * Runtime starts Sessions at `/api/demo/specs/:specId/sessions`.
   */
  path: Type.Optional(
    Type.String({
      description:
        'Temporary route override in demo; absent when the normal composed Specification Session route is used.',
    }),
  ),
});
export const SpecificationWorkspaceResponseSchema = Type.Object({
  revision: Type.String({
    description:
      'Manifest sourceRevision only; it does not change when Session details, Task progress or overview text change.',
  }),
  /** The registered workspace (UUID) the Specification is bound to; its documentation corpus is read there. */
  workspaceId: WorkspaceIdSchema,
  recommendedSessionId: Type.Optional(SessionIdSchema),
  /**
   * Absent while Git is off, from a source with no checkout, and for an archived Specification in the
   * main folder: that folder is not a checkout of its work. While the Git configuration cannot be read
   * it has no `integrationBranch`.
   */
  checkout: Type.Optional(WorkspaceCheckoutSchema),
  /** It is being closed through a pull request; with `closedAt` it is closed. */
  closing: Type.Optional(SpecificationClosingSchema),
  closedAt: Type.Optional(
    Type.String({
      description:
        'When the archive of the Specification got into the integration branch, for one that is closed now and was closed through a pull request. Absent for any other archived Specification: its time is not recorded.',
    }),
  ),
  /**
   * With `closedAt`: the pull request that brought the archive, only for a person with
   * `repository.view`. Absent when it was merged on a host without an API.
   */
  archiveChangeRequest: Type.Optional(ChangeRequestLink),
  /** With `closedAt`: the pull request of the branch, as the closing left it. The same person sees it. */
  branchChangeRequest: Type.Optional(BranchChangeRequestSchema),
  specification: Type.Object({
    id: IdSchema,
    /** The human key Create gave the Specification (`nevo-2`); absent for one created without. */
    key: Type.Optional(
      Type.String({
        description:
          'Human key of the Specification from its manifest (for example nevo-2), as the Specifications list shows it; absent when the manifest has none.',
      }),
    ),
    title: Type.String(),
    summary: Type.String({
      description:
        'Plain text from the overview Goal paragraph, else the first body paragraph. Read bounded to 32 KiB and output to 320 graphemes; empty when unavailable.',
    }),
    preparationState: Type.Union(
      [Type.Literal('empty'), Type.Literal('preparing'), Type.Literal('prepared')],
      {
        description:
          'Engine Task preparation: empty with no readable Tasks, preparing while a Task is draft, otherwise prepared.',
      },
    ),
    attention: Type.Array(WorkspaceAttentionSchema),
  }),
  sections: Type.Object({
    tasks: ReadSectionSchema(TaskCollectionSchema),
    documents: ReadSectionSchema(DocumentCollectionSchema),
    sessions: ReadSectionSchema(SessionCollectionSchema),
    activity: ReadSectionSchema(ActivityCollectionSchema),
    repository: ReadSectionSchema(RepoSchema),
  }),
  actions: Type.Object({
    startSession: StartSessionActionSchema,
  }),
});
export const SpecificationReadErrorSchema = Type.Object(
  {
    error: Type.Union([
      Type.Literal('specification_not_found'),
      Type.Literal('specification_document_not_found'),
      Type.Literal('specification_task_not_found'),
      Type.Literal('specification_source_unavailable'),
    ]),
    /** Why the source is unavailable, when only a person can help. */
    code: Type.Optional(
      Type.Union([
        Type.Literal('CONTROL_LOCK_RECOVERY_REQUIRED'),
        Type.Literal('SPEC_WORKSPACE_UNAVAILABLE'),
        Type.Literal('SPEC_WORKSPACE_MISMATCH'),
        Type.Literal('SPEC_WORKSPACE_UNREADABLE'),
        Type.Literal('SPEC_MANIFEST_MISSING'),
        Type.Literal('SPEC_MANIFEST_INVALID'),
      ]),
    ),
  },
  { $id: 'SpecificationReadError' },
);
export type SpecificationWorkspaceResponse = Static<typeof SpecificationWorkspaceResponseSchema>;
export type WorkspaceTaskGroup = Static<typeof WorkspaceTaskGroupSchema>;
export type WorkspaceDocument = Static<typeof WorkspaceDocumentSchema>;
export type WorkspaceSession = Static<typeof WorkspaceSessionSchema>;
export type WorkspaceAttention = Static<typeof WorkspaceAttentionSchema>;
