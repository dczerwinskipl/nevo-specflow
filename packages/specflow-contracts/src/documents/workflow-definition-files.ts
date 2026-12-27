import { Type, type Static } from 'typebox';

import {
  DEFINITION_INSTRUCTIONS_MAX_BYTES,
  DEFINITION_SHORT_TEXT_MAX_BYTES,
  catalogueId,
  instructionsText,
  shortText,
  utf8ByteLength,
} from './definition-schema-parts';

/**
 * Definition files of deterministic execution (`.nevo/definitions/<kind>/<id>.yaml`): workflows, agent
 * archetypes and task types. They follow the same rules as the documents kinds (one file is one entity,
 * a schema per `schemaVersion`, cross-file checks belong to the Engine loader). Rules:
 * `docs/architecture/workflow/workflow-kernel.md`.
 */

const WORKFLOW_FILE_SCHEMA_VERSION = 1;

const header = <TKind extends string>(kind: TKind) => ({
  /** Lets editors bind the file to the published JSON Schema. */
  $schema: Type.Optional(Type.String()),
  kind: Type.Literal(kind),
  schemaVersion: Type.Literal(WORKFLOW_FILE_SCHEMA_VERSION),
});

/** A short single-line display text (a workflow, step or transition title or label). */
const title = () =>
  Type.String({ minLength: 1, maxLength: 200, pattern: '^[^\\r\\n]*\\S[^\\r\\n]*$' });

/** Step, transition and result ids: the catalogue id shape, unique inside one workflow. */
const localId = () => catalogueId();

/**
 * Effects a Specification transition or return applies to the Specification's Tasks in the same
 * durable change. `approve-draft-tasks` makes every `draft` Task `ready` (typically on the pass of a
 * breakdown review). Closed today; a new effect is a new variant here and an Engine handler.
 */
export const WORKFLOW_EFFECTS = ['approve-draft-tasks'] as const;
export type WorkflowEffect = (typeof WORKFLOW_EFFECTS)[number];

const effects = () =>
  Type.Optional(
    Type.Array(Type.Union(WORKFLOW_EFFECTS.map((effect) => Type.Literal(effect))), {
      uniqueItems: true,
      maxItems: WORKFLOW_EFFECTS.length,
    }),
  );

/** The Task events a wait-step transition can be taken on (`on`). */
export const WAIT_TRIGGERS = ['tasks-finished', 'task-escalated'] as const;
export type WaitTrigger = (typeof WAIT_TRIGGERS)[number];

export const WorkflowTransitionTargetFileSchema = Type.Union([
  Type.Object({ step: localId() }, { additionalProperties: false }),
  Type.Object(
    { terminal: Type.Union([Type.Literal('completed'), Type.Literal('abandoned')]) },
    { additionalProperties: false },
  ),
]);

/**
 * What a result says about the work its step judged: `passes` it on, or `returns` it to be corrected.
 * A result that judges nothing has no verdict.
 */
export type TransitionVerdict = 'passes' | 'returns';
/** An optional `TransitionVerdict`, in a definition file and in every projection of a result. */
export const TransitionVerdictSchema = Type.Optional(
  Type.Union([Type.Literal('passes'), Type.Literal('returns')]),
);

export const WorkflowTransitionFileSchema = Type.Object(
  {
    id: localId(),
    /**
     * The result that selects this transition. A step has either exactly one transition without a
     * result, or only transitions with distinct results; the Engine checks that.
     */
    result: Type.Optional(localId()),
    label: Type.Optional(title()),
    to: WorkflowTransitionTargetFileSchema,
    /** `auto` lets the Runtime start the next step without the owner; default `owner-action`. */
    continuation: Type.Optional(Type.Union([Type.Literal('auto'), Type.Literal('owner-action')])),
    /** Default `optional`. */
    feedback: Type.Optional(Type.Union([Type.Literal('required'), Type.Literal('optional')])),
    /**
     * What this result says about the work the step judged; independent of `feedback`. Once one
     * result of a step declares it, only declared verdicts count there: a result without one judges
     * nothing. In a step that declares none, the verdicts are read from which results need feedback.
     * Work-step results that do not escalate only (checked by the Engine).
     */
    verdict: TransitionVerdictSchema,
    effects: effects(),
    /**
     * `owner`: an agent's proposal for this transition is not applied by the agent; the owner
     * confirms it. A person's own finish needs no confirmation. Work-step transitions only (checked
     * by the Engine).
     */
    confirmation: Type.Optional(Type.Literal('owner')),
    /**
     * Task workflows only: finishing with this transition escalates to the Specification. The Task
     * goes `on-hold` with the feedback as its reason, and the Specification gets the attention item
     * `task-escalated`. Requires `feedback: required` and a step target (checked by the Engine).
     */
    escalate: Type.Optional(Type.Boolean()),
    /**
     * Escalating transitions of a Task work step only (checked by the Engine): what an agent may do
     * with its uncommitted work when it suspends the step with this transition, without the owner.
     * `delegated` names the dispositions SpecFlow applies without the owner: `commit` (as work in
     * progress), `set-aside`, `discard`. The agent's `workflow finish --work` names one; without it
     * a set holding exactly one of `commit` and `set-aside` applies that one. `discard` is never
     * implicit: only an explicit `--work discard` applies it. Anything else waits for the owner's
     * Confirm (with the agent's proposal preselected) or Reject (continue).
     */
    work: Type.Optional(
      Type.Object(
        {
          delegated: Type.Array(
            Type.Union([
              Type.Literal('commit'),
              Type.Literal('set-aside'),
              Type.Literal('discard'),
            ]),
            { minItems: 1, maxItems: 3, uniqueItems: true },
          ),
        },
        { additionalProperties: false },
      ),
    ),
    /**
     * Wait steps only: the Task event that takes this transition. `tasks-finished` (the default for
     * a wait-step transition without `on`) when every Task is closed; `task-escalated` when a Task
     * escalated to the Specification (needs a step target and `feedback: required`, filled by the
     * Engine). A wait step has exactly one `tasks-finished` transition and at most one per trigger
     * (checked by the Engine).
     */
    on: Type.Optional(Type.Union(WAIT_TRIGGERS.map((trigger) => Type.Literal(trigger)))),
  },
  { additionalProperties: false },
);
export type WorkflowTransitionFile = Static<typeof WorkflowTransitionFileSchema>;

const stepCommon = () => ({
  id: localId(),
  title: title(),
  purpose: shortText(),
  instructions: Type.Optional(instructionsText()),
  transitions: Type.Array(WorkflowTransitionFileSchema, { minItems: 1, maxItems: 16 }),
});

/**
 * The gate types a step may declare: `document` (a registered document with declared conditions) and
 * `notes` (no open agent note in a scope). Closed; a new type is a variant here and an Engine evaluator.
 */
export const WORKFLOW_GATE_TYPES = ['document', 'notes'] as const;
export type WorkflowGateType = (typeof WORKFLOW_GATE_TYPES)[number];

/**
 * Where a `document` gate looks: the run's own subject (default), the Specification, or (`drafts`,
 * only in an exit gate of a step that produces Tasks) each draft Task the step owns after the finish.
 */
export const WORKFLOW_GATE_SCOPES = ['subject', 'specification', 'drafts'] as const;
export type WorkflowGateScope = (typeof WORKFLOW_GATE_SCOPES)[number];

/**
 * What a `document` gate requires of the content: `non-baseline`, the document that satisfies the
 * gate no longer holds only the initial content the Engine wrote (its file differs from the entry's
 * `baselineRevision`, or the initial content was accepted, which removes it). One more condition on
 * that one document, not a rule over every document of the type.
 */
export const WORKFLOW_GATE_CONTENT = ['non-baseline'] as const;
export type WorkflowGateContent = (typeof WORKFLOW_GATE_CONTENT)[number];

/**
 * A `document` gate: satisfied when the scope (the Task or the Specification the run drives, or the
 * Specification of a Task) registers ONE document of `documentType` that meets every condition
 * together: its file exists and can be read, it has a Markdown heading with each `requiredSections`
 * text (case-insensitive) and, with `content: non-baseline`, it is past its initial content. Other
 * documents of the type do not matter. A `drafts` scope (exit gates of a step that produces Tasks
 * only) requires it of each draft Task the step owns after the finish, in that Task's own scope
 * (checked by the Engine).
 */
const documentGateFields = () => ({
  /** Names the gate in projections and refusals; default `entry-<n>` or `exit-<n>` (from 1). */
  id: Type.Optional(localId()),
  label: Type.Optional(title()),
  type: Type.Literal('document'),
  documentType: catalogueId(),
  /** Default `subject`. `drafts`: only in an exit gate of a step that produces Tasks. */
  scope: Type.Optional(Type.Union(WORKFLOW_GATE_SCOPES.map((scope) => Type.Literal(scope)))),
  /** Absent: any content counts. */
  content: Type.Optional(Type.Union(WORKFLOW_GATE_CONTENT.map((value) => Type.Literal(value)))),
  requiredSections: Type.Optional(
    /** Heading texts; each has a non-whitespace character. */
    Type.Array(Type.String({ minLength: 1, maxLength: 200, pattern: '\\S' }), {
      minItems: 1,
      maxItems: 32,
      uniqueItems: true,
    }),
  ),
});

/**
 * Which open agent notes a `notes` gate looks at: those whose effective target is the whole
 * Specification (`specification`, the default; a note about a Task that was removed, cancelled or
 * finished counts, ADR 0032), or every open note of the Specification (`all`).
 */
export const WORKFLOW_NOTES_GATE_SCOPES = ['specification', 'all'] as const;
export type WorkflowNotesGateScope = (typeof WORKFLOW_NOTES_GATE_SCOPES)[number];

/**
 * A `notes` gate: satisfied when the Specification has no effectively open agent note in its scope,
 * judged on every note (never on a brief's shortened list). It is fixed by resolving, rejecting
 * (with a reason) or retargeting the notes it names; a workflow that declares none is never held by
 * notes.
 */
const notesGateFields = () => ({
  id: Type.Optional(localId()),
  label: Type.Optional(title()),
  type: Type.Literal('notes'),
  /** Default `specification`. */
  scope: Type.Optional(Type.Union(WORKFLOW_NOTES_GATE_SCOPES.map((scope) => Type.Literal(scope)))),
});

/** Only for the transitions of these results (declared on the step, checked by the Engine). */
const gateWhen = () =>
  Type.Optional(Type.Array(localId(), { minItems: 1, maxItems: 16, uniqueItems: true }));

/** Checked before the step starts (a resume is not a start). */
export const WorkflowEntryGateFileSchema = Type.Union([
  Type.Object(documentGateFields(), { additionalProperties: false }),
  Type.Object(notesGateFields(), { additionalProperties: false }),
]);
export type WorkflowEntryGateFile = Static<typeof WorkflowEntryGateFileSchema>;

/** Checked before a finish is recorded. */
export const WorkflowExitGateFileSchema = Type.Union([
  Type.Object({ ...documentGateFields(), when: gateWhen() }, { additionalProperties: false }),
  Type.Object({ ...notesGateFields(), when: gateWhen() }, { additionalProperties: false }),
]);
export type WorkflowExitGateFile = Static<typeof WorkflowExitGateFileSchema>;

/** Work done by an agent (through an agent archetype), by a person, or by either. */
export const WorkflowWorkStepFileSchema = Type.Object(
  {
    ...stepCommon(),
    kind: Type.Literal('work'),
    /**
     * Who may do the step: `[agent, human]` lets the owner do an agent step by hand, `[human]` is a
     * human-only gate (for example acceptance). Each class at most once.
     */
    executors: Type.Array(Type.Union([Type.Literal('agent'), Type.Literal('human')]), {
      minItems: 1,
      maxItems: 2,
      uniqueItems: true,
    }),
    /** Preferred agent archetype; required exactly when an agent may do the step (checked by the Engine). */
    archetype: Type.Optional(catalogueId()),
    /** `interactive`: the step is a conversation with the owner (for example gathering requirements). */
    interaction: Type.Optional(
      Type.Union([Type.Literal('interactive'), Type.Literal('autonomous')]),
    ),
    /** `tasks`: finishing the step creates the Specification's Tasks from the finish input. */
    produces: Type.Optional(Type.Literal('tasks')),
    /**
     * The step's session group: a new agent attempt prefers to continue the newest Session of the
     * same run in which an agent of the step's archetype, or of any step of the same group, worked;
     * a new Session while there is none. Only a preference: the archetype's `sessionPolicy` decides
     * what is allowed. Absent: only the archetype's own Sessions count. Only on a step an agent may
     * do (checked by the Engine).
     */
    sessionGroup: Type.Optional(localId()),
    /**
     * `edit`: an agent attempt of this step may change its Task's scope, the main document
     * `task.md`. Absent: `task.md` is read-only for the step's agent attempts (the owner's writes
     * are unchanged). Only on a step of a Task workflow (checked by the Engine).
     */
    taskScope: Type.Optional(Type.Literal('edit')),
    /** Must hold before the step starts; a refused start writes nothing. */
    entryGates: Type.Optional(Type.Array(WorkflowEntryGateFileSchema, { maxItems: 16 })),
    /**
     * Must hold before the step finishes with a transition they apply to (`when`); a refused finish
     * writes nothing.
     */
    exitGates: Type.Optional(Type.Array(WorkflowExitGateFileSchema, { maxItems: 16 })),
  },
  { additionalProperties: false },
);

/** A Specification step that completes on its own when every Task of the Specification is terminal. */
export const WorkflowWaitStepFileSchema = Type.Object(
  { ...stepCommon(), kind: Type.Literal('wait-for-tasks') },
  { additionalProperties: false },
);

export const WorkflowStepFileSchema = Type.Union([
  WorkflowWorkStepFileSchema,
  WorkflowWaitStepFileSchema,
]);
export type WorkflowStepFile = Static<typeof WorkflowStepFileSchema>;

/** A step the owner may return to from any non-terminal position ("back to the table"). */
export const WorkflowReturnFileSchema = Type.Object(
  {
    step: localId(),
    label: Type.Optional(title()),
    /** Default `required`: a return always says what changed. */
    feedback: Type.Optional(Type.Union([Type.Literal('required'), Type.Literal('optional')])),
    effects: effects(),
  },
  { additionalProperties: false },
);

const signalRounds = (description: string) =>
  Type.Optional(Type.Integer({ minimum: 1, maximum: 100, description }));

export const FindingSignalsFileSchema = Type.Object(
  {
    addressedRounds: signalRounds(
      'Signal a finding still open after this many rounds that followed a reported fix (default 2).',
    ),
    samePlaceRounds: signalRounds(
      'Signal blocking findings raised at one place in this many rounds (default 3).',
    ),
    roundsWithoutProgress: signalRounds(
      'Signal this many latest rounds that closed no open blocking finding while no fix of one was reported (default 1).',
    ),
    returnsToOwner: signalRounds(
      'Leave the work to the owner after results sent it back this many times (default 3).',
    ),
  },
  { additionalProperties: false },
);

export const WorkflowDefinitionFileSchema = Type.Object(
  {
    ...header('workflow'),
    id: catalogueId(),
    version: Type.Integer({ minimum: 1 }),
    title: title(),
    description: shortText(),
    /** What the workflow drives: a whole Specification or one Task. */
    subject: Type.Union([Type.Literal('specification'), Type.Literal('task')]),
    entryStep: localId(),
    steps: Type.Array(WorkflowStepFileSchema, { minItems: 1, maxItems: 32 }),
    returns: Type.Optional(Type.Array(WorkflowReturnFileSchema, { maxItems: 32 })),
    /** When repeated findings of a step are signalled to the owner; each has a default (2, 3, 1, 3). */
    findingSignals: Type.Optional(FindingSignalsFileSchema),
    /**
     * `allow`: the Specification may complete while agent notes are open and unaccounted for; they
     * stay open and readable in the ended Specification, and the finish says how many. Absent: the
     * completion waits for every one. Open decision requests always hold it. Only in a Specification
     * workflow (checked by the Engine).
     */
    openNotesAtCompletion: Type.Optional(Type.Literal('allow')),
  },
  { additionalProperties: false },
);
export type WorkflowDefinitionFile = Static<typeof WorkflowDefinitionFileSchema>;

/** A provider id (`claude`, `codex`, `antigravity`, ...): open, the Runtime decides which are available. */
const providerId = () => catalogueId();

export const AgentArchetypePermissionsFileSchema = Type.Object(
  {
    allow: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
      maxItems: 64,
      uniqueItems: true,
    }),
  },
  { additionalProperties: false },
);
export type AgentArchetypePermissionsFile = Static<typeof AgentArchetypePermissionsFileSchema>;

export const AgentArchetypeProviderFileSchema = Type.Object(
  {
    provider: providerId(),
    /** Absent: the provider is known for this archetype but no model is chosen yet. */
    model: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    effort: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    /**
     * Tools the Runtime lets an agent Turn of this archetype use on this provider without a
     * permission prompt: provider-specific read-only tool and command rules, opaque to the Engine.
     */
    permissions: Type.Optional(AgentArchetypePermissionsFileSchema),
  },
  { additionalProperties: false },
);
export type AgentArchetypeProviderFile = Static<typeof AgentArchetypeProviderFileSchema>;

/** Which Sessions an agent archetype may work in (`sessionPolicy`); `any` when absent. */
export const SESSION_POLICIES = ['any', 'own', 'fresh'] as const;
export type SessionPolicy = (typeof SESSION_POLICIES)[number];

export const AgentArchetypeDefinitionFileSchema = Type.Object(
  {
    ...header('agent-archetype'),
    id: catalogueId(),
    title: title(),
    description: shortText(),
    /**
     * The agent profile: how the role works (its duties, working rules and definition of done), as
     * the path of an instructions file from the root of the repository the agent works in (for
     * example `.agents/skills/reviewer/SKILL.md`). The brief tells the agent to read and follow it
     * before starting; it never widens permissions or overrides SpecFlow's rules. The path is
     * checked when the definition loads ({@link agentProfilePathProblem}); the file is resolved in
     * the attempt's checkout at every start and Continue, and a missing one refuses the Turn.
     */
    profile: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    instructions: Type.Optional(instructionsText()),
    /**
     * Which Sessions an agent of this archetype may work in when a new attempt starts: `any` (the
     * default) any Session the start offers; `own` only a Session in which, in the same run, only
     * agents of this archetype worked; `fresh` always a new Session. A new Session is always
     * allowed.
     */
    sessionPolicy: Type.Optional(
      Type.Union([Type.Literal('any'), Type.Literal('own'), Type.Literal('fresh')]),
    ),
    /**
     * Whether an agent of this archetype may search the web and read public pages. Absent: `true`,
     * unless the project switched it off (`sessions.web.enabled`), which this never overrides.
     */
    webAccess: Type.Optional(Type.Boolean()),
    /** The provider a fresh Session of this archetype starts with. */
    preferredProvider: Type.Optional(providerId()),
    providers: Type.Array(AgentArchetypeProviderFileSchema, { maxItems: 16 }),
  },
  { additionalProperties: false },
);
export type AgentArchetypeDefinitionFile = Static<typeof AgentArchetypeDefinitionFileSchema>;

/**
 * Why an agent archetype's `profile` cannot name a file of the repository, or `undefined` when it
 * can: it must be a relative path with `/` separators from the repository root, without a drive
 * letter, a backslash, a `:`, an empty, `.` or `..` segment, or glob characters, so it never leaves the
 * repository and always names one file. Whether the file exists is a fact of the checkout the agent
 * works in, checked when the agent starts.
 */
export function agentProfilePathProblem(path: string): string | undefined {
  if (path.startsWith('/') || /^[A-Za-z]:/u.test(path)) {
    return 'it is an absolute path; give the path from the repository root instead';
  }

  if (path.includes('\\')) {
    return 'it uses a backslash; separate folders with "/"';
  }

  if (path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return 'it has an empty, "." or ".." segment; give a plain path inside the repository';
  }

  if (path.includes(':')) {
    return 'it has a ":", as a profile id would; a profile is the path of its instructions file';
  }

  if (/[*?[\]{}]/u.test(path)) {
    return 'it has glob characters; name exactly one file';
  }

  return undefined;
}

export const TaskTypeDefinitionFileSchema = Type.Object(
  {
    ...header('task-type'),
    id: catalogueId(),
    title: title(),
    description: shortText(),
    useWhen: shortText(),
    instructions: Type.Optional(instructionsText()),
    /** The workflow (subject `task`) a Task of this type runs. */
    workflow: catalogueId(),
  },
  { additionalProperties: false },
);
export type TaskTypeDefinitionFile = Static<typeof TaskTypeDefinitionFileSchema>;

/** Every task type of the project. */
export const ANY_TASK_TYPE = '*';

/**
 * How a Specification of an archetype is executed: the workflow of the Specification itself and the
 * task types its Tasks may have (default: any). Each Task still has its own type and workflow.
 */
export const SpecificationExecutionSchema = Type.Object(
  {
    workflow: catalogueId(),
    taskTypes: Type.Optional(
      Type.Union([
        Type.Tuple([Type.Literal(ANY_TASK_TYPE)]),
        Type.Array(catalogueId(), { minItems: 1, maxItems: 64, uniqueItems: true }),
      ]),
    ),
  },
  { additionalProperties: false },
);
export type SpecificationExecution = Static<typeof SpecificationExecutionSchema>;

interface TextLimitViolation {
  readonly path: string;
  readonly limitBytes: number;
  readonly actualBytes: number;
}

function collect(entries: readonly [string, string | undefined, number][]): TextLimitViolation[] {
  return entries.flatMap(([path, text, limitBytes]) => {
    if (text === undefined) {
      return [];
    }

    const actualBytes = utf8ByteLength(text);

    return actualBytes > limitBytes ? [{ path, limitBytes, actualBytes }] : [];
  });
}

/** Exact UTF-8 byte check of a workflow file that passed {@link WorkflowDefinitionFileSchema}. */
export function findWorkflowFileLimitViolations(
  file: WorkflowDefinitionFile,
): TextLimitViolation[] {
  return collect([
    ['/description', file.description, DEFINITION_SHORT_TEXT_MAX_BYTES],
    ...file.steps.flatMap((step, index): [string, string | undefined, number][] => [
      [`/steps/${index}/purpose`, step.purpose, DEFINITION_SHORT_TEXT_MAX_BYTES],
      [`/steps/${index}/instructions`, step.instructions, DEFINITION_INSTRUCTIONS_MAX_BYTES],
    ]),
  ]);
}

export function findAgentArchetypeFileLimitViolations(
  file: AgentArchetypeDefinitionFile,
): TextLimitViolation[] {
  return collect([
    ['/description', file.description, DEFINITION_SHORT_TEXT_MAX_BYTES],
    ['/instructions', file.instructions, DEFINITION_INSTRUCTIONS_MAX_BYTES],
  ]);
}

export function findTaskTypeFileLimitViolations(
  file: TaskTypeDefinitionFile,
): TextLimitViolation[] {
  return collect([
    ['/description', file.description, DEFINITION_SHORT_TEXT_MAX_BYTES],
    ['/useWhen', file.useWhen, DEFINITION_SHORT_TEXT_MAX_BYTES],
    ['/instructions', file.instructions, DEFINITION_INSTRUCTIONS_MAX_BYTES],
  ]);
}
