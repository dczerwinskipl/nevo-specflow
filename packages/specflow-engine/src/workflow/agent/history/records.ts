import {
  TASK_INDEX_FILE,
  TASK_MANIFEST_FILE,
  TASKS_FOLDER,
  type TaskManifest,
} from '../../../tasks/resource/model';
import { EXECUTION_DIRECTORY } from '../../../specs/execution-paths';

/** The Specification manifest's file name in its folder. */
const MANIFEST_FILE = 'specification.yaml';

/** The Specification as an attempt's paths are judged against it (checkout-relative). */
export interface RecordsSpecification {
  /** Its folder (`specs/active/<slug>`). */
  readonly directory: string;
  /** Its registered documents. */
  readonly documents: readonly string[];
}

/**
 * The registered documents of a Specification in a checkout: its own and every Task's (the Tasks a
 * planning attempt just produced included). Pure.
 */
export function registeredDocumentsOf(
  specification: RecordsSpecification,
  manifests: readonly TaskManifest[],
): ReadonlySet<string> {
  const { directory } = specification;

  return new Set([
    ...specification.documents,
    ...manifests.flatMap((task) =>
      task.documents.map((entry) => `${directory}/${TASKS_FOLDER}/${task.id}/${entry.path}`),
    ),
  ]);
}

/**
 * Whether a checkout-relative path is SpecFlow's own record of the Specification in `directory`,
 * by file: its manifest (`specification.yaml`), its run records (`.execution/**`), the Task index
 * (`tasks/index.yaml`) and each Task's manifest (`tasks/<id>/task.yaml`). Never an agent attempt's
 * own work; everything else under `tasks/<id>/` (a Task's content and documents) is. The one rule
 * an attempt's changes (`attemptChangesOf`) and its uncommitted work in the checkout
 * (`attemptWorkPaths`) are judged by. Pure.
 */
export function isSpecFlowRecord(path: string, directory: string): boolean {
  if (!path.startsWith(directory + '/')) {
    return false;
  }

  const relative = path.slice(directory.length + 1);
  const segments = relative.split('/');

  return (
    relative === MANIFEST_FILE ||
    relative.startsWith(EXECUTION_DIRECTORY + '/') ||
    relative === `${TASKS_FOLDER}/${TASK_INDEX_FILE}` ||
    (segments.length === 3 && segments[0] === TASKS_FOLDER && segments[2] === TASK_MANIFEST_FILE)
  );
}
