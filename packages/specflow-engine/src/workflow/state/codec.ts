import { Type, type TSchema } from 'typebox';
import { Value } from 'typebox/value';
import { parse, stringify } from 'yaml';

import { CATALOGUE_ID_PATTERN } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../errors';
import {
  ABANDON_REASON_MAX,
  ARTIFACTS_MAX,
  ARTIFACT_MAX,
  FEEDBACK_MAX,
  RUN_RECORD_GUARD_BYTES,
  TASK_ID_PATTERN_SOURCE,
  TASKS_PER_SPECIFICATION_MAX,
} from '../limits';
import type { SpecificationExecutionRecord, TaskRunRecord } from './model';
import { parsedOnce } from './parsed-texts';
import { openPersistedSchema } from './persisted-schema';

/**
 * Text format of the stored run records (`.execution/specification.yaml`, `.execution/tasks/<id>.yaml`):
 * YAML records, reviewed and committed with the Specification. Reads validate required fields,
 * known property types, and bounds while tolerating unknown or retired keys; a file that fails
 * those checks is `WORKFLOW_STATE_CORRUPT`. On read-modify-write, both top-level and nested unknown
 * keys on untouched objects are preserved when re-serialized (`serializeSpecificationRecord`,
 * `serializeTaskRunRecord`). The limits come from `../limits`, shared with the operations' input
 * checks. The history has no total limit: any number of attempts and returns is valid. Only a file over
 * the corruption guard (`RUN_RECORD_GUARD_BYTES`) fails a read as corrupt, and a change that would
 * serialize such a file is refused before anything is stored.
 */

/** 3: the Task run record holds only the run; the Task itself is its resource (`tasks/resource`). */
export const EXECUTION_STATE_VERSION = 3;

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
  closed({
    class: Type.Literal('human'),
    details: closed({
      actorId: text(200),
      trust: Type.Union([Type.Literal('local'), Type.Literal('authenticated')]),
    }),
  }),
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

const OutcomeSchema = Type.Union([
  closed({
    kind: Type.Literal('transition'),
    transition: id(),
    result: optional(id()),
    feedback: optional(text(FEEDBACK_MAX)),
    artifacts: Type.Array(text(ARTIFACT_MAX), { maxItems: ARTIFACTS_MAX }),
  }),
  closed({ kind: Type.Literal('returned'), to: id(), feedback: optional(text(FEEDBACK_MAX)) }),
  closed({ kind: Type.Literal('abandoned') }),
  closed({ kind: Type.Literal('taken-over') }),
  closed({ kind: Type.Literal('interrupted') }),
]);

const RunSchema = closed({
  workflow: closed({
    id: id(),
    version: Type.Integer({ minimum: 1 }),
    revision: Type.String({ pattern: '^[0-9a-f]{64}$' }),
  }),
  position: PositionSchema,
  attempts: Type.Array(
    closed({
      step: id(),
      attempt: Type.Integer({ minimum: 1 }),
      sequence: sequence(),
      startedAt: timestamp(),
      actor: optional(ActorSchema),
      hostData: optional(AgentAttemptBindingSchema),
      endedAt: optional(timestamp()),
      finishedBy: optional(ActorSchema),
      requestDigest: optional(Type.String({ pattern: '^[0-9a-f]{64}$' })),
      outcome: optional(OutcomeSchema),
      confirmation: optional(ConfirmationSchema),
    }),
  ),
  returns: Type.Array(
    closed({
      sequence: sequence(),
      at: timestamp(),
      from: PositionSchema,
      to: id(),
      feedback: optional(text(FEEDBACK_MAX)),
    }),
  ),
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
  run: RunSchema,
});

const TaskRunFileSchema = closed({
  version: Type.Literal(EXECUTION_STATE_VERSION),
  specId: text(200),
  taskId: TaskIdSchema,
  run: RunSchema,
});

function corrupt(what: string): never {
  throw new WorkflowError('WORKFLOW_STATE_CORRUPT', `The stored ${what} is not valid.`);
}

function decode(schema: TSchema, value: unknown, what: string): unknown {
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

export function serializeSpecificationRecord(record: SpecificationExecutionRecord): string {
  return checkedText(
    yamlOf({ version: EXECUTION_STATE_VERSION, ...record }),
    RUN_RECORD_GUARD_BYTES,
    parseSpecificationRecord,
    'Specification run',
  );
}

export function parseSpecificationRecord(source: string): SpecificationExecutionRecord {
  return parsedOnce('specification', source, (text) =>
    withoutVersion(
      decode(SpecificationReadSchema, parseYaml(text, 'Specification run'), 'Specification run'),
    ),
  );
}

export function serializeTaskRunRecord(record: TaskRunRecord): string {
  return checkedText(
    yamlOf({ version: EXECUTION_STATE_VERSION, ...record }),
    RUN_RECORD_GUARD_BYTES,
    parseTaskRunRecord,
    'Task run',
  );
}

export function parseTaskRunRecord(source: string): TaskRunRecord {
  return parsedOnce('task', source, (text) =>
    withoutVersion(decode(TaskRunReadSchema, parseYaml(text, 'Task run'), 'Task run')),
  );
}
