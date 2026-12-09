import type { TaskContextEntry, TaskContextKind } from '../../tasks/resource/model';

/**
 * The data an agent attempt works from, beyond the step contract (D13). The Engine owns it; the
 * Runtime renders the brief from it. References carry digests, not content: only `instructions`
 * entries and the catalogue texts are inline. Every list is in a deterministic order.
 */

/** A registered document of the subject; the path is relative to the workspace the Turn runs in. */
export interface ContextDocument {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly path: string;
  readonly revision: string;
  /** The file still holds only the initial content the Engine wrote from a template. */
  readonly templateOnly: boolean;
}

/** A document type the agent may register (`documents add --type <id>`). */
export interface ContextDocumentType {
  readonly id: string;
  readonly title: string;
  readonly useWhen: string;
  readonly instructions: string;
  readonly defaultFilename?: string;
}

/** What the Specification's archetype scaffolds and requires. */
export interface ContextArchetype {
  readonly id: string;
  readonly requirements: readonly { readonly documentType: string; readonly minCount: number }[];
  readonly templates: readonly {
    readonly id: string;
    readonly documentType: string;
    readonly filename: string;
    readonly title?: string;
    readonly include: 'always' | 'optional';
    readonly instructions?: string;
  }[];
}

/**
 * One resolved reference of the Task's context. `path` is workspace-relative (a file); `sha256` and
 * `bytes` describe that file, or, for a folder or glob, the sorted list of its files (`files`). A
 * project document whose file the documentation does not name is pinned by its id alone. A document
 * reference that names a section (`section`, its full id) is pinned by that section's bytes (lines
 * `startLine`-`endLine` of `path`, subsections included), so an edit elsewhere in the file does not
 * change the digest.
 */
export interface ContextReference {
  readonly kind: Exclude<TaskContextKind, 'instructions'>;
  /** The document id, or the path or glob. */
  readonly ref: string;
  readonly path?: string;
  /** The full id of the referenced section (the entry may name only its last slug). */
  readonly section?: string;
  /** 1-based lines of `path` the section spans. */
  readonly startLine?: number;
  readonly endLine?: number;
  readonly sha256?: string;
  readonly bytes?: number;
  /** A folder or a glob: how many files `sha256` covers. */
  readonly files?: number;
  readonly required: boolean;
  /** An optional reference that does not resolve now (a required one refuses the context). */
  readonly missing?: true;
}

export interface ContextInstructions {
  readonly kind: 'instructions';
  readonly text: string;
  readonly required: boolean;
}

export type ContextEntry = ContextReference | ContextInstructions;

/**
 * The agent profile of the step's agent archetype, resolved in the checkout the Turn works in: the
 * file the brief tells the agent to read and follow before it starts (a reference, never inlined).
 */
export interface ContextProfile {
  /** The agent archetype whose `profile` names the file. */
  readonly archetype: string;
  /** Relative to the root of the checkout the Turn works in. */
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** The agent data of one step context. */
export interface AgentStepContext {
  readonly documents: readonly ContextDocument[];
  readonly documentTypes: readonly ContextDocumentType[];
  readonly archetype?: ContextArchetype;
  /** The step's agent profile, when its agent archetype names one. */
  readonly profile?: ContextProfile;
  /** For a Task: the resolved context in its declared order (absent for a Specification step). */
  readonly taskContext?: {
    readonly entries: readonly ContextEntry[];
    /**
     * sha256 of the canonical JSON (sorted keys) of `entries`: the order, each reference's kind, ref,
     * section, file (or section) digest, size, `required` and `missing`, and the inline instruction
     * texts; a section's lines are left out. It changes when a referenced file (or a file of a
     * referenced folder or glob, or the bytes of a referenced section) changes, not when only the
     * lines around a referenced section do; what an attempt records.
     */
    readonly digest: string;
  };
}

/**
 * What a reference resolved to. A file: `path`, its `bytes` and `sha256`. A folder or a glob: no
 * `path`; `files` is the number of files it names, `bytes` their total size and `sha256` the digest of
 * the sorted list of `{path, sha256}`, so a changed, added or removed file changes it. `sha256` is
 * absent only when a budget was exceeded (the context is refused then).
 */
export interface ContextFileFact {
  readonly path?: string;
  readonly bytes: number;
  readonly sha256?: string;
  readonly files?: number;
  /** A section reference that resolved: `bytes` and `sha256` describe the section's bytes. */
  readonly section?: { readonly id: string; readonly startLine: number; readonly endLine: number };
  /** A section reference that did not resolve, with the section ids it could mean. */
  readonly sectionIssue?: {
    readonly reason: 'not-found' | 'ambiguous';
    readonly candidates: readonly string[];
  };
}

/** The aggregate bytes the files of one context may still be hashed with; spent by the source. */
export interface HashBudget {
  remaining: number;
}

/**
 * One context entry as it was looked up: `found` is absent when it does not resolve; for a document
 * that resolves but whose `section` does not, `sectionIssue` says why.
 */
export interface ContextEntryFact {
  readonly entry: TaskContextEntry;
  readonly found?: { readonly file?: ContextFileFact };
  readonly sectionIssue?: NonNullable<ContextFileFact['sectionIssue']>;
}

/** Everything `compileAgentContext` needs, already read. */
export interface AgentContextFacts {
  readonly documents: readonly ContextDocument[];
  readonly documentTypes: readonly ContextDocumentType[];
  readonly archetype?: ContextArchetype;
  readonly profile?: ContextProfile;
  readonly taskId?: string;
  readonly entries?: readonly ContextEntryFact[];
}
