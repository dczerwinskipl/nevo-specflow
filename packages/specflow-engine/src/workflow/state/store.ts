import type { AgentNote, AgentNoteEvent } from '@nevo/specflow-contracts/documents';

import type { TaskIndex, TaskManifest } from '../../tasks/resource/model';
import type { TaskResourceIssue } from '../../tasks/resource/validate';
import type { FindingDecision } from './finding-decision';
import type { SpecificationExecutionRecord, TaskRunRecord } from './model';
import type { RunProfile } from './run-profile';

/**
 * Persistence port of the "Specification execution store", one Specification at a time: the
 * Specification run, the Task resources (`tasks/index.yaml`, `tasks/<id>/task.yaml`, the initial
 * `tasks/<id>/task.md`) and the Task run records, Git-tracked next to the Specification. Attention is
 * not stored; it is derived (`inspectExecution`). A store applies one change as a unit: a later read
 * sees all of it or none of it, also after a crash in the middle.
 */

export interface Versioned<T> {
  readonly value: T;
  /** Opaque content revision; a change states the revision it was planned against. */
  readonly revision: string;
}

export interface ExecutionSnapshot {
  /** The Specification the snapshot is of. */
  readonly specId: string;
  readonly specification?: Versioned<SpecificationExecutionRecord>;
  /** `tasks/index.yaml`; absent when the Specification has no index (no Task yet). */
  readonly index?: Versioned<TaskIndex>;
  /** The manifests of the registered Tasks that have one, in index order. */
  readonly manifests: readonly Versioned<TaskManifest>[];
  /** The Task run records that exist, in Task id order. */
  readonly runs: readonly Versioned<TaskRunRecord>[];
  /**
   * The owner's decisions about findings outside a finish (ADR 0040), of every run, by Task id
   * (the Specification's first) and finding; absent when there are none.
   */
  readonly findingDecisions?: readonly FindingDecision[];
  /** The Task folders below `tasks/`, in name order (registered or not). */
  readonly folders: readonly string[];
  /** The consistency issues of the Task resources (`validateTaskResources`), never a failed read. */
  readonly issues: readonly TaskResourceIssue[];
}

export interface RecordWrite<T> {
  /** `null`: the record must not exist yet. */
  readonly expected: string | null;
  readonly next: T;
}

/**
 * A file of a Task folder other than its manifest: created (`text`; it must not exist yet, else the
 * change is refused with `WORKFLOW_STATE_CORRUPT`, since the snapshot does not show the file),
 * replaced (`expected` names the revision it replaces, else `WORKFLOW_STATE_CONFLICT`) or
 * removed (`null`; the store records the revision it removes). Only the initial `task.md` is created
 * here, and only a change of it the owner allowed an agent replaces one (ADR 0026 D24); every other
 * edit of Task documents belongs to the Task's documents.
 */
export interface TaskDocumentWrite {
  readonly taskId: string;
  /** A registered document path of the Task, relative to its folder. */
  readonly path: string;
  readonly text: string | null;
  readonly expected?: string;
}

export interface ExecutionChange {
  /** Recheck a read-only precondition on the snapshot used to plan publication. */
  readonly verifySnapshot?: (snapshot: ExecutionSnapshot) => void;
  readonly specification?: RecordWrite<SpecificationExecutionRecord>;
  readonly index?: RecordWrite<TaskIndex>;
  /** `next: null` removes the manifest; the Task folder goes with it once it is empty. */
  readonly manifests?: readonly (RecordWrite<TaskManifest | null> & { readonly taskId: string })[];
  readonly runs?: readonly (RecordWrite<TaskRunRecord> & { readonly taskId: string })[];
  readonly documents?: readonly TaskDocumentWrite[];
  /**
   * The owner's decisions about findings to create (`<finding>.decision.yaml` in the history folder
   * of the run). Create-only: a second decision of a finding is refused (`WORKFLOW_STATE_CONFLICT`).
   */
  readonly findingDecisions?: readonly FindingDecision[];
  /**
   * The agent profile texts attempts of this change's runs name (`<sha256>.profile.yaml` in the
   * history folder of the run); without `taskId`: of the Specification run. One the run holds
   * already is left as it is.
   */
  readonly profiles?: readonly (RunProfile & { readonly taskId?: string })[];
  /**
   * Agent notes to create (`.execution/notes/<id>.yaml`, ADR 0031). Create-only: a note is never
   * rewritten or removed, so a note whose file exists already is refused (`WORKFLOW_STATE_CONFLICT`).
   * Notes are not part of the {@link ExecutionSnapshot}; {@link WorkflowStore.readNotes} reads them.
   */
  readonly notes?: readonly AgentNote[];
  /**
   * Events of the notes' lifecycle to create (`.execution/notes/<noteId>.<eventId>.yaml`, ADR 0032).
   * Create-only like a note: an event whose file exists already is refused
   * (`WORKFLOW_STATE_CONFLICT`). Read with {@link WorkflowStore.readNotes}.
   */
  readonly noteEvents?: readonly AgentNoteEvent[];
  /**
   * What the change does, in words (`create task api`, `finish step review (attempt 1)`): the
   * subject of its commit (`ExecutionStateCommits`). Not stored in the records.
   */
  readonly summary?: string;
  /**
   * The change's operation id (a UUID), also the id of its document operation and commit; absent: a
   * new random one. An agent note's change takes the note id, so the note's commit can be read by
   * the note (`readDocumentOperationStatus`), on a replay too. Only for an id no other change took.
   */
  readonly operationId?: string;
}

/** The content of a file: its sha256 and size, or `null` when it does not exist. */
export type ExecutionFileState = { readonly sha256: string; readonly bytes: number } | null;

/** One file a change published, relative to the Specification directory (`tasks/api/task.yaml`). */
export interface ExecutionFileWrite {
  readonly path: string;
  readonly pre: ExecutionFileState;
  readonly post: ExecutionFileState;
}

/**
 * The commit policy of the store's writes (owner decision 2026-11-12: workflow state is committed like
 * the Specification's documents; production: `specs/documents/write/execution-state.ts`). Called under
 * the project control lock: `admit` with the paths before anything is written (it may refuse, and
 * then nothing is written), `record` once the files are published and BEFORE the store's journal is
 * removed. `operationId` is fixed in the store's journal before any file is written, and `record` is
 * idempotent by it: a change finished after a crash (before or after its record) is recorded once.
 */
export interface ExecutionStateCommits {
  admit(
    specId: string,
    paths: readonly string[],
    operationId: string,
  ): Promise<AdmittedExecutionStateChange>;
}

export interface AdmittedExecutionStateChange {
  record(summary: string, writes: readonly ExecutionFileWrite[]): Promise<void>;
}

/** No commits: a store outside a Project (tests, tools). */
export const NO_EXECUTION_STATE_COMMITS: ExecutionStateCommits = {
  admit: () => Promise.resolve({ record: () => Promise.resolve() }),
};

/**
 * What one `apply` published, by the commit operation ids its changes are recorded under
 * (`ExecutionStateCommits`): an owner's commit takes the ledger entries that carry them.
 */
export interface AppliedExecutionChange {
  /** This change's id; absent when it wrote nothing. */
  readonly operationId?: string;
  /** The id of a pending change (a publication a crash interrupted) published before it. */
  readonly recovered?: string;
  /**
   * The summary that pending change was recorded with (`ExecutionChange.summary`); absent when its
   * journal named none. Whose change it was is known only by it (`recoveredOperationIds`).
   */
  readonly recoveredSummary?: string;
}

/**
 * The recovered change's id when it provably was the caller's own (a replay whose first publication
 * crashed): its summary is one of `summaries`, which name the operation's subject, step and attempt,
 * and an attempt is finished or decided once. Any other pending change (another operation's, or one
 * whose journal named no summary) is not the caller's: no id, so nothing is committed in its name.
 */
export function recoveredOperationIds(
  applied: AppliedExecutionChange,
  summaries: readonly string[],
): string[] {
  return applied.recovered !== undefined &&
    applied.recoveredSummary !== undefined &&
    summaries.includes(applied.recoveredSummary)
    ? [applied.recovered]
    : [];
}

/**
 * The ids an operation names for the change it applied itself (post actions' `operationIds`): its
 * own, never a `recovered` one (that change was another operation's).
 */
export function ownOperationIds(applied: AppliedExecutionChange): string[] {
  return applied.operationId === undefined ? [] : [applied.operationId];
}

export interface WorkflowStore {
  read(specId: string): Promise<ExecutionSnapshot>;
  /**
   * Apply all writes or none. Throws `WORKFLOW_STATE_CONFLICT` when a record's revision is not the
   * expected one, or a created document exists already; callers serialize mutations (the project
   * control lock), so a conflict means the state changed outside the Engine. A change with an invalid
   * record, or one that would add a Task resource issue, is refused with `WORKFLOW_STATE_CORRUPT`
   * before anything is written. An empty change only finishes a pending change.
   */
  apply(specId: string, change: ExecutionChange): Promise<AppliedExecutionChange>;
  /**
   * The files of one Task folder (its manifest included), as POSIX paths relative to the folder in
   * name order, with a pending change laid over; stage files of an interrupted write are left out.
   * Lists at most `TASK_FOLDER_FILES_LISTED` entries. A removal checks with it that the folder holds
   * nothing the Task does not register, so removing the Task removes the folder.
   */
  taskFiles(specId: string, taskId: string): Promise<readonly string[]>;
  /**
   * Whether `tasks/` holds a folder whose name is the Task id ignoring case (a hand-made `API` is the
   * folder of `api` on a case-insensitive filesystem), also one the snapshot does not list.
   */
  taskFolderExists(specId: string, taskId: string): Promise<boolean>;
  /**
   * The Specification's agent notes (oldest first) and the events of their lifecycle, with a pending
   * change laid over, from the files as they are now (no cache). Separate from {@link read}: no
   * workflow operation plans against them (#333). A file that does not read back leaves its note out
   * and is named in `unreadable`: the caller reports it, and what must know every note (a completion,
   * a `notes` gate) fails closed on it. Any number is read: the limits are refusals on write only,
   * and merged checkouts may hold more.
   */
  readNotes(specId: string): Promise<AgentNoteFiles>;
  /**
   * The agent profile text `sha256` attempts of a run name ({@link ExecutionChange.profiles}), with a
   * pending change laid over; `undefined` when the run holds none. Not part of {@link read}: nothing
   * is decided with it, so a missing one fails no read. One that is not the content its name states
   * fails (`WORKFLOW_STATE_CORRUPT`).
   */
  readRunProfile(
    specId: string,
    run: { readonly taskId?: string },
    sha256: string,
  ): Promise<string | undefined>;
}

/** What {@link WorkflowStore.readNotes} reads: the notes, oldest first, and every event of them. */
export interface AgentNoteFiles {
  readonly notes: readonly AgentNote[];
  /** In no particular order; the fold (`workflow/state/note-fold.ts`) orders them. */
  readonly events: readonly AgentNoteEvent[];
  /** The files that do not read back, by path. Their notes are in neither list. */
  readonly unreadable: readonly UnreadableNoteFile[];
}

/**
 * Why a note file that reads by itself cannot be used: the file of its note is missing, changes it
 * follows are missing (`files` names them), or the changes of the note follow each other in a circle.
 */
export interface NoteFileCause {
  readonly code: 'note-missing' | 'changes-missing' | 'circle';
  readonly files?: string[];
}

/** A file of the notes folder that does not read back. */
export interface UnreadableNoteFile {
  /** The note the file belongs to, from its name. */
  readonly noteId: string;
  /** Relative to the repository root, with `/` separators; never a path of the machine. */
  readonly path: string;
  /** What is wrong with it (the parser's or the schema's words). */
  readonly reason: string;
  /** Why the file cannot be used although it reads by itself (`reason` says the same in English). */
  readonly cause?: NoteFileCause;
}

/** Enough to name what is in a Task folder besides its registered documents. */
export const TASK_FOLDER_FILES_LISTED = 200;
