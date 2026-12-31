import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import type { AgentNoteEvent } from '@nevo/specflow-contracts/documents';

import { mapBounded } from '../../concurrency';
import { sha256Hex } from '../../hash';
import {
  EXECUTION_DIRECTORY,
  EXECUTION_HISTORY_DIRECTORY,
  EXECUTION_NOTES_DIRECTORY,
  EXECUTION_RUNS_DIRECTORY,
  EXECUTION_RUN_WORKFLOW_FILE,
  EXECUTION_SPECIFICATION_FILE,
  EXECUTION_SPECIFICATION_HISTORY,
} from '../../specs/execution-paths';
import { foldPathKey } from '../../specs/document-rules/document-paths';
import { TEXT_CONTENT_MAX_BYTES } from '../../specs/documents/limits';
import { isValidSpecificationId } from '../../specs/model';
import {
  parseTaskIndex,
  parseTaskManifest,
  serializeTaskIndex,
  serializeTaskManifest,
} from '../../tasks/resource/codec';
import {
  TASK_INDEX_FILE,
  TASK_MANIFEST_FILE,
  TASKS_FOLDER,
  type TaskManifest,
} from '../../tasks/resource/model';
import { WorkflowError } from '../errors';
import { serializeAgentNote, serializeAgentNoteEvent } from './note-codec';
import { noteFilesOf } from './note-files';
import {
  isValidTaskId,
  JOURNAL_GUARD_BYTES,
  RESOURCE_BYTES_MAX,
  RUN_RECORD_GUARD_BYTES,
  TASKS_PER_SPECIFICATION_MAX,
} from '../limits';
import { byRunAndFinding, type FindingDecision } from './finding-decision';
import {
  parseFindingDecision,
  parseRunEntry,
  parseSpecificationState,
  parseTaskRunState,
  serializeFindingDecision,
  serializeRunRecord,
  type EntryOwner,
  type ParsedState,
  type StateOf,
} from './codec';
import {
  JOURNAL_FOLDER_SEGMENTS,
  holdsPlannedRevision,
  isNoteId,
  isTaskDocumentPath,
  parseJournal,
  pendingJournal,
  revisionOf,
  serializeJournal,
  targetKey,
  type Journal,
  type JournalTarget,
  type JournalWrite,
} from './journal';
import {
  listFolder,
  listSubfolders,
  listTree,
  readRecordFile,
  readRecordFiles,
  removeEmptyTree,
  removeRecordFile,
  removeStageFiles,
  writeRecordFile,
  type RecordFolder,
} from './record-files';
import type { SpecificationExecutionRecord, TaskRunRecord } from './model';
import {
  findingDecisionFileName,
  findingOfDecisionFile,
  isRunWorkflowFile,
  joinRun,
  requireEntries,
  runEntryFileName,
  sequenceOfEntryFile,
  type RunState,
} from './run-history';
import {
  isRunProfileDigest,
  isRunProfileFile,
  parseRunProfile,
  runProfileFileName,
  serializeRunProfile,
} from './run-profile';
import { assertNewRunCarriesDefinition, parseRunWorkflow } from './run-workflow';
import {
  NO_EXECUTION_STATE_COMMITS,
  TASK_FOLDER_FILES_LISTED,
  type AgentNoteFiles,
  type AppliedExecutionChange,
  type ExecutionChange,
  type ExecutionFileState,
  type ExecutionFileWrite,
  type ExecutionSnapshot,
  type ExecutionStateCommits,
  type RecordWrite,
  type Versioned,
  type WorkflowStore,
} from './store';
import {
  assertChangeIdentity,
  decidedAlready,
  assertNoNewIssues,
  nextExecutionState,
  stateOfSnapshot,
  validateExecutionState,
} from './validate';

/**
 * Filesystem {@link WorkflowStore}, the "Specification execution store".
 *
 * - Canonical, Git-tracked, next to the Specification:
 *   - `.execution/specification.yaml` (the state of the Specification run) and
 *     `.execution/tasks/<taskId>.yaml` (the states of the Task runs). The leading dot keeps the folder
 *     out of the Specification's document tree;
 *   - `.execution/history/specification/<sequence>.yaml` and
 *     `.execution/history/tasks/<taskId>/<sequence>.yaml`: the history of each run, one file per ended
 *     attempt or return (`./run-history.ts`), written when it ends and rewritten only when its pending
 *     confirmation is decided. The state names the last entry, and a history that does not hold
 *     exactly the entries up to it fails the read. State and entries are one record: they are read,
 *     revisioned, published and committed together;
 *   - `workflow.yaml` beside those entries: the definition the run started with (`./run-workflow.ts`,
 *     ADR 0041), written in the change that creates the run and never again. The version of the state
 *     says whether the run has one, so a missing one fails the read, like one that is not the pinned
 *     definition;
 *   - `<sha256>.profile.yaml` beside those entries: the text of an agent profile attempts of the run
 *     worked with (`./run-profile.ts`), once per content, created only and read only on request;
 *   - `<finding>.decision.yaml` beside those entries: what the owner decided about a finding of the
 *     run outside a finish (ADR 0040), created only. It is no entry: it changes neither the state
 *     nor its revision, so it never stands in the way of the attempt in progress;
 *   - `tasks/index.yaml` (which Tasks exist, in order) and `tasks/<taskId>/task.yaml` (the Task
 *     manifests), with the initial `tasks/<taskId>/task.md`. `tasks/` is reserved: the Specification
 *     documents never list it (`specs/document-rules/document-paths.ts`).
 * - Local: the change journal `<stateRoot>/engine/operations/workflow/<specId>.json` (`./journal.ts`).
 * - Committed like the Specification's documents (`options.commits`): a change is admitted by the
 *   commit policy with its paths before its journal is written (the journal fixes the commit
 *   operation id, the words and each target's `pre`), and the files it published are recorded
 *   (queued for a commit, or in the uncommitted-changes ledger) before the journal is removed, in
 *   the same control-lock section. A pending journal finished by a later change is recorded again
 *   with the same id; the record is idempotent, so a stop anywhere records the change exactly once.
 *
 * A change is first written whole to the journal, then to its files; then the journal is removed.
 * Reads overlay a pending journal and the next change finishes it, so a crash between the files
 * never exposes half a change. A pending journal is only honoured while each target still holds the
 * revision it was planned against or already its new state, and every target is checked again right
 * before it is published, so state changed outside the Engine (a branch switch, a hand edit) is not
 * overwritten: the change and every later read fail closed with `WORKFLOW_STATE_CONFLICT`, naming the
 * journal file the owner deletes by hand to keep the files as they are. A conflict found in the
 * middle of publishing leaves the journal pending; deleting it by hand then keeps a partly applied
 * change (only a concurrent external writer can cause it).
 *
 * Precondition: callers serialize the changes of one Specification, each with the reads it is decided
 * on. The store does not lock; the operations hold the project control lock (cross-process) around
 * both. A caller that only shows the state may read without the lock: `load` looks at the journal
 * again after the files and starts over when a change was published meanwhile, so half a change is
 * neither returned nor reported as damage. Accepted limit: a whole change that fits between the two
 * looks of a read that succeeds is not noticed, so that read can still mix, for example an old Task
 * run with a new Specification. Decisions are judged again under the lock.
 *
 * Every read checks each file strictly (the codecs), the identity of the records (a file holds the
 * record it is named after and the Specification it belongs to), the run histories, the folders and
 * files (`./record-files.ts`: no links, size bounds) and the number of Tasks; a damaged file fails the
 * read with `WORKFLOW_STATE_CORRUPT`. Inconsistencies between the Task files (a Task folder deleted
 * by hand, a run whose Task is gone) are reported as issues instead (`validateExecutionState`). A
 * change is checked whole before its journal is written: an invalid record, or a change that would
 * add an issue, writes nothing.
 *
 * Agent notes (`.execution/notes/<id>.yaml`, ADR 0031) are created with a change like any target and
 * never rewritten, and so are the events of their lifecycle (`<noteId>.<eventId>.yaml`, ADR 0032);
 * they are not part of the snapshot and are read with `readNotes` only. In `.execution/notes/` only
 * `<uuid>.yaml` files are notes and `<uuid>.<uuid>.yaml` files events; every other name is ignored.
 *
 * In `.execution/tasks/` and the history folders only `<name>.yaml` files that are not dot-files are
 * records, and one with another name than a record has there fails closed; below `tasks/`
 * only the index and plain directories named like a Task id are read. Every other name (editor swap
 * files, `Thumbs.db`, `.gitkeep`, merge leftovers) is ignored; a run record name that is not a valid
 * Task id still fails closed. Stage files of an interrupted atomic write of a known file
 * (`.<file>.<uuid>.tmp`) are ignored by reads and removed by the next change that touches the folder.
 */

export { EXECUTION_DIRECTORY };
const SPECIFICATION_FILE = EXECUTION_SPECIFICATION_FILE;
/** How often one read loads the state while other changes keep being published. */
const LOADS_MAX = 5;
/** Task histories read at the same time (each reads several files at once). */
const HISTORY_READ_CONCURRENCY = 4;
/** The commit subject of a change a crash left pending, which the next change finishes publishing. */
const INTERRUPTED_CHANGE_SUMMARY = 'finish an interrupted workflow change';
/** The commit subject of a change that names none. */
const DEFAULT_CHANGE_SUMMARY = 'update the workflow state';
const RUNS_DIRECTORY = EXECUTION_RUNS_DIRECTORY;
const RUN_FILE_SUFFIX = '.yaml';
const NOTES_DIRECTORY = EXECUTION_NOTES_DIRECTORY;

export interface FilesystemWorkflowStoreOptions {
  /** `<home>/.nevo/local/state` of the Project Home. */
  readonly stateRoot: string;
  /** The verified directory of a Specification in the checkout that owns it. */
  readonly specificationDirectory: (specId: string) => Promise<string>;
  /**
   * That directory relative to the repository root, with `/` separators: how an unreadable note file
   * is named to the owner. Asked only when there is one. Default: files are named from the directory.
   */
  readonly specificationPath?: (specId: string) => Promise<string>;
  /**
   * The commit policy of the published files (admitted before a journal is written, recorded after
   * it is published). Default: none.
   */
  readonly commits?: ExecutionStateCommits;
}

interface LoadedState {
  readonly folders: Folders;
  /** The current text of every target read, by `targetKey`: the files with the journal laid over. */
  readonly texts: ReadonlyMap<string, string>;
  readonly journal: Journal | undefined;
  readonly snapshot: ExecutionSnapshot;
}

/**
 * The texts of one run's history folder: its entries by sequence, its decisions by finding, the
 * definition the run started with.
 */
interface RunFiles {
  readonly entries: ReadonlyMap<number, string>;
  readonly decisions: ReadonlyMap<string, string>;
  readonly workflow?: string;
}

const NO_RUN_FILES: RunFiles = { entries: new Map(), decisions: new Map() };
const isEmptyHistory = ({ entries, decisions, workflow }: RunFiles) =>
  entries.size + decisions.size === 0 && workflow === undefined;

interface Folders {
  readonly root: string;
  readonly execution: RecordFolder;
  readonly runs: RecordFolder;
  /** The folder of the Task histories, one folder per Task. */
  readonly taskHistories: RecordFolder;
  readonly tasks: RecordFolder;
  readonly notes: RecordFolder;
  readonly journal: RecordFolder;
}

function assertSpecId(specId: string): void {
  if (!isValidSpecificationId(specId)) {
    throw new WorkflowError('WORKFLOW_SUBJECT_NOT_FOUND', 'Invalid Specification identity.');
  }
}

const runFileName = (taskId: string) => `${taskId}${RUN_FILE_SUFFIX}`;
const isRunFileName = (name: string) =>
  name.endsWith(RUN_FILE_SUFFIX) && isValidTaskId(name.slice(0, -RUN_FILE_SUFFIX.length));
const SPECIFICATION: JournalTarget = { target: 'specification' };
const INDEX: JournalTarget = { target: 'task-index' };
const runTarget = (taskId: string): JournalTarget => ({ target: 'task-run', taskId });
const entryTarget = (taskId: string | undefined, sequence: number): JournalTarget => ({
  target: 'run-entry',
  ...(taskId !== undefined ? { taskId } : {}),
  sequence,
});
const workflowTarget = (taskId: string | undefined): JournalTarget => ({
  target: 'run-workflow',
  ...(taskId !== undefined ? { taskId } : {}),
});
const decisionTarget = (decision: Pick<FindingDecision, 'taskId' | 'finding'>): JournalTarget => ({
  target: 'finding-decision',
  ...(decision.taskId !== undefined ? { taskId: decision.taskId } : {}),
  finding: decision.finding,
});
const profileTarget = (taskId: string | undefined, sha256: string): JournalTarget => ({
  target: 'run-profile',
  ...(taskId !== undefined ? { taskId } : {}),
  sha256,
});
const isEntryFileName = (name: string) => sequenceOfEntryFile(name) !== undefined;
const isHistoryFileName = (name: string) =>
  isEntryFileName(name) ||
  isRunWorkflowFile(name) ||
  isRunProfileFile(name) ||
  findingOfDecisionFile(name) !== undefined;
/** The folder of a run's entries, below the Specification directory. */
const historySegments = (taskId: string | undefined): readonly string[] => [
  EXECUTION_DIRECTORY,
  EXECUTION_HISTORY_DIRECTORY,
  ...(taskId === undefined ? [EXECUTION_SPECIFICATION_HISTORY] : [RUNS_DIRECTORY, taskId]),
];
const manifestTarget = (taskId: string): JournalTarget => ({ target: 'task-manifest', taskId });
const noteTarget = (noteId: string): JournalTarget => ({ target: 'note', noteId });
const noteFileName = (noteId: string) => `${noteId}${RUN_FILE_SUFFIX}`;
const isNoteFileName = (name: string) =>
  name.endsWith(RUN_FILE_SUFFIX) && isNoteId(name.slice(0, -RUN_FILE_SUFFIX.length));
const noteIdOfFile = (name: string) => name.slice(0, -RUN_FILE_SUFFIX.length);
const noteEventTarget = (event: AgentNoteEvent): JournalTarget => ({
  target: 'note-event',
  noteId: event.noteId,
  eventId: event.id,
});
const noteEventFileName = (noteId: string, eventId: string) =>
  `${noteId}.${eventId}${RUN_FILE_SUFFIX}`;
/** The note and event ids of an event file name (`<uuid>.<uuid>.yaml`), or `undefined`. */
function noteEventIdsOf(name: string): { noteId: string; eventId: string } | undefined {
  if (!name.endsWith(RUN_FILE_SUFFIX)) {
    return undefined;
  }

  const [noteId, eventId, ...rest] = name.slice(0, -RUN_FILE_SUFFIX.length).split('.');

  return noteId !== undefined &&
    eventId !== undefined &&
    rest.length === 0 &&
    isNoteId(noteId) &&
    isNoteId(eventId)
    ? { noteId, eventId }
    : undefined;
}

const isNoteFolderFileName = (name: string) =>
  isNoteFileName(name) || noteEventIdsOf(name) !== undefined;

/**
 * The files of the notes folder by name. One that is too large or no regular file is a problem of its
 * note, not of the folder: the others are read. (The reason names no path of the machine.)
 */
async function noteContents(
  folder: RecordFolder,
  names: readonly string[],
): Promise<Map<string, { text: string } | { problem: string }>> {
  try {
    const texts = await readRecordFiles(folder, names, RESOURCE_BYTES_MAX);

    return new Map([...texts].map(([name, text]) => [name, { text }]));
  } catch (error) {
    if (!isStateCorrupt(error)) {
      throw error;
    }
  }

  const contents = new Map<string, { text: string } | { problem: string }>();
  for (const name of names) {
    try {
      const text = await readRecordFile(folder, name, RESOURCE_BYTES_MAX);
      if (text !== undefined) {
        contents.set(name, { text });
      }
    } catch (error) {
      if (!isStateCorrupt(error)) {
        throw error;
      }

      contents.set(name, { problem: 'Not a regular file, or larger than allowed.' });
    }
  }

  return contents;
}

const isStateCorrupt = (error: unknown): boolean =>
  error instanceof WorkflowError && error.code === 'WORKFLOW_STATE_CORRUPT';

/** Where a target lives relative to the Specification directory (POSIX). */
function pathOfTarget(target: JournalTarget): string {
  switch (target.target) {
    case 'specification':
      return `${EXECUTION_DIRECTORY}/${SPECIFICATION_FILE}`;
    case 'task-run':
      return `${EXECUTION_DIRECTORY}/${RUNS_DIRECTORY}/${runFileName(target.taskId)}`;
    case 'run-entry':
      return [...historySegments(target.taskId), runEntryFileName(target.sequence)].join('/');
    case 'run-workflow':
      return [...historySegments(target.taskId), EXECUTION_RUN_WORKFLOW_FILE].join('/');
    case 'run-profile':
      return [...historySegments(target.taskId), runProfileFileName(target.sha256)].join('/');
    case 'finding-decision':
      return [...historySegments(target.taskId), findingDecisionFileName(target.finding)].join('/');
    case 'task-index':
      return `${TASKS_FOLDER}/${TASK_INDEX_FILE}`;
    case 'task-manifest':
      return `${TASKS_FOLDER}/${target.taskId}/${TASK_MANIFEST_FILE}`;
    case 'task-document':
      return `${TASKS_FOLDER}/${target.taskId}/${target.path}`;
    case 'note':
      return `${EXECUTION_DIRECTORY}/${NOTES_DIRECTORY}/${noteFileName(target.noteId)}`;
    case 'note-event':
      return `${EXECUTION_DIRECTORY}/${NOTES_DIRECTORY}/${noteEventFileName(target.noteId, target.eventId)}`;
  }
}

function fileStateOf(text: string | null | undefined): ExecutionFileState {
  return text === null || text === undefined
    ? null
    : { sha256: sha256Hex(text), bytes: Buffer.byteLength(text, 'utf8') };
}

function versioned<T>(text: string, parse: (source: string) => T): Versioned<T> {
  return { value: parse(text), revision: sha256Hex(text) };
}

export function createFilesystemWorkflowStore(
  options: FilesystemWorkflowStoreOptions,
): WorkflowStore {
  return createStore(options, () => Promise.resolve());
}

/**
 * Tests only, not exported from the package: {@link createFilesystemWorkflowStore} that runs
 * `beforePublishTarget` before each target is published, so a test can interleave another writer.
 */
export function createFilesystemWorkflowStoreForTest(
  options: FilesystemWorkflowStoreOptions,
  beforePublishTarget: (write: JournalWrite) => Promise<void>,
  hooks: RecordHooks = {},
): WorkflowStore {
  return createStore(options, beforePublishTarget, hooks);
}

/**
 * Tests only: points around the commit record of a published change (a test throws to cut there), and
 * around each look at the journal (a test lets another writer go on before or after it).
 */
export interface RecordHooks {
  /** The files are published, the record not made yet. */
  readonly beforeRecord?: () => Promise<void>;
  /** The record is made, the journal not removed yet. */
  readonly afterRecord?: () => Promise<void>;
  readonly aroundJournalLook?: (
    look: () => Promise<string | undefined>,
  ) => Promise<string | undefined>;
}

function createStore(
  options: FilesystemWorkflowStoreOptions,
  beforePublishTarget: (write: JournalWrite) => Promise<void>,
  hooks: RecordHooks = {},
): WorkflowStore {
  const beforeRecord = hooks.beforeRecord ?? (() => Promise.resolve());
  const afterRecord = hooks.afterRecord ?? (() => Promise.resolve());
  const aroundJournalLook = hooks.aroundJournalLook ?? ((look) => look());
  /** The local file name of a Specification's journal. */
  const stateFileName = (specId: string) => `${specId}.json`;
  const commits = options.commits ?? NO_EXECUTION_STATE_COMMITS;

  async function foldersOf(specId: string): Promise<Folders> {
    const root = await options.specificationDirectory(specId);

    return {
      root,
      execution: { root, segments: [EXECUTION_DIRECTORY] },
      runs: { root, segments: [EXECUTION_DIRECTORY, RUNS_DIRECTORY] },
      taskHistories: {
        root,
        segments: [EXECUTION_DIRECTORY, EXECUTION_HISTORY_DIRECTORY, RUNS_DIRECTORY],
      },
      tasks: { root, segments: [TASKS_FOLDER] },
      notes: { root, segments: [EXECUTION_DIRECTORY, NOTES_DIRECTORY] },
      journal: { root: options.stateRoot, segments: [...JOURNAL_FOLDER_SEGMENTS] },
    };
  }

  const taskFolder = (folders: Folders, taskId: string): RecordFolder => ({
    root: folders.root,
    segments: [TASKS_FOLDER, taskId],
  });

  const historyFolder = (folders: Folders, taskId: string | undefined): RecordFolder => ({
    root: folders.root,
    segments: historySegments(taskId),
  });

  /** Where a target lives: its folder, its file name and the size bound of a read. */
  function locate(
    folders: Folders,
    target: JournalTarget,
  ): { folder: RecordFolder; name: string; maxBytes: number } {
    switch (target.target) {
      case 'specification':
        return {
          folder: folders.execution,
          name: SPECIFICATION_FILE,
          maxBytes: RUN_RECORD_GUARD_BYTES,
        };
      case 'task-run':
        return {
          folder: folders.runs,
          name: runFileName(target.taskId),
          maxBytes: RUN_RECORD_GUARD_BYTES,
        };
      case 'run-entry':
        return {
          folder: historyFolder(folders, target.taskId),
          name: runEntryFileName(target.sequence),
          maxBytes: RUN_RECORD_GUARD_BYTES,
        };
      case 'run-workflow':
        return {
          folder: historyFolder(folders, target.taskId),
          name: EXECUTION_RUN_WORKFLOW_FILE,
          maxBytes: RUN_RECORD_GUARD_BYTES,
        };
      case 'run-profile':
        return {
          folder: historyFolder(folders, target.taskId),
          name: runProfileFileName(target.sha256),
          maxBytes: RUN_RECORD_GUARD_BYTES,
        };
      case 'finding-decision':
        return {
          folder: historyFolder(folders, target.taskId),
          name: findingDecisionFileName(target.finding),
          maxBytes: RESOURCE_BYTES_MAX,
        };
      case 'task-index':
        return { folder: folders.tasks, name: TASK_INDEX_FILE, maxBytes: RESOURCE_BYTES_MAX };
      case 'task-manifest':
        return {
          folder: taskFolder(folders, target.taskId),
          name: TASK_MANIFEST_FILE,
          maxBytes: RESOURCE_BYTES_MAX,
        };
      case 'task-document': {
        const segments = target.path.split('/');
        const name = segments.pop() ?? target.path;

        return {
          folder: {
            root: folders.root,
            segments: [TASKS_FOLDER, target.taskId, ...segments],
          },
          name,
          maxBytes: TEXT_CONTENT_MAX_BYTES,
        };
      }

      case 'note':
        return {
          folder: folders.notes,
          name: noteFileName(target.noteId),
          maxBytes: RESOURCE_BYTES_MAX,
        };
      case 'note-event':
        return {
          folder: folders.notes,
          name: noteEventFileName(target.noteId, target.eventId),
          maxBytes: RESOURCE_BYTES_MAX,
        };
    }
  }

  async function readTarget(folders: Folders, target: JournalTarget): Promise<string | undefined> {
    const { folder, name, maxBytes } = locate(folders, target);

    return readRecordFile(folder, name, maxBytes);
  }

  /**
   * The names of the history entries in a folder, in history order, and of the finding decisions
   * and the run's definition beside them (the agent profile texts are read on their own); any other
   * record name is corrupt.
   */
  async function listHistory(folder: RecordFolder): Promise<{
    readonly entries: string[];
    readonly decisions: string[];
    readonly workflow: string[];
  }> {
    const names = (await listFolder(folder))
      .filter((name) => !name.startsWith('.') && name.endsWith(RUN_FILE_SUFFIX))
      .sort();
    const entries = names.filter(isEntryFileName);
    const decisions = names.filter((name) => findingOfDecisionFile(name) !== undefined);
    const workflow = names.filter(isRunWorkflowFile);
    const foreign = names.find((name) => !isHistoryFileName(name));
    if (foreign !== undefined) {
      throw new WorkflowError(
        'WORKFLOW_STATE_CORRUPT',
        `Unexpected file "${foreign}" in the run history "${folder.segments.join('/')}".`,
      );
    }

    return { entries, decisions, workflow };
  }

  /** The texts of a run's history files as they are. */
  async function readHistory(folders: Folders, taskId: string | undefined): Promise<RunFiles> {
    const folder = historyFolder(folders, taskId);
    const names = await listHistory(folder);
    const entries = await readRecordFiles(folder, names.entries, RUN_RECORD_GUARD_BYTES);
    const decisions = await readRecordFiles(folder, names.decisions, RESOURCE_BYTES_MAX);
    const [workflow] = (
      await readRecordFiles(folder, names.workflow, RUN_RECORD_GUARD_BYTES)
    ).values();

    return {
      entries: new Map([...entries].map(([name, text]) => [sequenceOfEntryFile(name) ?? 0, text])),
      decisions: new Map(
        [...decisions].map(([name, text]) => [findingOfDecisionFile(name) ?? '', text]),
      ),
      ...(workflow !== undefined ? { workflow } : {}),
    };
  }

  /** The texts of every Task history that has a folder, by Task id. */
  async function readTaskHistories(folders: Folders): Promise<Map<string, RunFiles>> {
    const taskIds = await listSubfolders(folders.taskHistories, () => true);
    const histories = await mapBounded(taskIds, HISTORY_READ_CONCURRENCY, (taskId) =>
      readHistory(folders, taskId),
    );

    return new Map(taskIds.map((taskId, index) => [taskId, histories[index] ?? NO_RUN_FILES]));
  }

  /** The states of the Task runs as they are, by Task id. */
  async function readRuns(folders: Folders): Promise<Map<string, string>> {
    // Stage files are dot-files too.
    const names = (await listFolder(folders.runs))
      .filter((name) => !name.startsWith('.') && name.endsWith(RUN_FILE_SUFFIX))
      .sort();
    for (const name of names) {
      if (!isRunFileName(name)) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CORRUPT',
          `Unexpected file "${name}" among the Task runs.`,
        );
      }
    }

    if (names.length > TASKS_PER_SPECIFICATION_MAX) {
      throw new WorkflowError(
        'WORKFLOW_STATE_CORRUPT',
        'The Specification holds more Task run records than it may have.',
      );
    }

    const runs = new Map<string, string>();
    for (const [name, text] of await readRecordFiles(folders.runs, names, RUN_RECORD_GUARD_BYTES)) {
      runs.set(name.slice(0, -RUN_FILE_SUFFIX.length), text);
    }

    return runs;
  }

  const readJournalText = (specId: string, folders: Folders) =>
    aroundJournalLook(() =>
      readRecordFile(folders.journal, stateFileName(specId), JOURNAL_GUARD_BYTES),
    );

  function conflictWithJournal(specId: string, folders: Folders): WorkflowError {
    return new WorkflowError(
      'WORKFLOW_STATE_CONFLICT',
      `The execution state changed outside the Engine while a change was pending, so the pending change is not applied. Delete the local journal "${join(options.stateRoot, ...folders.journal.segments, stateFileName(specId))}" to keep the files as they are. If the change was published in part, restore the state file and its history from Git together after that.`,
    );
  }

  /**
   * The current state, also for a caller without the lock. A change writes its journal first and
   * removes it last, so a load between two looks that find different journals is repeated with the
   * later one. A load that fails between two equal looks is repeated too: a whole change may have
   * been published in between. It is damage when it fails the same way again, because a published
   * change stays (nothing removes a history entry), so its second load finds it whole.
   */
  async function load(specId: string): Promise<LoadedState> {
    const folders = await foldersOf(specId);
    let journalText = await readJournalText(specId, folders);
    let failure: string | undefined;
    for (let loads = 1; ; loads += 1) {
      const [outcome] = await Promise.allSettled([loadWith(specId, folders, journalText)]);
      const problem = outcome.status === 'rejected' ? String(outcome.reason) : undefined;
      const latest = await readJournalText(specId, folders);
      const undisturbed = latest === journalText;
      if ((undisturbed && (problem === undefined || problem === failure)) || loads === LOADS_MAX) {
        if (outcome.status === 'rejected') {
          throw outcome.reason;
        }

        return outcome.value;
      }

      failure = undisturbed ? problem : undefined;
      journalText = latest;
    }
  }

  /** The files with the pending journal of `journalText` laid over them. */
  async function loadWith(
    specId: string,
    folders: Folders,
    journalText: string | undefined,
  ): Promise<LoadedState> {
    const journal = journalText === undefined ? undefined : parseJournal(journalText, specId);
    const writes = journal?.writes ?? [];
    for (const write of writes) {
      if (!holdsPlannedRevision(await readTarget(folders, write), write)) {
        throw conflictWithJournal(specId, folders);
      }
    }

    const pending = new Map(writes.map((write) => [targetKey(write), write.text]));
    const texts = new Map<string, string>();
    /** The current text of a target: the journal's when it writes the target, else the file's. */
    const current = (target: JournalTarget, fromFile?: string) => {
      const key = targetKey(target);
      const text = pending.has(key) ? (pending.get(key) ?? undefined) : fromFile;
      if (text !== undefined) {
        texts.set(key, text);
      }

      return text;
    };

    /** The definition a run started with; `undefined` for a run started before runs carried one. */
    const definitionOf = (
      {
        value,
        carriesDefinition,
      }: { readonly carriesDefinition: boolean; readonly value: { readonly run: RunState } },
      taskId: string | undefined,
      stored: string | undefined,
    ) => {
      const target = workflowTarget(taskId);
      const text = current(target, stored);
      const path = pathOfTarget(target);
      if (text === undefined && carriesDefinition) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CORRUPT',
          `The workflow definition the run started with, "${path}", is missing. Restore the file from Git; the run is not continued on another definition.`,
        );
      }

      return text === undefined ? undefined : parseRunWorkflow(text, value.run.workflow, path);
    };

    /** A run record: its state with the history the state says it has. */
    const recordOf = <T extends SpecificationExecutionRecord | TaskRunRecord>(
      state: ParsedState<StateOf<T>>,
      taskId: string | undefined,
      { entries: history, workflow }: RunFiles,
    ): Versioned<T> => {
      const owner: EntryOwner = { specId, ...(taskId !== undefined ? { taskId } : {}) };
      const files = new Map(history);
      for (const write of writes) {
        if (write.target === 'run-entry' && write.taskId === taskId) {
          files.set(write.sequence, '');
        }
      }

      const { lastEntry } = state.value.run;
      requireEntries(lastEntry, new Set(files.keys()), historySegments(taskId).join('/'));
      const entries = Array.from({ length: lastEntry }, (_, index) => {
        const sequence = index + 1;
        const text = current(entryTarget(taskId, sequence), history.get(sequence)) ?? '';

        return parseRunEntry(text, owner, sequence);
      });

      return {
        value: {
          ...state.value,
          run: joinRun(
            state.value.run,
            entries.map((entry) => entry.value),
            definitionOf(state, taskId, workflow),
          ),
        } as unknown as T,
        // One revision for the state and its entries: they are planned against and replaced together.
        revision: sha256Hex([state.sha256, ...entries.map((entry) => entry.sha256)].join('\n')),
      };
    };

    /** The finding decisions of every run, the journal's laid over the files. */
    const decisionsOf = (
      runs: readonly (readonly [string | undefined, ReadonlyMap<string, string>])[],
    ): FindingDecision[] => {
      const found = new Map<string, FindingDecision>();
      const add = (taskId: string | undefined, finding: string, text: string) => {
        const owner: EntryOwner = { specId, ...(taskId !== undefined ? { taskId } : {}) };
        const decision = parseFindingDecision(text, owner, finding);
        found.set(targetKey(decisionTarget(decision)), decision);
      };

      for (const [taskId, decisions] of runs) {
        for (const [finding, text] of decisions) {
          add(taskId, finding, text);
        }
      }

      for (const write of writes) {
        if (write.target === 'finding-decision' && write.text !== null) {
          add(write.taskId, write.finding, write.text);
        }
      }

      return [...found.values()].sort(byRunAndFinding);
    };

    const files = await readRuns(folders);
    const histories = await readTaskHistories(folders);
    for (const write of writes) {
      if (write.target === 'task-run') {
        files.set(write.taskId, '');
      }
    }

    const runs: Versioned<TaskRunRecord>[] = [];
    for (const taskId of [...files.keys()].sort()) {
      const text = current(runTarget(taskId), files.get(taskId));
      if (text === undefined) {
        continue;
      }

      const state = parseTaskRunState(text);
      if (state.value.taskId !== taskId) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CORRUPT',
          `The Task run record "${runFileName(taskId)}" holds another Task.`,
        );
      }

      runs.push(recordOf<TaskRunRecord>(state, taskId, histories.get(taskId) ?? NO_RUN_FILES));
    }

    const orphan = [...histories].find(
      ([taskId, history]) => !isEmptyHistory(history) && !files.has(taskId),
    );
    if (orphan !== undefined) {
      throw new WorkflowError(
        'WORKFLOW_STATE_CORRUPT',
        `The run history "${historySegments(orphan[0]).join('/')}" belongs to no Task run; restore the state file and its history from Git together.`,
      );
    }

    const specificationText = current(SPECIFICATION, await readTarget(folders, SPECIFICATION));
    const specificationHistory = await readHistory(folders, undefined);
    if (specificationText === undefined && !isEmptyHistory(specificationHistory)) {
      throw new WorkflowError(
        'WORKFLOW_STATE_CORRUPT',
        `The run history "${historySegments(undefined).join('/')}" belongs to no Specification run; restore the state file and its history from Git together.`,
      );
    }

    const specification =
      specificationText === undefined
        ? undefined
        : recordOf<SpecificationExecutionRecord>(
            parseSpecificationState(specificationText),
            undefined,
            specificationHistory,
          );
    const findingDecisions = decisionsOf([
      [undefined, specificationHistory.decisions],
      ...[...histories].map(([taskId, history]) => [taskId, history.decisions] as const),
    ]);
    const indexText = current(INDEX, await readTarget(folders, INDEX));
    const index = indexText === undefined ? undefined : versioned(indexText, parseTaskIndex);

    const manifests: Versioned<TaskManifest>[] = [];
    for (const { id } of index?.value.tasks ?? []) {
      const target = manifestTarget(id);
      const text = pending.has(targetKey(target))
        ? current(target)
        : current(target, await readTarget(folders, target));
      if (text !== undefined) {
        manifests.push(versioned(text, (source) => parseTaskManifest(source, id)));
      }
    }

    const folderNames = new Set(await listSubfolders(folders.tasks, isValidTaskId));
    for (const write of writes) {
      if (write.target === 'task-manifest' && write.text === null) {
        folderNames.delete(write.taskId);
      } else if (
        (write.target === 'task-manifest' || write.target === 'task-document') &&
        write.text !== null
      ) {
        folderNames.add(write.taskId);
      }
    }

    const snapshot: ExecutionSnapshot = {
      specId,
      ...(specification ? { specification } : {}),
      ...(index ? { index } : {}),
      manifests,
      runs,
      ...(findingDecisions.length > 0 ? { findingDecisions } : {}),
      folders: [...folderNames].sort(),
      issues: [],
    };
    const issues = validateExecutionState(specId, stateOfSnapshot(snapshot));

    return { folders, texts, journal, snapshot: { ...snapshot, issues } };
  }

  /**
   * Publish the journal's writes, each only while its target still holds the planned revision, and
   * name the files that changed with their content before (the journal's `pre`; a journal without
   * one reports what the target held) and after. The journal stays: its record comes first.
   */
  async function publish(
    specId: string,
    folders: Folders,
    journal: Journal,
  ): Promise<ExecutionFileWrite[]> {
    const published: ExecutionFileWrite[] = [];
    for (const write of journal.writes) {
      await beforePublishTarget(write);
      const { folder, name } = locate(folders, write);
      const before = await readTarget(folders, write);
      if (!holdsPlannedRevision(before, write)) {
        throw conflictWithJournal(specId, folders);
      }

      const pre = write.pre !== undefined ? write.pre : fileStateOf(before);
      const post = fileStateOf(write.text);
      if (pre?.sha256 !== post?.sha256 || pre?.bytes !== post?.bytes) {
        published.push({ path: pathOfTarget(write), pre, post });
      }

      if (write.text === null) {
        await removeRecordFile(folder, name);
      } else {
        await writeRecordFile(folder, name, write.text);
      }
    }

    for (const write of journal.writes) {
      if (write.target === 'task-manifest' && write.text === null) {
        await removeEmptyTree(taskFolder(folders, write.taskId));
      }
    }

    return published;
  }

  /**
   * Publish a journal under the commit policy: admitted with its paths and commit operation id before
   * `writeFirst` (the journal file of a new change) and anything else is written; recorded once its
   * files are in place and BEFORE the journal is removed. A stop anywhere leaves the journal, and the
   * next change publishes it again and records it with the same id and `pre` (the record is
   * idempotent), so the change is recorded exactly once. A record that fails leaves the journal too:
   * the change is visible (reads overlay it) and the next change records it.
   */
  async function publishCommitted(
    specId: string,
    folders: Folders,
    journal: Journal,
    writeFirst?: () => Promise<void>,
  ): Promise<string> {
    const commit = journal.commit ?? {
      operationId: randomUUID(),
      summary: INTERRUPTED_CHANGE_SUMMARY,
    };
    const admitted = await commits.admit(
      specId,
      journal.writes.map(pathOfTarget),
      commit.operationId,
    );
    await writeFirst?.();
    const published = await publish(specId, folders, journal);
    await beforeRecord();
    await admitted.record(commit.summary, published);
    await afterRecord();
    await removeRecordFile(folders.journal, stateFileName(specId));

    return commit.operationId;
  }

  /** Remove the stage files of the folders the change touches. */
  async function removeStaleStageFiles(folders: Folders, change: ExecutionChange): Promise<void> {
    await removeStageFiles(folders.execution, (name) => name === SPECIFICATION_FILE);
    await removeStageFiles(folders.runs, isRunFileName);
    const histories = new Set([
      ...(change.specification ? [undefined] : []),
      ...[...(change.runs ?? []), ...(change.findingDecisions ?? [])].map(({ taskId }) => taskId),
    ]);
    for (const taskId of histories) {
      await removeStageFiles(historyFolder(folders, taskId), isHistoryFileName);
    }

    await removeStageFiles(folders.tasks, (name) => name === TASK_INDEX_FILE);
    if ((change.notes ?? []).length > 0 || (change.noteEvents ?? []).length > 0) {
      await removeStageFiles(folders.notes, isNoteFolderFileName);
    }

    const taskIds = new Set([
      ...(change.manifests ?? []).map((write) => write.taskId),
      ...(change.documents ?? []).map((write) => write.taskId),
    ]);
    for (const taskId of taskIds) {
      await removeStageFiles(
        taskFolder(folders, taskId),
        (name) => name === TASK_MANIFEST_FILE || isTaskDocumentPath(name),
      );
    }
  }

  async function apply(specId: string, change: ExecutionChange): Promise<AppliedExecutionChange> {
    assertChangeIdentity(change);
    const current = await load(specId);
    change.verifySnapshot?.(current.snapshot);
    const { folders, texts } = current;
    await removeStaleStageFiles(folders, change);
    const recovered = current.journal
      ? {
          recovered: await publishCommitted(specId, folders, current.journal),
          ...(current.journal.commit !== undefined
            ? { recoveredSummary: current.journal.commit.summary }
            : {}),
        }
      : {};

    // After the pending journal is published, a target's file holds its current state; texts that
    // were not read on load (a manifest of an unregistered folder, documents) are read now.
    const currentText = async (target: JournalTarget) =>
      texts.get(targetKey(target)) ??
      (target.target === 'specification' ||
      target.target === 'task-index' ||
      target.target === 'task-run' ||
      target.target === 'run-entry' ||
      target.target === 'run-workflow'
        ? undefined
        : await readTarget(folders, target));

    const writes: JournalWrite[] = [];
    const requireRevision = (revision: string | null, expected: string | null) => {
      if (revision !== expected) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CONFLICT',
          'The execution state changed meanwhile.',
        );
      }
    };

    const plan = async (
      target: JournalTarget,
      expected: string | null,
      text: () => string | null,
    ) => {
      const before = await currentText(target);
      requireRevision(revisionOf(before), expected);
      writes.push({ ...target, text: text(), expected, pre: fileStateOf(before) });
    };

    /** A run record: its state file, the entries the change adds or amends, a new run's definition. */
    const planRecord = async <T extends SpecificationExecutionRecord | TaskRunRecord>(
      target: JournalTarget,
      taskId: string | undefined,
      stored: Versioned<T> | undefined,
      write: RecordWrite<T>,
    ) => {
      requireRevision(stored?.revision ?? null, write.expected);
      if (!stored) {
        assertNewRunCarriesDefinition(write.next.run);
      }

      const { state, entries, workflow } = serializeRunRecord(write.next, stored?.value.run);
      for (const file of [
        ...(workflow !== undefined ? [{ target: workflowTarget(taskId), text: workflow }] : []),
        { target, text: state },
        ...entries.map(({ sequence, text }) => ({ target: entryTarget(taskId, sequence), text })),
      ]) {
        const before = await currentText(file.target);
        writes.push({
          ...file.target,
          text: file.text,
          expected: revisionOf(before),
          pre: fileStateOf(before),
        });
      }
    };

    if (change.specification) {
      await planRecord(
        SPECIFICATION,
        undefined,
        current.snapshot.specification,
        change.specification,
      );
    }

    if (change.index) {
      const { next } = change.index;
      await plan(INDEX, change.index.expected, () => serializeTaskIndex(next));
    }

    for (const write of change.manifests ?? []) {
      const { next } = write;
      await plan(manifestTarget(write.taskId), write.expected, () =>
        next === null ? null : serializeTaskManifest(next),
      );
    }

    for (const write of change.documents ?? []) {
      const target: JournalTarget = {
        target: 'task-document',
        taskId: write.taskId,
        path: write.path,
      };
      const before = await currentText(target);
      if (write.expected !== undefined) {
        requireRevision(revisionOf(before), write.expected);
      } else if (write.text !== null && before !== undefined) {
        // Not a concurrent writer: a file the snapshot does not show (for example the `task.md` left
        // in the folder of a dangling index entry) would be overwritten.
        throw new WorkflowError(
          'WORKFLOW_STATE_CORRUPT',
          `The Task folder holds "tasks/${write.taskId}/${write.path}" already, so the Task cannot be created there; restore its task.yaml or remove the file.`,
        );
      }

      if (write.text !== null || before !== undefined) {
        writes.push({
          ...target,
          text: write.text,
          expected: revisionOf(before),
          pre: fileStateOf(before),
        });
      }
    }

    for (const write of change.runs ?? []) {
      await planRecord(
        runTarget(write.taskId),
        write.taskId,
        current.snapshot.runs.find((entry) => entry.value.taskId === write.taskId),
        write,
      );
    }

    for (const profile of change.profiles ?? []) {
      const target = profileTarget(profile.taskId, profile.sha256);
      const stored = await readTarget(folders, target);
      if (stored !== undefined) {
        parseRunProfile(stored, profile.sha256);
        continue;
      }

      writes.push({ ...target, text: serializeRunProfile(profile), expected: null, pre: null });
    }

    for (const decision of change.findingDecisions ?? []) {
      const target = decisionTarget(decision);
      if ((await readTarget(folders, target)) !== undefined) {
        throw decidedAlready(decision);
      }

      writes.push({
        ...target,
        text: serializeFindingDecision(specId, decision),
        expected: null,
        pre: null,
      });
    }

    for (const note of change.notes ?? []) {
      const target = noteTarget(note.id);
      if ((await readTarget(folders, target)) !== undefined) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CONFLICT',
          `The agent note "${note.id}" exists already.`,
        );
      }

      writes.push({ ...target, text: serializeAgentNote(note), expected: null, pre: null });
    }

    for (const event of change.noteEvents ?? []) {
      const target = noteEventTarget(event);
      if ((await readTarget(folders, target)) !== undefined) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CONFLICT',
          `The change "${event.id}" of the agent note "${event.noteId}" exists already.`,
        );
      }

      writes.push({ ...target, text: serializeAgentNoteEvent(event), expected: null, pre: null });
    }

    // The whole state the change produces is checked before the journal exists.
    assertNoNewIssues(
      current.snapshot.issues,
      validateExecutionState(specId, nextExecutionState(stateOfSnapshot(current.snapshot), change)),
    );
    if (writes.length === 0) {
      return recovered;
    }

    const journal = pendingJournal(specId, writes, {
      operationId: change.operationId ?? randomUUID(),
      summary: change.summary ?? DEFAULT_CHANGE_SUMMARY,
    });
    const operationId = await publishCommitted(specId, folders, journal, () =>
      writeRecordFile(folders.journal, stateFileName(specId), serializeJournal(journal)),
    );

    return { ...recovered, operationId };
  }

  return {
    async read(specId): Promise<ExecutionSnapshot> {
      assertSpecId(specId);

      return (await load(specId)).snapshot;
    },

    async apply(specId, change): Promise<AppliedExecutionChange> {
      assertSpecId(specId);

      return apply(specId, change);
    },

    async readNotes(specId): Promise<AgentNoteFiles> {
      assertSpecId(specId);
      const folders = await foldersOf(specId);
      const journalText = await readJournalText(specId, folders);
      const journal = journalText === undefined ? undefined : parseJournal(journalText, specId);
      // Stage files are dot-files too. Texts by file name: the journal's laid over the folder's.
      const names = (await listFolder(folders.notes)).filter(
        (name) => !name.startsWith('.') && isNoteFolderFileName(name),
      );
      const contents = new Map<string, { text: string } | { problem: string }>();
      for (const write of journal?.writes ?? []) {
        if ((write.target === 'note' || write.target === 'note-event') && write.text !== null) {
          if (!holdsPlannedRevision(await readTarget(folders, write), write)) {
            throw conflictWithJournal(specId, folders);
          }

          contents.set(locate(folders, write).name, { text: write.text });
        }
      }

      const stored = await noteContents(
        folders.notes,
        names.filter((name) => !contents.has(name)),
      );
      for (const [name, content] of stored) {
        contents.set(name, content);
      }

      const files = noteFilesOf(
        [...contents].map(([name, content]) => ({
          name,
          ...(noteEventIdsOf(name) ?? { noteId: noteIdOfFile(name) }),
          ...content,
        })),
        [EXECUTION_DIRECTORY, NOTES_DIRECTORY].join('/'),
      );
      if (files.unreadable.length === 0 || options.specificationPath === undefined) {
        return files;
      }

      const directory = await options.specificationPath(specId);

      return {
        ...files,
        unreadable: files.unreadable.map((file) => ({
          ...file,
          path: `${directory}/${file.path}`,
        })),
      };
    },

    async readRunProfile(specId, { taskId }, sha256): Promise<string | undefined> {
      assertSpecId(specId);
      if (!isRunProfileDigest(sha256) || (taskId !== undefined && !isValidTaskId(taskId))) {
        return undefined;
      }

      const folders = await foldersOf(specId);
      const target = profileTarget(taskId, sha256);
      const journalText = await readJournalText(specId, folders);
      const pending =
        journalText === undefined
          ? undefined
          : parseJournal(journalText, specId).writes.find(
              (write) => targetKey(write) === targetKey(target),
            )?.text;
      const text = pending ?? (await readTarget(folders, target));

      return text === undefined ? undefined : parseRunProfile(text, sha256);
    },

    async taskFolderExists(specId, taskId): Promise<boolean> {
      assertSpecId(specId);
      const { folders, snapshot } = await load(specId);
      const names = [...(await listSubfolders(folders.tasks, () => true)), ...snapshot.folders];

      return names.some((name) => foldPathKey(name) === foldPathKey(taskId));
    },

    async taskFiles(specId, taskId): Promise<readonly string[]> {
      assertSpecId(specId);
      if (!isValidTaskId(taskId)) {
        throw new WorkflowError('WORKFLOW_SUBJECT_NOT_FOUND', 'Invalid Task identity.');
      }

      // Only the folder and the pending journal's writes matter: no load of the whole state (every
      // manifest and run parsed and validated), which made one listing cost a full read.
      const folders = await foldersOf(specId);
      const journalText = await readJournalText(specId, folders);
      const journal = journalText === undefined ? undefined : parseJournal(journalText, specId);
      const files = new Map(
        (await listTree(taskFolder(folders, taskId), TASK_FOLDER_FILES_LISTED)).map(
          (path) => [foldPathKey(path), path] as const,
        ),
      );
      for (const write of journal?.writes ?? []) {
        const path =
          write.target === 'task-manifest' && write.taskId === taskId
            ? TASK_MANIFEST_FILE
            : write.target === 'task-document' && write.taskId === taskId
              ? write.path
              : undefined;
        if (path !== undefined && write.text === null) {
          files.delete(foldPathKey(path));
        } else if (path !== undefined) {
          files.set(foldPathKey(path), path);
        }
      }

      return [...files.values()].sort();
    },
  };
}
