import {
  FINDING_PLACE_MAX_LENGTH,
  FINDING_SEVERITIES,
  FINDING_TEXT_MAX_LENGTH,
  FINDINGS_PER_FINISH_MAX_BYTES,
  FindingEntriesSchema,
  FindingEntrySchema,
  type FindingEntry,
} from '@nevo/specflow-contracts/documents';
import { Type, type TSchema } from 'typebox';
import { Value } from 'typebox/value';

import { WorkflowError } from './errors';
import {
  ARTIFACTS_MAX,
  ARTIFACT_MAX,
  FEEDBACK_MAX,
  TASKS_PER_FINISH_MAX,
  TASKS_PER_SPECIFICATION_MAX,
} from './limits';
import { ActorSchema } from './state/codec';

/**
 * The shape of the caller input of the operations, checked before anything is planned, so a value of
 * the wrong type is refused as `WORKFLOW_INPUT_INVALID` instead of failing as a `TypeError` deep in
 * the planning, and the size limits the stored records impose (`./limits`), checked before anything
 * changes. The workflow rules (allowed results, required feedback) are the coordinator's.
 */

/** What a finish hands over to the next step. */
export interface FinishInput {
  readonly result?: string;
  readonly feedback?: string;
  readonly artifacts?: readonly string[];
  /** The findings it raises, and what it says about the run's findings (ADR 0040, `./findings`). */
  readonly findings?: readonly FindingEntry[];
}

const TaskDecisionSchema = Type.Object({
  taskId: Type.String(),
  status: Type.String(),
  reason: Type.Optional(Type.String()),
});

const FinishInputSchema = Type.Object({
  result: Type.Optional(Type.String()),
  feedback: Type.Optional(Type.String()),
  artifacts: Type.Optional(Type.Array(Type.String(), { maxItems: ARTIFACTS_MAX })),
  findings: Type.Optional(FindingEntriesSchema),
  tasks: Type.Optional(
    Type.Array(
      Type.Object({
        id: Type.String(),
        title: Type.String(),
        summary: Type.Optional(Type.String()),
        type: Type.String(),
        dependsOn: Type.Optional(Type.Array(Type.String())),
      }),
      { maxItems: TASKS_PER_FINISH_MAX },
    ),
  ),
  taskDecisions: Type.Optional(
    Type.Array(TaskDecisionSchema, { maxItems: TASKS_PER_SPECIFICATION_MAX }),
  ),
});

function invalidInput(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', message);
}

function assertShape(schema: TSchema, value: unknown, what: string): void {
  if (!Value.Check(schema, value)) {
    invalidInput(`The ${what} does not have the expected shape.`);
  }
}

/** Most unknown fields a refusal names, and the longest name it repeats. */
const UNKNOWN_FIELDS_MAX = 5;
const FIELD_NAME_MAX = 80;
/** Characters that would change how a text reads: the quote around it, controls, invisible formatting. */
const UNPRINTABLE = /["\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu;

/** A field name of the input, as a message may repeat it: bounded, unprintable characters as codes. */
function inputName(name: string): string {
  const cut = name.length > FIELD_NAME_MAX ? `${name.slice(0, FIELD_NAME_MAX)}…` : name;

  return `"${cut.replace(UNPRINTABLE, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`)}"`;
}

const FINDING_FIELDS = FindingEntrySchema.properties;

/** What a field of a finding entry takes. */
function expectedOf(field: string): string {
  switch (field) {
    case 'id':
      return 'the id of a finding, for example F3';
    case 'severity':
      return `one of ${FINDING_SEVERITIES.join(', ')}`;
    default:
      return `a text of 1 to ${String(field === 'place' ? FINDING_PLACE_MAX_LENGTH : FINDING_TEXT_MAX_LENGTH)} characters`;
  }
}

/**
 * The findings of a finish input, refused by the first entry of the wrong shape and its fields. The
 * list is a file the caller wrote, so its field names are repeated ({@link inputName}), its values
 * never.
 */
function assertFindingsShape(findings: unknown): void {
  if (findings === undefined) {
    return;
  }

  if (!Array.isArray(findings)) {
    invalidInput('The findings must be a list of entries.');
  }

  for (const [index, entry] of (findings as readonly unknown[]).entries()) {
    const position = `Finding entry ${String(index + 1)}`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      invalidInput(
        `${position} must be fields with their values, for example "id" and "verified".`,
      );
    }

    const fields = entry as Readonly<Record<string, unknown>>;
    const unknown = Object.keys(fields).filter((field) => !Object.hasOwn(FINDING_FIELDS, field));
    const problems = [
      ...(unknown.length > 0
        ? [
            `it does not know ${unknown.slice(0, UNKNOWN_FIELDS_MAX).map(inputName).join(', ')}${unknown.length > UNKNOWN_FIELDS_MAX ? ` and ${String(unknown.length - UNKNOWN_FIELDS_MAX)} more fields` : ''} (allowed: ${Object.keys(FINDING_FIELDS).join(', ')})`,
          ]
        : []),
      ...Object.entries(FINDING_FIELDS).flatMap(([field, schema]) =>
        fields[field] === undefined || Value.Check(schema, fields[field])
          ? []
          : [`"${field}" must be ${expectedOf(field)}`],
      ),
    ];
    if (problems.length > 0) {
      const id = fields.id;
      const named =
        Value.Check(FINDING_FIELDS.id, id) && id !== undefined ? ` (${String(id)})` : '';
      invalidInput(`${position}${named} is not valid: ${problems.join('; ')}.`);
    }
  }

  // Measured once every entry is a flat record of texts: a list from a YAML file may hold anything.
  const bytes = Buffer.byteLength(JSON.stringify(findings), 'utf8');
  if (bytes > FINDINGS_PER_FINISH_MAX_BYTES) {
    const kib = (size: number) => `${String(Math.ceil(size / 1024))} KiB`;
    invalidInput(
      `The findings of this finish take ${kib(bytes)}; one finish carries at most ${kib(FINDINGS_PER_FINISH_MAX_BYTES)}. Shorten their texts and keep every entry: one sentence is enough for a finding you settle, and long material belongs in a document the text names.`,
    );
  }
}

/** The finish input of `finishStep`. */
export function assertFinishInputShape(input: unknown): void {
  assertFindingsShape((input as { readonly findings?: unknown } | null | undefined)?.findings);
  assertShape(FinishInputSchema, input, 'finish input');
}

/** The decision of `setTaskStatus`. */
export function assertTaskDecisionShape(decision: unknown): void {
  assertShape(TaskDecisionSchema, decision, 'Task decision');
}

/**
 * The actor of a command comes from trusted Runtime/CLI context; one the stored records cannot hold
 * is refused before anything is planned.
 */
export function assertActorShape(actor: unknown): void {
  if (!Value.Check(ActorSchema, actor)) {
    throw new WorkflowError('WORKFLOW_EXECUTOR_NOT_ALLOWED', 'The actor is not a valid actor.');
  }
}

/** Feedback is stored trimmed; it must fit the stored limit. */
export function assertFeedback(feedback: string | undefined): void {
  if (feedback !== undefined && feedback.trim().length > FEEDBACK_MAX) {
    invalidInput(`The feedback is longer than ${FEEDBACK_MAX} characters.`);
  }
}

/** The finish input must fit the stored attempt record, so it is checked before anything changes. */
export function assertFinishInput(input: FinishInput): void {
  assertFeedback(input.feedback);
  const artifacts = input.artifacts ?? [];
  if (artifacts.length > ARTIFACTS_MAX) {
    invalidInput(`At most ${ARTIFACTS_MAX} artifacts can be named.`);
  }

  for (const artifact of artifacts) {
    if (!artifact.trim() || artifact.length > ARTIFACT_MAX) {
      invalidInput(`An artifact must be a non-empty text of at most ${ARTIFACT_MAX} characters.`);
    }
  }
}
