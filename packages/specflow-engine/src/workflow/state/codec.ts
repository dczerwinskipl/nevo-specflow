import { isDeepStrictEqual } from 'node:util';

import { isReturnRecord } from '@nevo/workflow';
import { Type, type TSchema } from 'typebox';
import { Value } from 'typebox/value';
import { parse, stringify } from 'yaml';

import {
  CATALOGUE_ID_PATTERN,
  FINDING_CHANGES,
  FINDING_PLACE_MAX_LENGTH,
  FINDING_TEXT_MAX_LENGTH,
  FindingIdSchema,
  FindingSeveritySchema,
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
import type { SpecificationExecutionRecord, TaskRunRecord, WorkflowRun } from './model';
import { parsedOnce } from './parsed-texts';
import { openPersistedSchema } from './persisted-schema';
import { runEntryFileName, splitRun, type RunEntry, type RunState } from './run-history';

/**
 * Text format of a stored run: YAML files, reviewed and committed with the Specification.
 *
 * - The state (`.execution/specification.yaml`, `.execution/tasks/<id>.yaml`): whose run it is, its
 *   pinned workflow, its position, the active attempt and the number of its last history entry.
 * - An entry (`.execution/history/specification/<sequence>.yaml`,
 *   `.execution/history/tasks/<id>/<sequence>.yaml`): one ended attempt or one return, with whose run
 *   it belongs to.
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

/** 4: a run is its state and one file per history entry; before, one file held the whole run. */
export const EXECUTION_STATE_VERSION = 4;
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

const SpecificationFileSchema = closed({
  version: Type.Literal(EXECUTION_STATE_VERSION),
  specId: text(200),
  archetype: id(),
  taskTypes: Type.Union([
    Type.Tuple([Type.Literal('*')]),
    Type.Array(id(), { minItems: 1, maxItems: 64 }),
  ]),
  run: RunStateSchema,
});

const TaskRunFileSchema = closed({
  version: Type.Literal(EXECUTION_STATE_VERSION),
  specId: text(200),
  taskId: TaskIdSchema,
  run: RunStateSchema,
});

const entryProperties = {
  version: Type.Literal(EXECUTION_STATE_VERSION),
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

function corrupt(what: string): never {
  throw new WorkflowError('WORKFLOW_STATE_CORRUPT', `The stored ${what} is not valid.`);
}

function decode(schema: TSchema, value: unknown, what: string): unknown {
  const version = (value as { version?: unknown } | null)?.version;
  if (typeof version === 'number' && version < EXECUTION_STATE_VERSION) {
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

/** The corruption guard of a stored file (`../limits`) on read. */
function withinBytes(source: string, max: number, what: string): void {
  if (Buffer.byteLength(source, 'utf8') > max) {
    corrupt(what);
  }
}

function parseYaml(source: string, what: string): unknown {
  withinBytes(source, RUN_RECORD_GUARD_BYTES, what);
  try {
    return parse(source, { maxAliasCount: 0 }) as unknown;
  } catch {
    return corrupt(what);
  }
}

function withoutVersion<T>(value: unknown): T {
  const { version: _version, ...rest } = value as { version: number };

  return rest as T;
}

const yamlOf = (value: unknown) => stringify(value, { lineWidth: 0 });

/**
 * The text to store, checked exactly as a later read checks it; nothing invalid is ever written. A
 * text over the corruption guard is a refusal of the change, not corrupt state.
 */
function checkedText(
  text: string,
  maxBytes: number,
  read: (source: string) => unknown,
  what: string,
): string {
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The ${what} would exceed its stored size limit of ${String(maxBytes)} bytes.`,
    );
  }

  try {
    read(text);
  } catch (error) {
    if (error instanceof WorkflowError) {
      throw new WorkflowError('WORKFLOW_STATE_CORRUPT', `The ${what} to store is not valid.`);
    }

    throw error;
  }

  return text;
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

function parseState<T extends RunRecord>(
  schema: TSchema,
  source: string,
  what: string,
): Parsed<StateOf<T>> {
  return parsedOnce(what, source, (text) => {
    const value = withoutVersion<StateOf<T>>(decode(schema, parseYaml(text, what), what));
    // Tolerated as an unknown key by the schema, but an ended attempt is a history entry.
    if (value.run.active?.endedAt !== undefined || value.run.active?.outcome !== undefined) {
      corrupt(what);
    }

    return { value, sha256: sha256Hex(text) };
  });
}

export const parseSpecificationState = (
  source: string,
): Parsed<StateOf<SpecificationExecutionRecord>> =>
  parseState(SpecificationReadSchema, source, 'Specification run');

export const parseTaskRunState = (source: string): Parsed<StateOf<TaskRunRecord>> =>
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
      decode(EntryReadSchema, parseYaml(text, what), what),
    );

    return { specId, taskId, value: entry, sha256: sha256Hex(text) };
  };

  let parsed: ReturnType<typeof read>;
  try {
    parsed = parsedOnce(what, source, read);
  } catch (error) {
    if (error instanceof WorkflowError) {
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
}

/**
 * Serialize a record. Only the entries that differ from the same entry of `stored` (the run the store
 * holds now) are returned: an ended entry changes only when its pending confirmation is decided. The
 * history only grows, so a run without an entry `stored` has is refused.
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

  const task = 'taskId' in record;
  const owner: EntryOwner = task
    ? { specId: record.specId, taskId: record.taskId }
    : { specId: record.specId };

  return {
    state: checkedText(
      yamlOf({ version: EXECUTION_STATE_VERSION, ...record, run: state }),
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
            version: EXECUTION_STATE_VERSION,
            ...owner,
            kind: isReturnRecord(entry) ? 'return' : 'attempt',
            ...entry,
          }),
          RUN_RECORD_GUARD_BYTES,
          (text) => parseRunEntry(text, owner, entry.sequence),
          'run history entry',
        ),
      })),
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
    decode(FindingDecisionReadSchema, parseYaml(source, FINDING_DECISION), FINDING_DECISION),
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
    yamlOf({ version: EXECUTION_STATE_VERSION, ...owner, kind: 'finding-decision', ...rest }),
    RESOURCE_BYTES_MAX,
    (text) => parseFindingDecision(text, owner, decision.finding),
    FINDING_DECISION,
  );
}
