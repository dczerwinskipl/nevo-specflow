/**
 * Where a Specification's execution state lives, relative to its directory: `.execution/**` (the
 * Specification run and the Task run records) and `tasks/**` (the Task resources and the Task
 * documents). The Specification execution store writes these paths; their commits go through the
 * document commit policy (`specs/documents/write/execution-state.ts`), and a Specification Close
 * takes the ones still uncommitted into its archive commit. Pure; no filesystem access.
 */

/** The run records, next to the Specification (the leading dot keeps it out of the document tree). */
export const EXECUTION_DIRECTORY = '.execution';

/** The Specification run record in {@link EXECUTION_DIRECTORY}. */
export const EXECUTION_SPECIFICATION_FILE = 'specification.yaml';
/** The folder of the Task run records (`<taskId>.yaml`) in {@link EXECUTION_DIRECTORY}. */
export const EXECUTION_RUNS_DIRECTORY = 'tasks';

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

/**
 * The run record of a workflow subject, relative to the Specification directory: the Specification
 * run (`.execution/specification.yaml`) or a Task run (`.execution/tasks/<taskId>.yaml`).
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
