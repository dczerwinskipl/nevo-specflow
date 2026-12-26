import { Type, type Static, type TSchema } from 'typebox';

import { DOCUMENT_PATH_MAX_LENGTH, JSON_SCHEMA_DRAFT_2020_12 } from './definition';
import { CATALOGUE_ID_PATTERN, DOCUMENT_ID_PATTERN, DocumentOriginSchema } from './vocabulary';

/**
 * The files of a Task resource inside a Specification (draft F20, `ideas.specflow-engine.task-resource-and-context`):
 *
 * - `<specification>/tasks/index.yaml`: the only authority for which Tasks exist and in which order;
 *   an entry is only `{id}`;
 * - `<specification>/tasks/<id>/task.yaml`: the Task manifest (title, summary, immutable type,
 *   preparation status, dependencies, origin, document registry with the required `task` document
 *   `task.md`, typed context list).
 *
 * The schemas check the shape and the bounds of one file. Cross-file rules (index entry ↔ folder ↔
 * manifest id, dependencies on registered Tasks without cycles, context references that exist) belong
 * to the Engine (`packages/specflow-engine/src/tasks/resource`). The bounds below are the single
 * source; the Engine re-exports them next to its workflow limits.
 */

export const TASK_RESOURCE_SCHEMA_VERSION = 1;

/**
 * A Task id: lowercase letters, digits and dashes, at most 64 characters. It names the Task folder and
 * the Task run record, so Windows device names are excluded.
 */
export const TASK_ID_PATTERN =
  '^(?!(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z0-9][a-z0-9-]{0,63}$';
export const TASK_TITLE_MAX_LENGTH = 200;
/** One line for lists and cards; the full description is `task.md`. */
export const TASK_SUMMARY_MAX_LENGTH = 4000;
/** The reason of a status decision, or the feedback of the Task's escalation. */
export const TASK_STATUS_REASON_MAX_LENGTH = 16_384;
export const TASK_DEPENDENCIES_MAX = 100;
/** Tasks of one Specification over all breakdowns and manual creations. */
export const TASKS_PER_SPECIFICATION_MAX = 200;
export const TASK_DOCUMENTS_MAX = 50;
/**
 * The budget of a Task's explicitly configured context entries. The whole-document `task.md` entry
 * is outside it: the effective context always holds it (#359), so a list may name it on top of the
 * budget ({@link TASK_CONTEXT_LIST_MAX}, {@link contextBudgetEntries}).
 */
export const TASK_CONTEXT_ENTRIES_MAX = 50;
/** The length of a stored or written context list: the budget plus the whole `task.md` entry. */
export const TASK_CONTEXT_LIST_MAX = TASK_CONTEXT_ENTRIES_MAX + 1;
export const TASK_CONTEXT_NOTE_MAX_LENGTH = 500;
export const TASK_CONTEXT_INSTRUCTIONS_MAX_LENGTH = 8000;
export const TASK_ACTOR_ID_MAX_LENGTH = 200;
/** A project (repository) document by its stable id, as `pnpm docs:get <id>` takes it. */
export const PROJECT_DOCUMENT_ID_PATTERN = '^[a-z0-9][a-z0-9._-]{0,199}$';

/**
 * A section of a referenced document (`<document>#<section>`): a section id as `docs get
 * <id>#<section>` and the semantic search chunker produce it (the heading slugs on its path joined by
 * `/`, `~<n>` for a repeated sibling slug, `_top` for the text before the first heading) or only its
 * last slug, which resolves when exactly one section ends in it. The Engine resolves it against the
 * document's current text.
 */
const SECTION_SEGMENT = String.raw`[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*(?:~[1-9][0-9]{0,5})?`;
export const TASK_CONTEXT_SECTION_PATTERN = `^(?:_top|${SECTION_SEGMENT}(?:/${SECTION_SEGMENT})*)$`;
export const TASK_CONTEXT_SECTION_MAX_LENGTH = 500;

/** The required main document of every Task. */
export const TASK_MAIN_DOCUMENT = { id: 'task', path: 'task.md', type: 'task' } as const;

export const TASK_STATUSES = ['draft', 'ready', 'on-hold', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_CONTEXT_KINDS = [
  'task-document',
  'specification-document',
  'project-document',
  'path',
  'instructions',
] as const;
export type TaskContextKind = (typeof TASK_CONTEXT_KINDS)[number];

const closed = <T extends Record<string, TSchema>>(properties: T) =>
  Type.Object(properties, { additionalProperties: false });
const taskId = () => Type.String({ pattern: TASK_ID_PATTERN });
const text = (maxLength: number) => Type.String({ minLength: 1, maxLength });
const timestamp = () => Type.String({ minLength: 20, maxLength: 40 });
const fileHeader = () => ({
  /** Lets editors bind the file to the published JSON Schema. */
  $schema: Type.Optional(Type.String()),
  schemaVersion: Type.Literal(TASK_RESOURCE_SCHEMA_VERSION),
});

export const TaskIndexFileSchema = closed({
  ...fileHeader(),
  /** Membership and order: the planner's presentation and suggested execution order. */
  tasks: Type.Array(closed({ id: taskId() }), { maxItems: TASKS_PER_SPECIFICATION_MAX }),
});
export type TaskIndexFile = Static<typeof TaskIndexFileSchema>;

export const TaskOriginSchema = Type.Union([
  /** Created by a person (the owner) through the Runtime or the CLI. */
  closed({ kind: Type.Literal('manual'), actorId: text(TASK_ACTOR_ID_MAX_LENGTH) }),
  /** Drafted by the finish of a Specification step that produces Tasks. */
  closed({
    kind: Type.Literal('produced'),
    step: Type.String({ pattern: CATALOGUE_ID_PATTERN }),
    attempt: Type.Integer({ minimum: 1 }),
  }),
  /** Drafted by an agent in a Session of the Specification, outside any step. */
  closed({ kind: Type.Literal('session'), sessionId: text(200) }),
]);
export type TaskOrigin = Static<typeof TaskOriginSchema>;

export const TaskStatusChangeSchema = closed({
  /** `abandon`: cancelled because the owner abandoned the Specification. */
  source: Type.Union([
    Type.Literal('decision'),
    Type.Literal('escalation'),
    Type.Literal('abandon'),
  ]),
  at: timestamp(),
  reason: Type.Optional(text(TASK_STATUS_REASON_MAX_LENGTH)),
});
export type TaskStatusChange = Static<typeof TaskStatusChangeSchema>;

/** A lowercase sha256 hex digest (the revision of a file's bytes). */
const sha256 = () => Type.String({ pattern: '^[0-9a-f]{64}$' });

/**
 * The origin of a registered document as its registry records it (`specification.yaml` and
 * `task.yaml`): `revision` is the sha256 of the bytes that were handed over. Readers report the
 * origin only while the file still has exactly this revision.
 */
export const RecordedDocumentOriginSchema = closed({
  ...DocumentOriginSchema.properties,
  revision: sha256(),
  /** The id of the document that brought this file along, such as the mock a photograph is in. */
  broughtBy: Type.Optional(Type.String({ pattern: DOCUMENT_ID_PATTERN })),
});
export type RecordedDocumentOrigin = Static<typeof RecordedDocumentOriginSchema>;

/** One registered document of the Task: path relative to the Task folder. */
export const TaskDocumentEntrySchema = closed({
  id: Type.String({ pattern: DOCUMENT_ID_PATTERN }),
  path: text(DOCUMENT_PATH_MAX_LENGTH),
  type: Type.String({ pattern: CATALOGUE_ID_PATTERN }),
  /**
   * Engine-written, as `specification.yaml` records it: the revision (sha256 of the bytes) of the
   * document's baseline, the initial content the Engine itself wrote (generated `task.md` from the
   * title and summary). The content state is `baseline` while the file still has exactly this
   * revision. Absent for a document created from given content.
   */
  baselineRevision: Type.Optional(sha256()),
  /** Engine-written: where the content came from, when an agent handed it over with a finish. */
  origin: Type.Optional(RecordedDocumentOriginSchema),
});
export type TaskDocumentEntry = Static<typeof TaskDocumentEntrySchema>;

const contextCommon = () => ({
  /** A missing required entry refuses the start of a step; a missing optional one is skipped. */
  required: Type.Boolean(),
  /** Why the entry is there. */
  note: Type.Optional(text(TASK_CONTEXT_NOTE_MAX_LENGTH)),
});

/**
 * A reference that may name something not there yet: a process artifact another step or Task
 * produces. While it is missing the entry is `awaited` (expected, not stale), never refused on create
 * or edit; a required one still blocks the start of a step until it exists. `instructions` have none.
 */
const referenceCommon = () => ({
  ...contextCommon(),
  artifact: Type.Optional(Type.Boolean()),
});

/**
 * A document reference may name one section of the document (with its subsections) instead of the
 * whole document; a `path` reference never does.
 */
const documentReferenceCommon = () => ({
  ...referenceCommon(),
  section: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: TASK_CONTEXT_SECTION_MAX_LENGTH,
      pattern: TASK_CONTEXT_SECTION_PATTERN,
    }),
  ),
});

/** One entry of the typed, ordered context list of a Task. */
export const TaskContextEntrySchema = Type.Union([
  closed({
    kind: Type.Literal('task-document'),
    id: Type.String({ pattern: DOCUMENT_ID_PATTERN }),
    ...documentReferenceCommon(),
  }),
  closed({
    kind: Type.Literal('specification-document'),
    id: Type.String({ pattern: DOCUMENT_ID_PATTERN }),
    ...documentReferenceCommon(),
  }),
  closed({
    kind: Type.Literal('project-document'),
    id: Type.String({ pattern: PROJECT_DOCUMENT_ID_PATTERN }),
    ...documentReferenceCommon(),
  }),
  /** A file, folder or glob relative to the repository root. */
  closed({
    kind: Type.Literal('path'),
    path: text(DOCUMENT_PATH_MAX_LENGTH),
    ...referenceCommon(),
  }),
  closed({
    kind: Type.Literal('instructions'),
    text: text(TASK_CONTEXT_INSTRUCTIONS_MAX_LENGTH),
    ...contextCommon(),
  }),
]);
export type TaskContextEntry = Static<typeof TaskContextEntrySchema>;

/** The entry naming the whole `task.md` (not one of its sections). */
export function isWholeTaskDocumentEntry(entry: TaskContextEntry): boolean {
  return (
    entry.kind === 'task-document' &&
    entry.id === TASK_MAIN_DOCUMENT.id &&
    entry.section === undefined
  );
}

/**
 * The entries of a context list that count against {@link TASK_CONTEXT_ENTRIES_MAX}: every entry
 * but the whole `task.md`, which the effective context always holds.
 */
export function contextBudgetEntries(entries: readonly TaskContextEntry[]): number {
  return entries.filter((entry) => !isWholeTaskDocumentEntry(entry)).length;
}

/**
 * An explicit context list, stored or written: the budget, plus the whole `task.md` entry on top.
 * The schema bounds only the length; the Engine enforces the budget itself
 * ({@link contextBudgetEntries}) on create, edit and every `task.yaml` read. It is not encoded here
 * (`contains`/`maxContains`) because the Runtime's request validation (Fastify's default Ajv) is
 * draft-07, which has no `maxContains`.
 */
export const TaskContextListSchema = Type.Array(TaskContextEntrySchema, {
  maxItems: TASK_CONTEXT_LIST_MAX,
  description: `At most ${String(TASK_CONTEXT_ENTRIES_MAX)} entries besides the whole-document task.md entry, which the effective context always holds and which may be listed on top of them; the Engine enforces this budget.`,
});

export const TaskManifestFileSchema = closed({
  ...fileHeader(),
  /** Equals the Task folder name. */
  id: taskId(),
  title: text(TASK_TITLE_MAX_LENGTH),
  /** The task type id; immutable after creation. */
  type: Type.String({ pattern: CATALOGUE_ID_PATTERN }),
  status: Type.Union([
    Type.Literal('draft'),
    Type.Literal('ready'),
    Type.Literal('on-hold'),
    Type.Literal('cancelled'),
  ]),
  statusChange: Type.Optional(TaskStatusChangeSchema),
  /** How often the Task was put on hold; while it is on hold, the number of that hold. */
  holds: Type.Optional(Type.Integer({ minimum: 1 })),
  dependsOn: Type.Array(taskId(), { maxItems: TASK_DEPENDENCIES_MAX, uniqueItems: true }),
  origin: TaskOriginSchema,
  /** The registry of the Task's documents; the `task` document (`task.md`) is required. */
  documents: Type.Array(TaskDocumentEntrySchema, { minItems: 1, maxItems: TASK_DOCUMENTS_MAX }),
  /** Absent: the default context (`task.md`, the Task's documents, the Specification overview). */
  context: Type.Optional(TaskContextListSchema),
});
export type TaskManifestFile = Static<typeof TaskManifestFileSchema>;

export const TASK_RESOURCE_FILES = ['task-index', 'task-manifest'] as const;
export type TaskResourceFile = (typeof TASK_RESOURCE_FILES)[number];

const TASK_RESOURCE_FILE_SCHEMAS = {
  'task-index': {
    title: 'Nevo SpecFlow Task index',
    description:
      'tasks/index.yaml of a Specification: which Tasks exist and in which order (schemaVersion 1).',
    schema: TaskIndexFileSchema,
  },
  'task-manifest': {
    title: 'Nevo SpecFlow Task manifest',
    description: 'tasks/<id>/task.yaml of a Specification: one Task resource (schemaVersion 1).',
    schema: TaskManifestFileSchema,
  },
} as const satisfies Record<TaskResourceFile, unknown>;

/** `$id` of the published JSON Schema of one Task resource file. */
export function taskResourceSchemaId(file: TaskResourceFile): string {
  return `urn:nevo:specflow:task-resource:${file}:${TASK_RESOURCE_SCHEMA_VERSION}`;
}

/** Committed file name below `schema/task-resource/`, for example `task-index.v1.schema.json`. */
export function taskResourceJsonSchemaFileName(file: TaskResourceFile): string {
  return `${file}.v${TASK_RESOURCE_SCHEMA_VERSION}.schema.json`;
}

/** The published JSON Schema (draft 2020-12) of one Task resource file, derived from the TypeBox type. */
export function createTaskResourceJsonSchema(file: TaskResourceFile): Record<string, unknown> {
  const entry = TASK_RESOURCE_FILE_SCHEMAS[file];

  return {
    $schema: JSON_SCHEMA_DRAFT_2020_12,
    $id: taskResourceSchemaId(file),
    title: entry.title,
    description: entry.description,
    ...(JSON.parse(JSON.stringify(entry.schema)) as Record<string, unknown>),
  };
}

export function serializeTaskResourceJsonSchema(file: TaskResourceFile): string {
  return `${JSON.stringify(createTaskResourceJsonSchema(file), null, 2)}\n`;
}
