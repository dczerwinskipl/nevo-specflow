import { TASKS_FOLDER, type TaskManifest } from '../../../tasks/resource/model';
import { EXECUTION_DIRECTORY } from '../../../specs/execution-paths';
import type { WorkflowSubject } from '../../state/model';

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
 * The documents an attempt of `subject` registers as documents: the Specification's and, for a
 * Task attempt, that Task's own. Pure.
 */
export function registeredDocumentsOf(
  specification: RecordsSpecification,
  subject: WorkflowSubject,
  manifests: readonly TaskManifest[],
): ReadonlySet<string> {
  const { directory } = specification;
  const task =
    subject.kind === 'task'
      ? manifests.find((manifest) => manifest.id === subject.taskId)
      : undefined;

  return new Set([
    ...specification.documents,
    ...(task
      ? task.documents.map((entry) => `${directory}/${TASKS_FOLDER}/${task.id}/${entry.path}`)
      : []),
  ]);
}

/**
 * Whether a checkout-relative path is SpecFlow's own record of the Specification in `directory`
 * (the manifest, `.execution/**`, `tasks/**`) and not one of the `registered` documents: never an
 * agent attempt's own work. The one rule an attempt's changes (`attemptChangesOf`) and its
 * uncommitted work in the checkout (`attemptWorkPaths`) are judged by. Pure.
 */
export function isSpecFlowRecord(
  path: string,
  directory: string,
  registered: ReadonlySet<string>,
): boolean {
  if (registered.has(path) || !path.startsWith(directory + '/')) {
    return false;
  }

  const relative = path.slice(directory.length + 1);

  return (
    relative === MANIFEST_FILE ||
    relative.startsWith(EXECUTION_DIRECTORY + '/') ||
    relative.startsWith(TASKS_FOLDER + '/')
  );
}
