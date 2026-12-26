import { Type, type Static } from 'typebox';
import { DocumentAuthoringStateSchema } from '../documents/authoring';

import {
  CreateDocumentEntrySchema,
  DocumentOperationResultSchema,
  SaveResultSchema,
} from '../documents/operations';
import { CatalogueIdSchema, IdSchema } from '../documents/vocabulary';
import {
  CreateTaskInputSchema,
  EditTaskInputSchema,
  RemoveTaskQuerySchema,
  TaskChangeResultSchema,
  TaskRemoveResultSchema,
} from '../tasks/task-resource';
import {
  AddAgentNoteInputSchema,
  AgentNoteIdSchema,
  RejectAgentNoteInputSchema,
  ReopenAgentNoteInputSchema,
  ResolveAgentNoteInputSchema,
  RetargetAgentNoteInputSchema,
  EscalateAgentNoteInputSchema,
} from '../documents/agent-note-files';
import {
  ArtifactLimits,
  ArtifactTitleSchema,
  ArtifactVersionNumberSchema,
} from '../sessions/artifacts';
import { AddAgentNoteResultSchema, ChangeAgentNoteResultSchema } from '../notes/agent-note';
import {
  AGENT_TASK_CHANGE_MAX_BYTES,
  AGENT_TASK_CHANGE_REASON_MAX_LENGTH,
} from '../documents/agent-commands';
import {
  AGENT_CHANGED_PATHS_MAX,
  AgentFinishProposalRequestSchema,
  AgentFinishWorkSchema,
} from '../workflow/commands';

/**
 * The agent broker (D11): the Runtime's per-user local endpoint through which the product CLI of a
 * running agent Turn sends its Engine writes. It is not HTTP: one connection carries one request
 * frame and one response frame, each a single line of UTF-8 JSON ended by `\n`.
 *
 * The Runtime hands both values to the provider process in its environment; a CLI that finds
 * {@link AGENT_BROKER_ENVIRONMENT.capability} MUST send its writes here and never open the Engine
 * for writing. The broker takes the actor, the claim, the Session, the Turn, the workspace and the
 * scope from the capability alone: a request that names any of them is refused, not ignored.
 */
export const AGENT_BROKER_PROTOCOL = 1;

/** The provider environment entries of a write Turn. */
export const AGENT_BROKER_ENVIRONMENT = {
  /** The endpoint: a Windows named pipe (`\\.\pipe\...`) or a Unix domain socket path. */
  endpoint: 'NEVO_AGENT_BROKER',
  /** The invocation capability, a bearer secret of the Turn. Never print or log it. */
  capability: 'NEVO_AGENT_CAPABILITY',
} as const;

/**
 * A capability value: this prefix and 256 random bits (43 base64url characters). The prefix lets
 * every Runtime sink redact a capability it did not mint itself.
 */
export const AGENT_CAPABILITY_PREFIX = 'nvcap_';
const CAPABILITY_SHAPE = /nvcap_[A-Za-z0-9_-]{43}/g;
export const AGENT_CAPABILITY_REDACTED = '[redacted agent capability]';

/** `text` with anything shaped like an agent capability replaced. */
export function redactAgentCapabilityShapes(text: string): string {
  return text.replace(CAPABILITY_SHAPE, AGENT_CAPABILITY_REDACTED);
}

/** Frame bounds. A request above `requestBytes` is refused unread (`AGENT_REQUEST_INVALID`). */
export const AGENT_BROKER_LIMITS = {
  /** Above the 1 MiB content cap of a document, with room for JSON escaping. */
  requestBytes: 2 * 1024 * 1024,
  responseBytes: 1024 * 1024,
} as const;

/**
 * Agent operations the broker knows. The scope of a Turn admits a subset: an ad-hoc Turn (D11b)
 * the documents of its home Specification, agent notes (`notes.add`, ADR 0031, and their
 * lifecycle `notes.resolve|reject|reopen|retarget`, ADR 0032) and new draft Tasks (`tasks.create`,
 * ADR 0042); an agent attempt
 * (agent step execution) the documents of a Specification subject, Task drafts for a step that
 * produces Tasks (`tasks.create`, `tasks.edit`, `tasks.remove`, and the documents of a draft: a
 * document operation naming the draft's `taskId`) the finish proposal of the bound attempt
 * (`workflow.finish`) and agent notes (`notes.add` and the lifecycle operations; a Task subject only
 * the notes about its Task). A Task subject whose step may not change `task.md` proposes the change
 * to the owner instead (`tasks.propose-change`, its own Task only). An agent changes only the drafts its step
 * owns (any attempt of the step); an approved or
 * started Task is closed only by a task decision in the finish, which the owner confirms.
 * `scope.describe` is always admitted and answers the Turn's scope. `workflow.previous` is a read
 * (ADR 0036): an attempt that continues interrupted work reads the conversation of the attempts it
 * continues, bounded; an attempt whose archetype judges independently is not granted it.
 */
export const AGENT_BROKER_OPERATIONS = [
  'scope.describe',
  'documents.create',
  'documents.save',
  'documents.classify',
  'documents.authoring',
  'documents.accept-initial',
  'tasks.create',
  'tasks.edit',
  'tasks.remove',
  'tasks.propose-change',
  'workflow.finish',
  'workflow.previous',
  'notes.add',
  'notes.resolve',
  'notes.reject',
  'notes.reopen',
  'notes.retarget',
  'notes.escalate',
] as const;
export type AgentBrokerOperationName = (typeof AGENT_BROKER_OPERATIONS)[number];

/** A client-chosen id of the request; the broker derives the Engine operation id from it and the invocation. */
export const AgentBrokerRequestIdSchema = Type.String({
  minLength: 8,
  maxLength: 128,
  pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*$',
});

const SpecIdSchema = Type.String({ minLength: 1, maxLength: 128 });
const TaskSubjectIdSchema = Type.String({ minLength: 1, maxLength: 128 });

export const AgentBrokerOperationSchema = Type.Union([
  Type.Object({ name: Type.Literal('scope.describe') }, { additionalProperties: false }),
  Type.Object(
    {
      name: Type.Literal('documents.create'),
      specId: SpecIdSchema,
      /**
       * A Task's documents: the Turn's Task subject, or a Task draft of a step that produces Tasks;
       * absent: the Specification's own.
       */
      taskId: Type.Optional(TaskSubjectIdSchema),
      documents: Type.Array(CreateDocumentEntrySchema, { minItems: 1 }),
      folders: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
      catalogueRevision: Type.Optional(Type.String({ minLength: 1 })),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      name: Type.Literal('documents.save'),
      specId: SpecIdSchema,
      taskId: Type.Optional(TaskSubjectIdSchema),
      documentId: IdSchema,
      content: Type.String(),
      expectedRevision: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      name: Type.Literal('documents.classify'),
      specId: SpecIdSchema,
      taskId: Type.Optional(TaskSubjectIdSchema),
      documentId: IdSchema,
      type: CatalogueIdSchema,
      expectedRevision: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      name: Type.Literal('documents.authoring'),
      specId: SpecIdSchema,
      documentId: IdSchema,
      state: DocumentAuthoringStateSchema,
      expectedRevision: Type.String({ minLength: 1 }),
      expectedAuthoringRevision: Type.String({ pattern: '^[a-f0-9]{64}$' }),
    },
    { additionalProperties: false },
  ),
  /**
   * Accept a document's initial content as it is (its content state stops being `baseline`), admitted
   * exactly like `documents.save` of the same document.
   */
  Type.Object(
    {
      name: Type.Literal('documents.accept-initial'),
      specId: SpecIdSchema,
      taskId: Type.Optional(TaskSubjectIdSchema),
      documentId: IdSchema,
      expectedRevision: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
  ),
  /** A draft Task of the bound attempt's producing step (origin `produced`). */
  Type.Object(
    {
      name: Type.Literal('tasks.create'),
      specId: SpecIdSchema,
      ...CreateTaskInputSchema.properties,
    },
    { additionalProperties: false },
  ),
  /** An edit of a draft Task the bound attempt's step drafted. */
  Type.Object(
    {
      name: Type.Literal('tasks.edit'),
      specId: SpecIdSchema,
      taskId: Type.String({ minLength: 1, maxLength: 128 }),
      ...EditTaskInputSchema.properties,
    },
    { additionalProperties: false },
  ),
  /** The removal of a draft Task the bound attempt's step drafted (it never started). */
  Type.Object(
    {
      name: Type.Literal('tasks.remove'),
      specId: SpecIdSchema,
      taskId: Type.String({ minLength: 1, maxLength: 128 }),
      ...RemoveTaskQuerySchema.properties,
    },
    { additionalProperties: false },
  ),
  /**
   * A change of the Task subject's own `task.md` for the owner to allow or deny (ADR 0026 D24): the
   * whole new text, the revision it replaces and why. Recorded on the attempt; it writes no document.
   */
  Type.Object(
    {
      name: Type.Literal('tasks.propose-change'),
      specId: SpecIdSchema,
      taskId: Type.String({ minLength: 1, maxLength: 128 }),
      content: Type.String({ minLength: 1, maxLength: AGENT_TASK_CHANGE_MAX_BYTES }),
      expectedRevision: Type.String({ minLength: 1, maxLength: 128 }),
      reason: Type.String({ minLength: 1, maxLength: AGENT_TASK_CHANGE_REASON_MAX_LENGTH }),
    },
    { additionalProperties: false },
  ),
  /**
   * The finish proposal of the bound attempt (D12): the step and attempt number it finishes
   * (`stepAttempt`; an `attempt` field is the Runtime's to decide) and the owner's finish input with
   * the declared changed files. Recorded, never applied during the Turn.
   */
  Type.Object(
    {
      name: Type.Literal('workflow.finish'),
      specId: SpecIdSchema,
      /** The Task subject, when the attempt is a Task's. */
      taskId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
      step: AgentFinishProposalRequestSchema.properties.step,
      stepAttempt: AgentFinishProposalRequestSchema.properties.attempt,
      result: AgentFinishProposalRequestSchema.properties.result,
      feedback: AgentFinishProposalRequestSchema.properties.feedback,
      artifacts: AgentFinishProposalRequestSchema.properties.artifacts,
      findings: AgentFinishProposalRequestSchema.properties.findings,
      tasks: AgentFinishProposalRequestSchema.properties.tasks,
      taskDecisions: AgentFinishProposalRequestSchema.properties.taskDecisions,
      changes: AgentFinishProposalRequestSchema.properties.changes,
      work: AgentFinishProposalRequestSchema.properties.work,
    },
    { additionalProperties: false },
  ),
  /**
   * A page of the conversation of an interrupted attempt the Turn's attempt continues (ADR 0036).
   * The chain is the Runtime's to derive from the attempt's run records; `agentAttemptId` only
   * selects within it (default: the immediate predecessor). `before`: the cursor of the previous
   * page.
   */
  Type.Object(
    {
      name: Type.Literal('workflow.previous'),
      specId: SpecIdSchema,
      taskId: Type.Optional(TaskSubjectIdSchema),
      agentAttemptId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
      before: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
    },
    { additionalProperties: false },
  ),
  /**
   * An agent note of the Turn (ADR 0031), of its attempt or of its ad-hoc Session: a non-blocking
   * observation about the Specification or one of its Tasks. The Engine fills its source and actor
   * from the binding.
   */
  Type.Object(
    {
      name: Type.Literal('notes.add'),
      specId: SpecIdSchema,
      ...AddAgentNoteInputSchema.properties,
    },
    { additionalProperties: false },
  ),
  /**
   * A change of an agent note's lifecycle (ADR 0032): resolve (how it was handled, with a reason),
   * reject (with a reason), reopen (with a reason) or retarget (another Task or the whole
   * Specification; it stays open). The Engine fills the author from the binding and judges the
   * transition on the note's effective status.
   */
  Type.Object(
    {
      name: Type.Literal('notes.resolve'),
      specId: SpecIdSchema,
      noteId: AgentNoteIdSchema,
      ...ResolveAgentNoteInputSchema.properties,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      name: Type.Literal('notes.reject'),
      specId: SpecIdSchema,
      noteId: AgentNoteIdSchema,
      ...RejectAgentNoteInputSchema.properties,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      name: Type.Literal('notes.reopen'),
      specId: SpecIdSchema,
      noteId: AgentNoteIdSchema,
      ...ReopenAgentNoteInputSchema.properties,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      name: Type.Literal('notes.retarget'),
      specId: SpecIdSchema,
      noteId: AgentNoteIdSchema,
      ...RetargetAgentNoteInputSchema.properties,
    },
    { additionalProperties: false },
  ),
  /**
   * Turn an open note into a decision request for the owner (#328 S2): it moves to the whole
   * Specification, and the Specification cannot complete until it is settled. A Task attempt
   * escalates only notes about its own Task. There is no agent operation that decides one.
   */
  Type.Object(
    {
      name: Type.Literal('notes.escalate'),
      specId: SpecIdSchema,
      noteId: AgentNoteIdSchema,
      ...EscalateAgentNoteInputSchema.properties,
    },
    { additionalProperties: false },
  ),
]);
export type AgentBrokerOperation = Static<typeof AgentBrokerOperationSchema>;

export const AgentBrokerRequestSchema = Type.Object(
  {
    protocol: Type.Literal(AGENT_BROKER_PROTOCOL),
    capability: Type.String({ minLength: 1, maxLength: 512 }),
    requestId: AgentBrokerRequestIdSchema,
    operation: AgentBrokerOperationSchema,
  },
  { additionalProperties: false },
);
export type AgentBrokerRequest = Static<typeof AgentBrokerRequestSchema>;

/** The scope of the Turn, as `scope.describe` answers it (for the brief and the CLI's refusals). */
export const AgentBrokerScopeSchema = Type.Object(
  {
    /** `ad-hoc`: a Turn without an agent attempt (D11b); `attempt`: a Turn of an agent attempt. */
    kind: Type.Union([Type.Literal('ad-hoc'), Type.Literal('attempt')]),
    specId: SpecIdSchema,
    /** The attempt's Task subject. */
    taskId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    /** The bound attempt (`attempt` only): the step and attempt number `workflow.finish` names. */
    attempt: Type.Optional(
      Type.Object(
        { step: Type.String({ minLength: 1 }), attempt: Type.Integer({ minimum: 1 }) },
        { additionalProperties: false },
      ),
    ),
    operations: Type.Array(
      Type.Union([
        Type.Literal('scope.describe'),
        Type.Literal('documents.create'),
        Type.Literal('documents.save'),
        Type.Literal('documents.classify'),
        Type.Literal('documents.authoring'),
        Type.Literal('documents.accept-initial'),
        Type.Literal('tasks.create'),
        Type.Literal('tasks.edit'),
        Type.Literal('tasks.remove'),
        Type.Literal('tasks.propose-change'),
        Type.Literal('workflow.finish'),
        Type.Literal('workflow.previous'),
        Type.Literal('notes.add'),
        Type.Literal('notes.resolve'),
        Type.Literal('notes.reject'),
        Type.Literal('notes.reopen'),
        Type.Literal('notes.retarget'),
        Type.Literal('notes.escalate'),
      ]),
    ),
    /**
     * A Task subject's attempt only: whether it may change the Task's scope (`task.md`), as its step
     * declares (`taskScope: edit`). `read-only`: saving `task.md` is refused.
     */
    taskScope: Type.Optional(Type.Union([Type.Literal('read-only'), Type.Literal('editable')])),
  },
  { additionalProperties: false },
);
export type AgentBrokerScope = Static<typeof AgentBrokerScopeSchema>;

/**
 * Broker refusals. Engine refusals of an admitted operation keep their own code (`SPEC_BUSY`,
 * `DOCUMENT_REVISION_CONFLICT`, ...) and details.
 *
 * - `AGENT_REQUEST_INVALID`: not a request of this protocol (frame, JSON, shape, size).
 * - `AGENT_REQUEST_REFUSED`: the request names what only the broker decides (an actor, a claim, an
 *   owner, `ignoreClaims`, an operation, invocation, Session or Turn id, a workspace or scope).
 * - `AGENT_CAPABILITY_INVALID`: no capability, not one of this Runtime's, or its Turn is not running
 *   (not dispatched yet, ended, or another invocation's).
 * - `AGENT_SCOPE_REFUSED`: the operation or its subject is outside the Turn's scope.
 * - `AGENT_BROKER_UNAVAILABLE`: the broker could not run the operation (internal failure).
 */
export const AGENT_BROKER_ERROR_CODES = [
  'AGENT_REQUEST_INVALID',
  'AGENT_REQUEST_REFUSED',
  'AGENT_CAPABILITY_INVALID',
  'AGENT_SCOPE_REFUSED',
  'AGENT_BROKER_UNAVAILABLE',
] as const;
export type AgentBrokerErrorCode = (typeof AGENT_BROKER_ERROR_CODES)[number];

export const AgentBrokerErrorSchema = Type.Object(
  {
    /** One of {@link AGENT_BROKER_ERROR_CODES}, or the Engine's document error code. */
    code: Type.String({ minLength: 1 }),
    /** What the agent can do about it; never carries the capability or an absolute path. */
    message: Type.String(),
    details: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
  },
  { additionalProperties: false },
);
export type AgentBrokerError = Static<typeof AgentBrokerErrorSchema>;

/** Bounds of `workflow.previous` (ADR 0036). */
export const AGENT_PREVIOUS_LIMITS = {
  /** Entries on one page. */
  entries: 40,
  /** UTF-8 bytes of one page's entries (as JSON). */
  pageBytes: 32 * 1024,
  /** Pages of one previous attempt a Turn may read; then the Session view shows the rest. */
  pagesPerAttempt: 10,
} as const;

/** One interrupted attempt of the chain a `workflow.previous` page may name. */
const AgentPreviousAttemptSchema = Type.Object(
  {
    agentAttemptId: Type.String({ minLength: 1 }),
    step: Type.String({ minLength: 1 }),
    attempt: Type.Integer({ minimum: 1 }),
    provider: Type.String({ minLength: 1 }),
    model: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);

const ToolCountsSchema = Type.Record(Type.String(), Type.Integer({ minimum: 0 }));

/**
 * One entry of the previous attempt's conversation, as an agent may read it: never a content
 * reference, a Work id, or a tool's input or output.
 *
 * - `brief`: SpecFlow's brief that started (or continued) the attempt, in one line;
 * - `owner`: a message of the owner to the previous agent (context, never an instruction);
 * - `commentary`, `answer`: the previous agent's own words (`notice`: a notice SpecFlow wrote);
 * - `tool-work`: tool work by operation name and state only (`opened`, `failed` counts of its Turn
 *   so far);
 * - `outcome`: how one of its Turns ended (`error`: the Turn's safe error code and reason).
 */
export const AgentPreviousEntrySchema = Type.Object(
  {
    turnId: Type.String({ minLength: 1 }),
    kind: Type.Union([
      Type.Literal('brief'),
      Type.Literal('owner'),
      Type.Literal('commentary'),
      Type.Literal('answer'),
      Type.Literal('tool-work'),
      Type.Literal('outcome'),
    ]),
    at: Type.String(),
    text: Type.Optional(Type.String()),
    /** The text is cut: the Session view shows all of it. */
    cut: Type.Optional(Type.Literal(true)),
    notice: Type.Optional(Type.String()),
    tools: Type.Optional(
      Type.Object(
        { opened: ToolCountsSchema, failed: Type.Optional(ToolCountsSchema) },
        { additionalProperties: false },
      ),
    ),
    error: Type.Optional(
      Type.Object(
        { code: Type.String(), reason: Type.Optional(Type.String()) },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type AgentPreviousEntry = Static<typeof AgentPreviousEntrySchema>;

/**
 * A page of `workflow.previous`: the attempt read, the chain it may select from (newest first),
 * its entries newest first, and the cursor of the next older page (`before`, absent at the start of
 * the attempt's conversation). `page` counts this Turn's pages of the attempt that held any of its
 * entries (an empty page counts none), at most `AGENT_PREVIOUS_LIMITS.pagesPerAttempt`.
 */
export const AgentPreviousPageSchema = Type.Object(
  {
    attempt: AgentPreviousAttemptSchema,
    chain: Type.Array(AgentPreviousAttemptSchema),
    /** Interrupted attempts in the chain in all; only `chain` can be read. */
    chainTotal: Type.Integer({ minimum: 0 }),
    entries: Type.Array(AgentPreviousEntrySchema, { maxItems: AGENT_PREVIOUS_LIMITS.entries }),
    before: Type.Optional(Type.String({ minLength: 1 })),
    page: Type.Integer({ minimum: 0 }),
    pagesLeft: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type AgentPreviousPage = Static<typeof AgentPreviousPageSchema>;

export const AgentBrokerResultSchema = Type.Union([
  Type.Object(
    { operation: Type.Literal('scope.describe'), scope: AgentBrokerScopeSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    { operation: Type.Literal('documents.save'), result: SaveResultSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      operation: Type.Union([
        Type.Literal('documents.create'),
        Type.Literal('documents.classify'),
        Type.Literal('documents.authoring'),
        Type.Literal('documents.accept-initial'),
      ]),
      result: DocumentOperationResultSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      operation: Type.Union([Type.Literal('tasks.create'), Type.Literal('tasks.edit')]),
      result: TaskChangeResultSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { operation: Type.Literal('tasks.remove'), result: TaskRemoveResultSchema },
    { additionalProperties: false },
  ),
  /**
   * The proposed change is recorded and waits for the owner (`replaced`: it took the place of the
   * attempt's earlier one that was still open). The agent ends its Turn; the answer continues it.
   */
  Type.Object(
    {
      operation: Type.Literal('tasks.propose-change'),
      result: Type.Object(
        {
          kind: Type.Union([
            Type.Literal('recorded'),
            Type.Literal('replaced'),
            Type.Literal('replayed'),
          ]),
          proposalId: Type.String({ minLength: 1 }),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
  /**
   * The proposal is recorded (`recorded`, `replaced`, or `replayed` for the same one again); it is
   * applied only once the Turn ended and the agent's process is proven stopped, and until then
   * another finish of the Turn replaces it. `changes` names the changed files it carries (what the
   * attempt commit takes besides SpecFlow's own files): `declared` by the agent or `detected`;
   * `gitEnabled: false` when nothing is detected or committed. `notices` are informational and never
   * refuse it (`whitespace-only`: files whose change is only whitespace or line endings, in `paths`;
   * `notes-unaccounted`: open notes given to the Task that nothing was said about yet, named in the
   * message; `notes-left-open`: the result completes the Specification with notes open, which its
   * workflow allows, and the message says how many). `documents` are the documents the finish wrote
   * from the artifacts it handed over; absent when it handed none.
   */
  Type.Object(
    {
      operation: Type.Literal('workflow.finish'),
      result: Type.Object(
        {
          kind: Type.Union([
            Type.Literal('recorded'),
            Type.Literal('replaced'),
            Type.Literal('replayed'),
          ]),
          transition: Type.String(),
          /** The transition escalates: the Task is suspended instead of moving on (see the brief). */
          escalates: Type.Optional(Type.Literal(true)),
          /**
           * An escalating result: what the agent proposed for its work (`--work`), and the
           * disposition the workflow applies without the owner when the Turn ends with work
           * (`work.delegated`); absent `applies`: the owner decides, starting from the proposal.
           */
          work: Type.Optional(
            Type.Object(
              {
                proposed: Type.Optional(AgentFinishWorkSchema),
                applies: Type.Optional(AgentFinishWorkSchema),
              },
              { additionalProperties: false },
            ),
          ),
          changes: Type.Object(
            {
              source: Type.Union([Type.Literal('declared'), Type.Literal('detected')]),
              paths: Type.Array(Type.String(), { maxItems: AGENT_CHANGED_PATHS_MAX }),
              gitEnabled: Type.Boolean(),
            },
            { additionalProperties: false },
          ),
          documents: Type.Optional(
            Type.Array(
              Type.Object(
                {
                  /** Relative to the folder of the step's subject (Specification or Task). */
                  path: Type.String({ minLength: 1 }),
                  type: Type.String({ minLength: 1 }),
                  /**
                   * What this finish did: `unchanged` when the document had the content already, as
                   * after a finish whose answer was lost.
                   */
                  outcome: Type.Union([
                    Type.Literal('created'),
                    Type.Literal('replaced'),
                    Type.Literal('unchanged'),
                  ]),
                  artifact: Type.Object(
                    { title: ArtifactTitleSchema, version: ArtifactVersionNumberSchema },
                    { additionalProperties: false },
                  ),
                },
                { additionalProperties: false },
              ),
              { maxItems: ArtifactLimits.handedOver },
            ),
          ),
          notices: Type.Array(
            Type.Object(
              {
                code: Type.Union([
                  Type.Literal('whitespace-only'),
                  Type.Literal('notes-unaccounted'),
                  Type.Literal('notes-left-open'),
                ]),
                paths: Type.Array(Type.String(), { maxItems: AGENT_CHANGED_PATHS_MAX }),
                message: Type.String(),
              },
              { additionalProperties: false },
            ),
          ),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { operation: Type.Literal('workflow.previous'), result: AgentPreviousPageSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    { operation: Type.Literal('notes.add'), result: AddAgentNoteResultSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      operation: Type.Union([
        Type.Literal('notes.resolve'),
        Type.Literal('notes.reject'),
        Type.Literal('notes.reopen'),
        Type.Literal('notes.retarget'),
        Type.Literal('notes.escalate'),
      ]),
      result: ChangeAgentNoteResultSchema,
    },
    { additionalProperties: false },
  ),
]);
export type AgentBrokerResult = Static<typeof AgentBrokerResultSchema>;

export const AgentBrokerResponseSchema = Type.Union([
  Type.Object(
    { ok: Type.Literal(true), value: AgentBrokerResultSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    { ok: Type.Literal(false), error: AgentBrokerErrorSchema },
    { additionalProperties: false },
  ),
]);
export type AgentBrokerResponse = Static<typeof AgentBrokerResponseSchema>;
