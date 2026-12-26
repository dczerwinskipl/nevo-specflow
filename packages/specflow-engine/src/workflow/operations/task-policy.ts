import { isWholeTaskDocumentEntry, TASK_MAIN_DOCUMENT } from '@nevo/specflow-contracts/documents';
import { isBroughtFile } from '../../specs/document-origin';
import { OVERVIEW_DOCUMENT_ID } from '../../specs/document-rules/protection';
import { describeSectionCandidates } from '../../specs/documents/sections';
import { contextKey } from '../../tasks/resource/codec';
import type { TaskContextEntry, TaskManifest } from '../../tasks/resource/model';
import { validateTaskContext, type TaskContextIssue } from '../../tasks/resource/validate';
import type { TaskTypes } from '../definitions/model';
import { WorkflowError } from '../errors';
import type { ExecutionSnapshot } from '../state/store';
import { effectiveTaskTypes } from '../tasks/tasks';
import type { WorkflowDependencies } from './loaded-execution';
import { contextLookupFor } from './task-references';

/**
 * The effective Task Type policy of a Specification (D04): its run's snapshot once it started, else
 * the live binding of the archetype its manifest names (read only then).
 */
export async function effectiveTaskTypesOf(
  dependencies: Pick<WorkflowDependencies, 'catalogue' | 'references'>,
  snapshot: ExecutionSnapshot,
): Promise<TaskTypes> {
  const specification = snapshot.specification?.value;
  if (specification) {
    return effectiveTaskTypes({ specification });
  }

  const binding = dependencies.catalogue.specificationExecution(
    await dependencies.references.archetype(snapshot.specId),
  );

  return effectiveTaskTypes(binding ? { binding } : {});
}

/** The context a Task's steps read: its explicit list (`task.md` first), or the default one. */
export interface EffectiveContext {
  readonly entries: readonly TaskContextEntry[];
  /** No explicit list: the default context (an edit writes it out). */
  readonly isDefault: boolean;
}

/**
 * The effective context of a Task: its explicit list with `task.md` first
 * ({@link withTaskDocumentFirst}), or else the default one (`defaultContextOf`, which starts with
 * it). Every start, gate and projection reads this list.
 */
export async function effectiveContextOf(
  dependencies: Pick<WorkflowDependencies, 'references'>,
  specId: string,
  manifest: Pick<TaskManifest, 'documents' | 'context'>,
): Promise<EffectiveContext> {
  return manifest.context
    ? { entries: withTaskDocumentFirst(manifest.context), isDefault: false }
    : { entries: await defaultContextOf(dependencies, specId, manifest), isDefault: true };
}

/**
 * `task.md` is the Task's scope (#359): a context list reads the whole document first, required,
 * exactly once, whatever the list says. A list that lacks it gets it in front; one that names it
 * elsewhere, optional or twice gets it moved to the front as one required entry (a note it had is
 * kept; an `artifact` mark is dropped, the main document always exists). Entries naming a section of
 * `task.md` stay where they are, and every other entry is kept as the same object. A rule of reading:
 * a stored list is never rewritten for it. A list that already holds it so is returned as it is.
 * The entry is outside the budget of explicit entries (`TASK_CONTEXT_ENTRIES_MAX`), so a list at the
 * budget without it reads as one entry longer, and an edit may write that effective list back.
 */
export function withTaskDocumentFirst(
  entries: readonly TaskContextEntry[],
): readonly TaskContextEntry[] {
  const listed = entries.filter(isWholeTaskDocumentEntry);
  const [first] = entries;
  if (
    first !== undefined &&
    listed.length === 1 &&
    first === listed[0] &&
    first.required &&
    !(first.kind === 'task-document' && first.artifact === true)
  ) {
    return entries;
  }

  const note = listed.find((entry) => entry.note !== undefined)?.note;

  return [
    {
      kind: 'task-document',
      id: TASK_MAIN_DOCUMENT.id,
      required: true,
      ...(note !== undefined ? { note } : {}),
    },
    ...entries.filter((entry) => !isWholeTaskDocumentEntry(entry)),
  ];
}

/**
 * The single rule of the default context: `task.md`, the Task's other registered documents (not the
 * files they brought along, such as the photographs of a mock) and the
 * Specification overview (when the Specification registers it), each required. It is what a Task
 * without an explicit list reads, and what `context: null` returns an explicit list to.
 */
export async function defaultContextOf(
  dependencies: Pick<WorkflowDependencies, 'references'>,
  specId: string,
  manifest: Pick<TaskManifest, 'documents'>,
): Promise<readonly TaskContextEntry[]> {
  const documents = [
    ...manifest.documents.filter((document) => document.id === TASK_MAIN_DOCUMENT.id),
    ...manifest.documents.filter(
      (document) => document.id !== TASK_MAIN_DOCUMENT.id && !isBroughtFile(document),
    ),
  ];
  const overview = await dependencies.references.specificationDocument(
    specId,
    OVERVIEW_DOCUMENT_ID,
  );

  return [
    ...documents.map((document): TaskContextEntry => ({
      kind: 'task-document',
      id: document.id,
      required: true,
    })),
    ...(overview
      ? [
          {
            kind: 'specification-document',
            id: OVERVIEW_DOCUMENT_ID,
            required: true,
          } satisfies TaskContextEntry,
        ]
      : []),
  ];
}

/**
 * The entries of a Task's effective context whose reference (or section) does not resolve now, in
 * list order (indexes into the effective list); `entries` narrows the check to some of them.
 * `pendingTexts`: Task documents about to be written (a create), by id.
 */
export async function unresolvedContext(
  dependencies: Pick<WorkflowDependencies, 'references'>,
  specId: string,
  taskId: string,
  manifest: Pick<TaskManifest, 'documents' | 'context'>,
  entries?: readonly TaskContextEntry[],
  pendingTexts?: ReadonlyMap<string, string>,
): Promise<TaskContextIssue[]> {
  const list = (await effectiveContextOf(dependencies, specId, manifest)).entries;
  const checkedEntries = entries ?? list;
  const lookup = await contextLookupFor(
    dependencies.references,
    specId,
    { taskId, documents: manifest.documents, ...(pendingTexts ? { pendingTexts } : {}) },
    checkedEntries,
  );
  const checked = new Set(checkedEntries);

  return validateTaskContext({ documents: manifest.documents, context: list }, lookup).filter(
    (issue) => checked.has(issue.entry),
  );
}

/**
 * The issues of a create or an edit by their position in the list it writes (`listed`), not in the
 * effective list, which may have `task.md` put first ({@link withTaskDocumentFirst} keeps every other
 * entry as it is). An issue of an entry the list does not hold keeps its position.
 */
export function atListedPositions(
  listed: readonly TaskContextEntry[] | undefined,
  issues: readonly TaskContextIssue[],
): TaskContextIssue[] {
  return issues.map((issue) => {
    const index = listed?.indexOf(issue.entry) ?? -1;

    return index < 0 ? issue : { ...issue, index };
  });
}

function describeEntry(issue: TaskContextIssue): string {
  const entry = issue.entry;
  const what =
    entry.kind === 'path'
      ? `path "${entry.path}"`
      : entry.kind === 'instructions'
        ? 'instructions'
        : `${entry.kind} "${entry.id}${entry.section !== undefined ? `#${entry.section}` : ''}"`;

  return isAwaited(issue)
    ? `${String(issue.index + 1)} (${what})`
    : `${String(issue.index + 1)} (${what}: ${issue.reason}; ${
        issue.candidates !== undefined
          ? sectionFormOf(issue.reason, issue.candidates)
          : acceptedFormOf(issue.entry)
      })`;
}

/**
 * A section that does not resolve: the full ids it could mean (`ambiguous`) or the document's
 * sections (`not-found`), so the one who wrote it can pick one without reading the document.
 */
function sectionFormOf(reason: TaskContextIssue['reason'], candidates: readonly string[]): string {
  return reason === 'section-ambiguous'
    ? `field "section" matches several sections; give the full id of one: ${describeSectionCandidates(candidates)}`
    : `field "section" takes a section id of the document or its last slug (<kind>:<id>#<section>); sections: ${describeSectionCandidates(candidates)}`;
}

/**
 * B7: the field of an entry that does not resolve and the form it accepts, so the one who wrote it
 * can correct it without reading the schema (the CLI shorthand is `<kind>:<value>`).
 */
function acceptedFormOf(entry: TaskContextEntry): string {
  switch (entry.kind) {
    case 'task-document':
      return 'field "id" takes a document id registered in the Task, such as "task" (task-doc:task, or task-doc:task#<section> for one section)';
    case 'specification-document':
      return 'field "id" takes a document id registered in the Specification, such as "overview" (spec-doc:overview, or spec-doc:overview#<section> for one section)';
    case 'project-document':
      return 'field "id" takes the stable id of an active project documentation document, such as "architecture.workflow.workflow-kernel" (project-doc:<id>, or project-doc:<id>#<section> for one section)';
    case 'path':
      return 'field "path" takes a repository-relative file, folder or glob, such as "packages/**/*.ts", without a leading "/" or ".." (path:<path>)';
    case 'instructions':
      return 'field "text" takes the instructions themselves';
  }
}

/**
 * A missing process artifact (`artifact: true`): the entry is awaited, not stale. It is never refused
 * on create or edit, but a required one still blocks the start of a step until it exists.
 */
export function isAwaited(issue: TaskContextIssue): boolean {
  return issue.entry.kind !== 'instructions' && issue.entry.artifact === true;
}

/** The issues that are stale references, leaving out the awaited process artifacts. */
export function staleReferences(issues: readonly TaskContextIssue[]): TaskContextIssue[] {
  return issues.filter((issue) => !isAwaited(issue));
}

/** A context entry a create or an edit refuses, by its position (from 0) and key. */
export interface InvalidContextEntry {
  readonly index: number;
  readonly key: string;
  /**
   * `required-own-artifact`: a required `task-document` artifact would be produced by the Task
   * itself, so its own start could never find it.
   */
  readonly reason: 'required-own-artifact';
}

/**
 * `WORKFLOW_INPUT_INVALID` for context entries that can never hold (`invalidContext`). The context
 * is what a Task needs before it starts (its inputs); what the Task produces is a gate: an exit gate
 * on the producing step and an entry gate on the step that consumes it.
 */
export class TaskContextInvalidError extends WorkflowError {
  readonly invalidContext: readonly InvalidContextEntry[];

  constructor(taskId: string, entries: readonly InvalidContextEntry[]) {
    super(
      'WORKFLOW_INPUT_INVALID',
      `The context of the Task "${taskId}" requires its own documents as artifacts: ${entries
        .map((entry) => `${String(entry.index + 1)} (${entry.key})`)
        .join(
          ', ',
        )}. The context lists what the Task needs before it starts; for what it produces, use an exit gate on the producing step and an entry gate on the consuming step, or mark the entry optional.`,
    );
    this.invalidContext = entries;
  }
}

/**
 * Refuse a context list that can never be satisfied: a required process artifact of the Task's own
 * documents (`task-document`, `artifact: true`). An optional one stays allowed.
 */
export function assertContextInputs(
  taskId: string,
  entries: readonly TaskContextEntry[] | undefined,
): void {
  const invalid = (entries ?? []).flatMap((entry, index): InvalidContextEntry[] =>
    entry.kind === 'task-document' && entry.required && entry.artifact === true
      ? [{ index, key: contextKey(entry), reason: 'required-own-artifact' }]
      : [],
  );
  if (invalid.length > 0) {
    throw new TaskContextInvalidError(taskId, invalid);
  }
}

/** One context entry that does not resolve, as a refusal names it. */
export interface UnresolvedContextEntry {
  /** Position in the context list, from 0. */
  readonly index: number;
  /** The entry's identity in the list (`contextKey`: `<kind>:<id>[#<section>]` or `path:<path>`). */
  readonly key: string;
  readonly reason: TaskContextIssue['reason'];
  /** A section that does not resolve: the section ids it could mean, in document order. */
  readonly candidates?: readonly string[];
}

/** One required process artifact that does not exist yet, as a refusal names it. */
export interface AwaitedContextEntry {
  /** Position in the context list, from 0. */
  readonly index: number;
  readonly key: string;
}

/**
 * `WORKFLOW_TASK_CONTEXT_UNRESOLVED` with the stale references (`unresolved`) and, apart, the
 * process artifacts that do not exist yet (`awaited`).
 */
export class TaskContextUnresolvedError extends WorkflowError {
  readonly unresolved: readonly UnresolvedContextEntry[];
  readonly awaited: readonly AwaitedContextEntry[];

  constructor(taskId: string, issues: readonly TaskContextIssue[], consequence: string) {
    const stale = staleReferences(issues);
    const awaited = issues.filter(isAwaited);
    super(
      'WORKFLOW_TASK_CONTEXT_UNRESOLVED',
      [
        `The context of the Task "${taskId}"`,
        stale.length > 0
          ? ` names references that do not resolve: ${stale.map(describeEntry).join(', ')}`
          : '',
        stale.length > 0 && awaited.length > 0 ? ';' : '',
        awaited.length > 0
          ? ` awaits process artifacts that do not exist yet: ${awaited.map(describeEntry).join(', ')}`
          : '',
        `. ${consequence}`,
      ].join(''),
    );
    this.unresolved = stale.map((issue) => ({
      index: issue.index,
      key: contextKey(issue.entry),
      reason: issue.reason,
      ...(issue.candidates !== undefined ? { candidates: issue.candidates } : {}),
    }));
    this.awaited = awaited.map((issue) => ({ index: issue.index, key: contextKey(issue.entry) }));
  }
}

/**
 * Refuse with `WORKFLOW_TASK_CONTEXT_UNRESOLVED`, listing each entry by its position (from 1). The
 * caller decides which issues refuse (a create or an edit passes only {@link staleReferences}).
 */
export function assertContextResolved(
  taskId: string,
  issues: readonly TaskContextIssue[],
  consequence: string,
): void {
  if (issues.length > 0) {
    throw new TaskContextUnresolvedError(taskId, issues, consequence);
  }
}
