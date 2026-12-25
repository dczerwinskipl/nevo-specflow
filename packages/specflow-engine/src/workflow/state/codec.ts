import { isDeepStrictEqual } from 'node:util';

import { isReturnRecord } from '@nevo/workflow';
import { Type, type TSchema } from 'typebox';
import { Value } from 'typebox/value';

import {
  CATALOGUE_ID_PATTERN,
  FINDING_CHANGES,
  FINDING_PLACE_MAX_LENGTH,
  FINDING_TEXT_MAX_LENGTH,
  FindingIdSchema,
  FindingSeveritySchema,
  SESSION_POLICIES,
} from '@nevo/specflow-contracts/documents';

import { sha256Hex } from '../../hash';
import { WorkflowError } from '../errors';
import {
  ABANDON_REASON_MAX,
  ARTIFACTS_MAX,
  ARTIFACT_MAX,
  FEEDBACK_MAX,
  RESOURCE_BYTES_MAX,
  RUN_RECORD_GUARD_BYTES,
  TASK_ID_PATTERN_SOURCE,
  TASKS_PER_SPECIFICATION_MAX,
} from '../limits';
import type { FindingDecision } from './finding-decision';
import type {
  AgentWorkMode,
  SpecificationExecutionRecord,
  TaskRunRecord,
  WorkflowRun,
} from './model';
import { parsedOnce } from './parsed-texts';
import { openPersistedSchema } from './persisted-schema';
import {
  checkedText,
  corrupt,
  NewerFormatError,
  parseYaml,
  refuseNewerVersion,
  yamlOf,
} from './record-text';
import { runEntryFileName, splitRun, type RunEntry, type RunState } from './run-history';
import { definitionToStore, serializeRunWorkflow } from './run-workflow';

/**
 * Text format of a stored run: YAML files, reviewed and committed with the Specification.
 *
 * - The state (`.execution/specification.yaml`, `.execution/tasks/<id>.yaml`): whose run it is, its
 *   pinned workflow, its position, the active attempt and the number of its last history entry.
 * - An entry (`.execution/history/specification/<sequence>.yaml`,
 *   `.execution/history/tasks/<id>/<sequence>.yaml`): one ended attempt or one return, with whose run
 *   it belongs to.
 * - The definition the run started with (`workflow.yaml` beside those entries, `./run-workflow.ts`).
 * - A finding decision (`<finding>.decision.yaml` beside those entries, ADR 0040): what the owner
 *   decided about one finding of the run outside a finish.
 *
 * Reads validate required fields, known property types, and bounds while tolerating unknown or retired
 * keys; a file that fails those checks is `WORKFLOW_STATE_CORRUPT`. On read-modify-write, both
 * top-level and nested unknown keys are preserved when a file is serialized again. The limits come from
 * `../limits`, shared with the operations' input checks. The history has no total limit: any number of
 * entries is valid. Only a file over the corruption guard (`RUN_RECORD_GUARD_BYTES`) fails a read as
 * corrupt, and a change that would serialize such a file is refused before anything is stored.
 */

/**
 * The version of a run's state file. 5: the run carries the definition it started with
 * (`./run-workflow.ts`), so a SpecFlow that does not know the copy refuses the state. 4: a run without
 * one, started before; still read, and written while its definition cannot be found. Before 4, one
 * file held the whole run.
 */
export const EXECUTION_STATE_VERSION = 5;
export const STATE_WITHOUT_DEFINITION_VERSION = 4;
/** The version of the history entries and the finding decisions, unchanged since 4. */
const ENTRY_VERSION = 4;
/** The converter of the previous format, a script of the SpecFlow repository. */
export const RUN_HISTORY_MIGRATION =
  'node tools/migrations/split-run-history.mjs --write <project>';

const id = () => Type.String({ pattern: CATALOGUE_ID_PATTERN });
const text = (maxLength = 4000) => Type.String({ minLength: 1, maxLength });
const sequence = () => Type.Integer({ minimum: 1 });
const timestamp = () => Type.String({ minLength: 20, maxLength: 40 });
const optional = <T extends TSchema>(schema: T) => Type.Optional(schema);
const closed = <T extends Record<string, TSchema>>(properties: T) =>
  Type.Object(properties, { additionalProperties: false });

const PositionSchema = Type.Union([
  closed({ state: Type.Literal('not-started') }),
  closed({ state: Type.Literal('active'), step: id(), attempt: Type.Integer({ minimum: 1 }) }),
  closed({ state: Type.Literal('ready'), step: id() }),
  closed({
    state: Type.Literal('awaiting-confirmation'),
    step: id(),
    attempt: Type.Integer({ minimum: 1 }),
  }),
  closed({
    state: Type.Literal('terminal'),
    outcome: Type.Union([Type.Literal('completed'), Type.Literal('abandoned')]),
  }),
]);

const OwnerActorSchema = closed({
  class: Type.Literal('human'),
  details: closed({
    actorId: text(200),
    trust: Type.Union([Type.Literal('local'), Type.Literal('authenticated')]),
  }),
});

/** An actor: its class and the details SpecFlow records for it (`AgentActor`, `OwnerActor`). */
export const ActorSchema = Type.Union([
  closed({
    class: Type.Literal('agent'),
    details: closed({
      archetype: optional(id()),
      provider: id(),
      providerTitle: optional(text(200)),
      model: optional(text(200)),
      modelTitle: optional(text(200)),
      sessionId: optional(text(200)),
    }),
  }),
  OwnerActorSchema,
]);

const uuid = () =>
  Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' });

const digest = () => Type.String({ pattern: '^[0-9a-f]{64}$' });

/** What a Turn of an agent attempt was started with (`AgentAttemptConfiguration`). */
const turnConfiguration = {
  archetype: optional(closed({ id: Type.String(), title: Type.String() })),
  instructions: optional(
    Type.Union([
      closed({ sha256: digest(), text: Type.String() }),
      closed({ sha256: digest(), textLeftOut: Type.Literal(true) }),
    ]),
  ),
  profile: optional(
    closed({
      path: Type.String(),
      sha256: digest(),
      textLeftOut: optional(Type.Literal(true)),
    }),
  ),
  permissions: optional(
    closed({
      source: Type.Union([Type.Literal('archetype'), Type.Literal('default')]),
      allow: Type.Array(Type.String()),
    }),
  ),
  workMode: optional(
    closed({
      mode: Type.Union(
        (['read-only', 'workspace-write', 'unrestricted'] satisfies AgentWorkMode[]).map((mode) =>
          Type.Literal(mode),
        ),
      ),
      providerModeId: optional(Type.String()),
      title: optional(Type.String()),
    }),
  ),
  sessionPolicy: optional(Type.Union(SESSION_POLICIES.map((policy) => Type.Literal(policy)))),
};

/** The host data of an agent attempt started for agent step execution (`AgentAttemptBinding`). */
const AgentAttemptBindingSchema = closed({
  kind: Type.Literal('agent-attempt'),
  attemptId: uuid(),
  workspaceId: uuid(),
  contextDigest: optional(Type.String({ pattern: '^[0-9a-f]{64}$' })),
  launch: optional(
    closed({
      session: Type.Union([Type.Literal('fresh'), Type.Literal('reuse')]),
      effort: optional(Type.String({ minLength: 1, maxLength: 64 })),
    }),
  ),
  reportedModel: optional(text(200)),
  // Only in a run that carries its definition: the state version of such a run keeps out a SpecFlow
  // that does not know the field, so the entries keep their version.
  configuration: optional(closed(turnConfiguration)),
  configurationChanges: optional(
    Type.Array(
      closed({
        at: timestamp(),
        ...turnConfiguration,
        removed: optional(
          Type.Array(
            Type.Union([
              Type.Literal('archetype'),
              Type.Literal('instructions'),
              Type.Literal('profile'),
              Type.Literal('sessionPolicy'),
            ]),
          ),
        ),
      }),
    ),
  ),
});

/** The host data of a person's attempt: the answers to findings they saved in it (`FindingProgress`). */
const markProperties = { finding: FindingIdSchema, at: timestamp(), actor: OwnerActorSchema };
const FindingProgressSchema = closed({
  kind: Type.Literal('finding-progress'),
  marks: Type.Array(
    Type.Union([
      closed({
        ...markProperties,
        kind: Type.Literal('addressed'),
        text: optional(text(FINDING_TEXT_MAX_LENGTH)),
      }),
      closed({
        ...markProperties,
        kind: Type.Literal('disputed'),
        text: text(FINDING_TEXT_MAX_LENGTH),
      }),
    ]),
    { minItems: 1 },
  ),
});

/**
 * What an agent's finish held for the owner's confirmation applies once confirmed besides its
 * transition (`PendingOwnerDecisions`): its Task status decisions.
 */
const PendingOwnerDecisionsSchema = closed({
  kind: Type.Literal('owner-decisions'),
  taskDecisions: Type.Array(
    closed({
      taskId: Type.String({ pattern: TASK_ID_PATTERN_SOURCE }),
      status: Type.Union([
        Type.Literal('ready'),
        Type.Literal('on-hold'),
        Type.Literal('cancelled'),
      ]),
      reason: optional(text(FEEDBACK_MAX)),
      hold: optional(Type.Integer({ minimum: 1 })),
    }),
    { minItems: 1, maxItems: TASKS_PER_SPECIFICATION_MAX },
  ),
});

const ConfirmationSchema = Type.Union([
  closed({ state: Type.Literal('pending'), hostData: optional(PendingOwnerDecisionsSchema) }),
  closed({
    state: Type.Literal('confirmed'),
    hostData: optional(PendingOwnerDecisionsSchema),
    at: timestamp(),
    actor: ActorSchema,
    requestDigest: optional(Type.String({ pattern: '^[0-9a-f]{64}$' })),
  }),
  closed({
    state: Type.Literal('rejected'),
    hostData: optional(PendingOwnerDecisionsSchema),
    at: timestamp(),
    actor: ActorSchema,
    feedback: text(FEEDBACK_MAX),
    requestDigest: optional(Type.String({ pattern: '^[0-9a-f]{64}$' })),
  }),
]);

/**
 * What a finished attempt's result says about findings (`AttemptFindings`, ADR 0040): the findings it
 * raised, with the ids the Engine gave them, and its changes of the run's findings.
 */
const AttemptFindingsSchema = closed({
  kind: Type.Literal('findings'),
  findings: Type.Array(
    Type.Union([
      closed({
        id: FindingIdSchema,
        change: Type.Literal('raised'),
        place: text(FINDING_PLACE_MAX_LENGTH),
        severity: FindingSeveritySchema,
        text: text(FINDING_TEXT_MAX_LENGTH),
      }),
      closed({
        id: FindingIdSchema,
        change: Type.Union(FINDING_CHANGES.map((change) => Type.Literal(change))),
        text: text(FINDING_TEXT_MAX_LENGTH),
      }),
    ]),
    { minItems: 1 },
  ),
});

const OutcomeSchema = Type.Union([
  closed({
    kind: Type.Literal('transition'),
    transition: id(),
    result: optional(id()),
    feedback: optional(text(FEEDBACK_MAX)),
    artifacts: Type.Array(text(ARTIFACT_MAX), { maxItems: ARTIFACTS_MAX }),
    hostData: optional(AttemptFindingsSchema),
  }),
  closed({ kind: Type.Literal('returned'), to: id(), feedback: optional(text(FEEDBACK_MAX)) }),
  closed({ kind: Type.Literal('abandoned') }),
  closed({ kind: Type.Literal('taken-over') }),
  closed({ kind: Type.Literal('interrupted') }),
]);

const attemptProperties = {
  step: id(),
  attempt: Type.Integer({ minimum: 1 }),
  sequence: sequence(),
  startedAt: timestamp(),
  actor: optional(ActorSchema),
  hostData: optional(Type.Union([AgentAttemptBindingSchema, FindingProgressSchema])),
};

const RunStateSchema = closed({
  workflow: closed({
    id: id(),
    version: Type.Integer({ minimum: 1 }),
    revision: Type.String({ pattern: '^[0-9a-f]{64}$' }),
  }),
  position: PositionSchema,
  lastEntry: Type.Integer({ minimum: 0 }),
  active: optional(closed(attemptProperties)),
  abandonment: optional(
    closed({
      sequence: sequence(),
      at: timestamp(),
      from: PositionSchema,
      actor: ActorSchema,
      reason: text(ABANDON_REASON_MAX),
    }),
  ),
});

const TaskIdSchema = Type.String({ pattern: TASK_ID_PATTERN_SOURCE });

const stateVersion = () =>
  Type.Union([
    Type.Literal(EXECUTION_STATE_VERSION),
    Type.Literal(STATE_WITHOUT_DEFINITION_VERSION),
  ]);

const SpecificationFileSchema = closed({
  version: stateVersion(),
  specId: text(200),
  archetype: id(),
  taskTypes: Type.Union([
    Type.Tuple([Type.Literal('*')]),
    Type.Array(id(), { minItems: 1, maxItems: 64 }),
  ]),
  run: RunStateSchema,
});

const TaskRunFileSchema = closed({
  version: stateVersion(),
  specId: text(200),
  taskId: TaskIdSchema,
  run: RunStateSchema,
});

const entryProperties = {
  version: Type.Literal(ENTRY_VERSION),
  specId: text(200),
  taskId: optional(TaskIdSchema),
};

const EntryFileSchema = Type.Union([
  closed({
    ...entryProperties,
    kind: Type.Literal('attempt'),
    ...attemptProperties,
    endedAt: timestamp(),
    finishedBy: optional(ActorSchema),
    requestDigest: optional(Type.String({ pattern: '^[0-9a-f]{64}$' })),
    outcome: OutcomeSchema,
    confirmation: optional(ConfirmationSchema),
  }),
  closed({
    ...entryProperties,
    kind: Type.Literal('return'),
    sequence: sequence(),
    at: timestamp(),
    from: PositionSchema,
    to: id(),
    feedback: optional(text(FEEDBACK_MAX)),
  }),
]);

/** The owner's decision about a finding of the run its folder belongs to (`FindingDecision`). */
const FindingDecisionFileSchema = closed({
  ...entryProperties,
  kind: Type.Literal('finding-decision'),
  finding: FindingIdSchema,
  state: Type.Union([Type.Literal('rejected'), Type.Literal('risk-accepted')]),
  reason: text(FINDING_TEXT_MAX_LENGTH),
  at: timestamp(),
  actor: ActorSchema,
  after: sequence(),
  during: optional(Type.Literal(true)),
});

function decode(schema: TSchema, value: unknown, what: string, known: number): unknown {
  refuseNewerVersion(value, known, what);
  const version = (value as { version?: unknown } | null)?.version;
  if (typeof version === 'number' && version < STATE_WITHOUT_DEFINITION_VERSION) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The stored ${what} has the format of an earlier SpecFlow version. Convert the project with "${RUN_HISTORY_MIGRATION}" in the SpecFlow repository.`,
    );
  }

  if (!Value.Check(schema, value)) {
    corrupt(what);
  }

  return value;
}

function withoutVersion<T>(value: unknown): T {
  const { version: _version, ...rest } = value as { version: number };

  return rest as T;
}

const SpecificationReadSchema = openPersistedSchema(SpecificationFileSchema);
const TaskRunReadSchema = openPersistedSchema(TaskRunFileSchema);
const EntryReadSchema = openPersistedSchema(EntryFileSchema);
const FindingDecisionReadSchema = openPersistedSchema(FindingDecisionFileSchema);

/** A record with the state of its run in place of the whole run: what its state file holds. */
export type StateOf<T extends RunRecord> = Omit<T, 'run'> & { readonly run: RunState };
type RunRecord = SpecificationExecutionRecord | TaskRunRecord;
/** A parsed file with the sha256 of its text. */
export interface Parsed<T> {
  readonly value: T;
  readonly sha256: string;
}

/** A parsed state; `carriesDefinition`: its version says the run's definition is stored with it. */
export interface ParsedState<T> extends Parsed<T> {
  readonly carriesDefinition: boolean;
}

function parseState<T extends RunRecord>(
  schema: TSchema,
  source: string,
  what: string,
): ParsedState<StateOf<T>> {
  return parsedOnce(what, source, (text) => {
    const file = decode(schema, parseYaml(text, what), what, EXECUTION_STATE_VERSION);
    const value = withoutVersion<StateOf<T>>(file);
    // Tolerated as an unknown key by the schema, but an ended attempt is a history entry.
    if (value.run.active?.endedAt !== undefined || value.run.active?.outcome !== undefined) {
      corrupt(what);
    }

    return {
      value,
      sha256: sha256Hex(text),
      carriesDefinition: (file as { version: number }).version === EXECUTION_STATE_VERSION,
    };
  });
}

export const parseSpecificationState = (
  source: string,
): ParsedState<StateOf<SpecificationExecutionRecord>> =>
  parseState(SpecificationReadSchema, source, 'Specification run');

export const parseTaskRunState = (source: string): ParsedState<StateOf<TaskRunRecord>> =>
  parseState(TaskRunReadSchema, source, 'Task run');

/** Whose run an entry belongs to; a Specification run has no `taskId`. */
export interface EntryOwner {
  readonly specId: string;
  readonly taskId?: string;
}

/** The entry of a file named after `sequence` in the history of `owner`; any other one is corrupt. */
export function parseRunEntry(
  source: string,
  owner: EntryOwner,
  sequence: number,
): Parsed<RunEntry> {
  const what = 'run history entry';
  const refuse = (problem: string): never => {
    const run = owner.taskId === undefined ? 'Specification run' : `run of Task "${owner.taskId}"`;

    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The history entry "${runEntryFileName(sequence)}" of the ${run} ${problem} Restore the state file and its history from Git together.`,
    );
  };

  const read = (text: string) => {
    const {
      specId,
      taskId,
      kind: _kind,
      ...entry
    } = withoutVersion<EntryOwner & { readonly kind: string } & RunEntry>(
      decode(EntryReadSchema, parseYaml(text, what), what, ENTRY_VERSION),
    );

    return { specId, taskId, value: entry, sha256: sha256Hex(text) };
  };

  let parsed: ReturnType<typeof read>;
  try {
    parsed = parsedOnce(what, source, read);
  } catch (error) {
    if (error instanceof WorkflowError && !(error instanceof NewerFormatError)) {
      return refuse(`cannot be read: ${error.message}`);
    }

    throw error;
  }

  if (
    parsed.specId !== owner.specId ||
    parsed.taskId !== owner.taskId ||
    parsed.value.sequence !== sequence
  ) {
    return refuse('holds an entry of another run or place.');
  }

  return parsed;
}

/** The texts a run record is stored as: its state, and its entries by sequence when asked for. */
export interface RunRecordTexts {
  readonly state: string;
  readonly entries: readonly { readonly sequence: number; readonly text: string }[];
  /** The definition the run started with, when the store does not hold it yet. */
  readonly workflow?: string;
}

/**
 * Serialize a record. Only the entries that differ from the same entry of `stored` (the run the store
 * holds now) are returned: an ended entry changes only when its pending confirmation is decided. The
 * history only grows, so a run without an entry `stored` has is refused. A run keeps the definition it
 * started with (`definitionToStore`); one that has none keeps the previous format of its state.
 */
export function serializeRunRecord(record: RunRecord, stored?: WorkflowRun): RunRecordTexts {
  const { state, entries } = splitRun(record.run);
  const known = stored === undefined ? [] : splitRun(stored).entries;
  if (entries.length < known.length) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      'The run to store has lost a part of its history.',
    );
  }

  const definition = definitionToStore(record.run, stored);
  const task = 'taskId' in record;
  const owner: EntryOwner = task
    ? { specId: record.specId, taskId: record.taskId }
    : { specId: record.specId };

  return {
    state: checkedText(
      yamlOf({
        version:
          record.run.definition === undefined
            ? STATE_WITHOUT_DEFINITION_VERSION
            : EXECUTION_STATE_VERSION,
        ...record,
        run: state,
      }),
      RUN_RECORD_GUARD_BYTES,
      task ? parseTaskRunState : parseSpecificationState,
      task ? 'Task run' : 'Specification run',
    ),
    entries: entries
      .filter((entry, index) => !isDeepStrictEqual(entry, known[index]))
      .map((entry) => ({
        sequence: entry.sequence,
        text: checkedText(
          yamlOf({
            version: ENTRY_VERSION,
            ...owner,
            kind: isReturnRecord(entry) ? 'return' : 'attempt',
            ...entry,
          }),
          RUN_RECORD_GUARD_BYTES,
          (text) => parseRunEntry(text, owner, entry.sequence),
          'run history entry',
        ),
      })),
    ...(definition ? { workflow: serializeRunWorkflow(definition, record.run.workflow) } : {}),
  };
}

const FINDING_DECISION = 'finding decision';

/** The decision of a file named after `finding` in the history folder of `owner`; any other one is corrupt. */
export function parseFindingDecision(
  source: string,
  owner: EntryOwner,
  finding: string,
): FindingDecision {
  const {
    specId,
    kind: _kind,
    ...decision
  } = withoutVersion<FindingDecision & { readonly specId: string; readonly kind: string }>(
    decode(
      FindingDecisionReadSchema,
      parseYaml(source, FINDING_DECISION),
      FINDING_DECISION,
      ENTRY_VERSION,
    ),
  );
  if (
    specId !== owner.specId ||
    decision.taskId !== owner.taskId ||
    decision.finding !== finding ||
    decision.actor.class !== 'human'
  ) {
    corrupt(FINDING_DECISION);
  }

  return decision;
}

export function serializeFindingDecision(specId: string, decision: FindingDecision): string {
  const { taskId, ...rest } = decision;
  const owner: EntryOwner = { specId, ...(taskId !== undefined ? { taskId } : {}) };

  return checkedText(
    yamlOf({ version: ENTRY_VERSION, ...owner, kind: 'finding-decision', ...rest }),
    RESOURCE_BYTES_MAX,
    (text) => parseFindingDecision(text, owner, decision.finding),
    FINDING_DECISION,
  );
}
