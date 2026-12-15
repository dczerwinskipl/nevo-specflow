import { documentOutline } from '../../specs/documents/sections';
import type { TaskContextEntry, TaskDocumentEntry } from '../../tasks/resource/model';
import type { DocumentContextEntry, TaskContextLookup } from '../../tasks/resource/validate';
import type { GateDocuments } from '../gates/read';

/**
 * What the Task operations look up outside the execution store, one question at a time and without
 * network access. Production (`openWorkflow`) reads the Specification's manifest and its checkout;
 * the project documentation index is supplied by the caller that has it (the Runtime). The step
 * gates read the documents of a type the Specification or a Task registers (`GateDocuments`).
 */
export interface TaskReferences extends GateDocuments {
  /**
   * The Specification archetype of the manifest: its execution binding's `taskTypes` is the live
   * Task Type policy while the Specification has no run.
   */
  archetype(specId: string): Promise<string>;
  /** A document id registered in the Specification's manifest. */
  specificationDocument(specId: string, id: string): Promise<boolean>;
  /**
   * A stable id of an active document in the documentation of the Specification's checkout (its
   * workspace or worktree; `docs get <id>` there).
   */
  projectDocument(specId: string, id: string): Promise<boolean>;
  /**
   * The checkout-relative path of that document's file, when the documentation names it: the agent
   * context hashes it, so a project document is part of the attempt's context digest (D13). Absent
   * (or `undefined`): the document is pinned by its id only.
   */
  projectDocumentPath?(specId: string, id: string): Promise<string | undefined>;
  /**
   * A repository-relative file or folder exists in the Specification's checkout, or a glob matches at
   * least one file there.
   */
  path(specId: string, path: string): Promise<boolean>;
  /**
   * The text of a referenced document's file in the Specification's checkout, for a context entry
   * that names one of its sections; `undefined` when the document has no readable file (also a
   * project document whose file the documentation does not name). Absent: no section resolves.
   */
  documentText?(specId: string, document: DocumentTextRef): Promise<string | undefined>;
  /**
   * Seam of the Task-scoped Documents (T5): a change of one of the Task's documents is pending, so
   * the Task cannot be removed.
   */
  pendingDocumentChange(specId: string, taskId: string): Promise<boolean>;
  /** {@link pendingDocumentChange} of every Task of the Specification at once (one read). */
  pendingDocumentChanges(specId: string): Promise<ReadonlySet<string>>;
  /**
   * The content revision (sha256 of the bytes) of every document file of the Task (`task.md` and
   * the others, registered or not), by path; `null` for a registered document without a file. What
   * the owner's Confirm of an agent's result pins of a draft besides its manifest (D17).
   */
  taskDocumentRevisions(specId: string, taskId: string): Promise<readonly TaskDocumentRevision[]>;
}

/**
 * A document whose text a section reference reads: a Specification or project document by its id,
 * a Task document by its registered path (relative to the Task folder).
 */
export type DocumentTextRef =
  | { readonly kind: 'specification-document' | 'project-document'; readonly id: string }
  | { readonly kind: 'task-document'; readonly taskId: string; readonly path: string };

export interface TaskDocumentRevision {
  /** Relative to the Task folder. */
  readonly path: string;
  readonly revision: string | null;
}

/** The dependencies of ONE read, with {@link readScopedReferences}. */
export function forOneRead<D extends { readonly references: TaskReferences }>(dependencies: D): D {
  return { ...dependencies, references: readScopedReferences(dependencies.references) };
}

/**
 * The references of ONE read (inside `serialize`): every answer is asked once and remembered, and
 * the pending document changes of a Specification are read once for all its Tasks. Production
 * answers resolve the Specification (its manifest, its checkout) each time, so a read of 200 Tasks
 * would otherwise repeat the same lookups per Task. Only for reads: a command asks again after it
 * writes.
 */
export function readScopedReferences(references: TaskReferences): TaskReferences {
  const answers = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, ask: () => Promise<T>): Promise<T> => {
    let answer = answers.get(key) as Promise<T> | undefined;
    if (!answer) {
      answer = ask();
      answers.set(key, answer);
    }

    return answer;
  };

  const key = (...parts: readonly unknown[]) => JSON.stringify(parts);
  const pending = (specId: string) =>
    once(key('pending', specId), () => references.pendingDocumentChanges(specId));

  return {
    archetype: (specId) => once(key('archetype', specId), () => references.archetype(specId)),
    specificationDocument: (specId, id) =>
      once(key('specification', specId, id), () => references.specificationDocument(specId, id)),
    projectDocument: (specId, id) =>
      once(key('project', specId, id), () => references.projectDocument(specId, id)),
    ...(references.projectDocumentPath
      ? {
          projectDocumentPath: (specId: string, id: string) =>
            once(key('project-path', specId, id), () =>
              references.projectDocumentPath!(specId, id),
            ),
        }
      : {}),
    path: (specId, path) => once(key('path', specId, path), () => references.path(specId, path)),
    ...(references.documentText
      ? {
          documentText: (specId: string, document: DocumentTextRef) =>
            once(key('text', specId, document), () => references.documentText!(specId, document)),
        }
      : {}),
    pendingDocumentChange: async (specId, taskId) => (await pending(specId)).has(taskId),
    pendingDocumentChanges: pending,
    documentsOfType: (scope, type) =>
      once(key('documents', scope, type), () => references.documentsOfType(scope, type)),
    taskDocumentRevisions: (specId, taskId) =>
      once(key('task-documents', specId, taskId), () =>
        references.taskDocumentRevisions(specId, taskId),
      ),
  };
}

/** The Task whose context is looked up: its id and document registry. */
export interface ContextOwner {
  readonly taskId: string;
  readonly documents: readonly TaskDocumentEntry[];
  /**
   * Texts of Task documents not written yet, by document id (a create checks the `task.md` it is
   * about to write); they take the place of the files.
   */
  readonly pendingTexts?: ReadonlyMap<string, string>;
}

/**
 * The synchronous lookup `validateTaskContext` takes, answered beforehand for exactly the given
 * entries (every other reference reads as missing). The text of a document is read only for an entry
 * that names a section.
 */
export async function contextLookupFor(
  references: TaskReferences,
  specId: string,
  owner: ContextOwner,
  entries: readonly TaskContextEntry[],
): Promise<TaskContextLookup> {
  const specification = new Set<string>();
  const project = new Set<string>();
  const paths = new Set<string>();
  const sections = new Map<DocumentContextEntry, readonly string[] | undefined>();
  for (const entry of entries) {
    if (entry.kind === 'specification-document') {
      if (await references.specificationDocument(specId, entry.id)) {
        specification.add(entry.id);
      }
    } else if (entry.kind === 'project-document') {
      if (await references.projectDocument(specId, entry.id)) {
        project.add(entry.id);
      }
    } else if (entry.kind === 'path' && (await references.path(specId, entry.path))) {
      paths.add(entry.path);
    }

    if (entry.kind !== 'path' && entry.kind !== 'instructions' && entry.section !== undefined) {
      const text = await documentTextOf(references, specId, owner, entry);
      sections.set(
        entry,
        text === undefined ? undefined : documentOutline(text).map((section) => section.id),
      );
    }
  }

  return {
    specificationDocument: (id) => specification.has(id),
    projectDocument: (id) => project.has(id),
    path: (path) => paths.has(path),
    sections: (entry) => sections.get(entry),
  };
}

async function documentTextOf(
  references: TaskReferences,
  specId: string,
  owner: ContextOwner,
  entry: DocumentContextEntry,
): Promise<string | undefined> {
  if (entry.kind !== 'task-document') {
    return references.documentText?.(specId, { kind: entry.kind, id: entry.id });
  }

  const pending = owner.pendingTexts?.get(entry.id);
  if (pending !== undefined) {
    return pending;
  }

  const registered = owner.documents.find((document) => document.id === entry.id);

  return registered
    ? references.documentText?.(specId, {
        kind: 'task-document',
        taskId: owner.taskId,
        path: registered.path,
      })
    : undefined;
}
