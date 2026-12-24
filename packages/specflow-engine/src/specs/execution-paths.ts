/**
 * Where a Specification's execution state lives, relative to its directory: `.execution/**` (the
 * Specification run, the Task runs and their history) and `tasks/**` (the Task resources and the Task
 * documents). The Specification execution store writes these paths; their commits go through the
 * document commit policy (`specs/documents/write/execution-state.ts`), and a Specification Close
 * takes the ones still uncommitted into its archive commit. Pure; no filesystem access.
 */

/** The runs, next to the Specification (the leading dot keeps it out of the document tree). */
export const EXECUTION_DIRECTORY = '.execution';

/** The state of the Specification run in {@link EXECUTION_DIRECTORY}. */
export const EXECUTION_SPECIFICATION_FILE = 'specification.yaml';
/** The folder of the states of the Task runs (`<taskId>.yaml`) in {@link EXECUTION_DIRECTORY}. */
export const EXECUTION_RUNS_DIRECTORY = 'tasks';
/**
 * The folder of the run histories in {@link EXECUTION_DIRECTORY}, one file per ended attempt or
 * return: `specification/<sequence>.yaml` for the Specification run and `tasks/<taskId>/<sequence>.yaml`
 * for a Task run.
 */
export const EXECUTION_HISTORY_DIRECTORY = 'history';
/** The folder of the Specification run's entries in {@link EXECUTION_HISTORY_DIRECTORY}. */
export const EXECUTION_SPECIFICATION_HISTORY = 'specification';
/**
 * The compiled workflow definition a run started with, in the run's history folder: written with the
 * run's first start and never rewritten (ADR 0041).
 */
export const EXECUTION_RUN_WORKFLOW_FILE = 'workflow.yaml';

/**
 * The folder of the agent notes (`<noteId>.yaml`, ADR 0031) in {@link EXECUTION_DIRECTORY}: one
 * immutable file per note, created by an agent's Turn and never rewritten, and the create-only
 * events of their lifecycle beside them (`<noteId>.<eventId>.yaml`, ADR 0032). Every predicate
 * below covers both: each file is written by exactly one operation.
 */
export const EXECUTION_NOTES_DIRECTORY = 'notes';

/**
 * Whether a checkout-relative path is an agent note of some Specification: a `.yaml` file directly
 * in a `.execution/notes/` folder (no Specification document lives below `.execution/`).
 */
export function isAgentNotePath(path: string): boolean {
  const segments = path.split('/');

  return (
    segments.length >= 3 &&
    segments.at(-3) === EXECUTION_DIRECTORY &&
    segments.at(-2) === EXECUTION_NOTES_DIRECTORY &&
    (segments.at(-1) ?? '').endsWith('.yaml')
  );
}

/** Whether a checkout-relative path is an agent note of the Specification in `directory`. */
export function isAgentNotePathOf(directory: string, path: string): boolean {
  const prefix = `${directory}/${EXECUTION_DIRECTORY}/${EXECUTION_NOTES_DIRECTORY}/`;

  return (
    path.startsWith(prefix) && path.endsWith('.yaml') && !path.slice(prefix.length).includes('/')
  );
}

const RUN_ENTRY = /^\.execution\/history\/(?:specification|tasks\/([^/]+))\/[^/]+\.yaml$/u;

/**
 * The state file of the run a history entry belongs to ({@link runRecordPath}), checkout-relative as
 * `path`, or `undefined` for any path that is not a history entry of the Specification in `directory`.
 */
export function runRecordOfEntry(directory: string, path: string): string | undefined {
  const match = path.startsWith(directory + '/')
    ? RUN_ENTRY.exec(path.slice(directory.length + 1))
    : null;

  return match === null ? undefined : `${directory}/${runRecordPath({ taskId: match[1] })}`;
}

/**
 * The end of the file name of an owner's decision about a finding (`F3.decision.yaml`, ADR 0040) in a
 * run's history folder: written once by one operation that writes nothing else.
 */
export const FINDING_DECISION_SUFFIX = '.decision.yaml';

/** Whether a checkout-relative path is an owner's decision about a finding of some run. */
export function isFindingDecisionPath(path: string): boolean {
  return HISTORY_ENTRY.test(path) && path.endsWith(FINDING_DECISION_SUFFIX);
}

/**
 * Whether a checkout-relative path is a create-only record of its own: an agent note, a change of
 * one, or an owner's decision about a finding. No later write touches it, so nothing is mixed into it.
 */
export function isStandaloneRecordPath(path: string): boolean {
  return isAgentNotePath(path) || isFindingDecisionPath(path);
}

/**
 * Whether a checkout-relative path of the Specification in `directory` is an entry of its history: an
 * agent note or a change of one, or an ended attempt or return of a run. History has no total limit,
 * so the file limits of Close do not count these.
 */
export function isHistoryPathOf(directory: string, path: string): boolean {
  return isAgentNotePathOf(directory, path) || runRecordOfEntry(directory, path) !== undefined;
}

const HISTORY_ENTRY = /(?:^|\/)\.execution\/history\/(?:specification|tasks\/[^/]+)\/[^/]+\.yaml$/u;

/**
 * {@link isHistoryPathOf} of some Specification, for a reader that does not know its directory: the
 * bounds of the uncommitted changes, which do not count these paths either.
 */
export function isHistoryPath(path: string): boolean {
  return isAgentNotePath(path) || HISTORY_ENTRY.test(path);
}

/**
 * The state file of a workflow subject's run, relative to the Specification directory: the
 * Specification run (`.execution/specification.yaml`) or a Task run (`.execution/tasks/<taskId>.yaml`).
 * With its history entries it is one run record ({@link runRecordOfEntry}).
 */
export function runRecordPath(subject: { readonly taskId?: string | undefined }): string {
  return subject.taskId === undefined
    ? `${EXECUTION_DIRECTORY}/${EXECUTION_SPECIFICATION_FILE}`
    : `${EXECUTION_DIRECTORY}/${EXECUTION_RUNS_DIRECTORY}/${subject.taskId}.yaml`;
}

/** The top-level folders of the execution state below the Specification directory. */
export const EXECUTION_STATE_FOLDERS: readonly string[] = [EXECUTION_DIRECTORY, 'tasks'];

/**
 * Whether a POSIX path relative to the Specification directory is execution state: below one of
 * {@link EXECUTION_STATE_FOLDERS}, with no empty, `.` or `..` segment and no backslash.
 */
export function isExecutionStatePath(relative: string): boolean {
  if (relative.includes(String.fromCharCode(0x5c))) {
    return false;
  }

  const segments = relative.split('/');

  return (
    segments.length >= 2 &&
    EXECUTION_STATE_FOLDERS.includes(segments[0]!) &&
    segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..')
  );
}

/** Whether a checkout-relative path is execution state of the Specification in `directory`. */
export function isExecutionStatePathOf(directory: string, path: string): boolean {
  return path.startsWith(directory + '/') && isExecutionStatePath(path.slice(directory.length + 1));
}
