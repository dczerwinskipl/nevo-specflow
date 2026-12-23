/**
 * Size limits of the stored execution state, single source for the codec and the operations' input
 * checks. The operations reject agent input over a field limit before anything is planned.
 *
 * History has no total limit: a run holds any number of attempts and returns, a Specification any
 * number of notes and a note any number of changes. What is bounded is one entry (its feedback,
 * artifacts, ids), the resources that are not history (`RESOURCE_BYTES_MAX`), and the bytes loaded
 * from a file that is not one of ours (`RUN_RECORD_GUARD_BYTES`, `JOURNAL_GUARD_BYTES`).
 */

import { constants } from 'node:buffer';

import {
  TASK_DEPENDENCIES_MAX,
  TASK_ID_PATTERN as TASK_ID_PATTERN_SOURCE,
  TASK_STATUS_REASON_MAX_LENGTH,
  TASK_SUMMARY_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  TASKS_PER_SPECIFICATION_MAX,
} from '@nevo/specflow-contracts/documents';

/**
 * The Task resource bounds (`tasks/index.yaml`, `tasks/<id>/task.yaml`) are defined once with their
 * published schema in `@nevo/specflow-contracts/documents` (`task-resource-files.ts`) and re-exported
 * here, next to the run limits, under the names the operations use. Task ids are folder and file names
 * (`tasks/<id>/`, `.execution/tasks/<id>.yaml`); the pattern excludes Windows device names.
 */
export {
  TASK_CONTEXT_ENTRIES_MAX,
  TASK_CONTEXT_INSTRUCTIONS_MAX_LENGTH,
  TASK_CONTEXT_NOTE_MAX_LENGTH,
  TASK_DOCUMENTS_MAX,
} from '@nevo/specflow-contracts/documents';
export { TASK_DEPENDENCIES_MAX, TASK_ID_PATTERN_SOURCE, TASKS_PER_SPECIFICATION_MAX };
export const TASK_ID_PATTERN = new RegExp(TASK_ID_PATTERN_SOURCE, 'u');

/**
 * The agent note bounds (ADR 0031) are defined once with their published schema in
 * `@nevo/specflow-contracts/notes` and re-exported here: title, body and refs per note.
 */
export {
  AGENT_NOTE_BODY_MAX_LENGTH,
  AGENT_NOTE_REFS_MAX,
  AGENT_NOTE_TITLE_MAX_LENGTH,
} from '@nevo/specflow-contracts/documents';

export const isValidTaskId = (id: string): boolean => TASK_ID_PATTERN.test(id);

export const TASK_TITLE_MAX = TASK_TITLE_MAX_LENGTH;
export const TASK_SUMMARY_MAX = TASK_SUMMARY_MAX_LENGTH;
/** Tasks one finish may create. */
export const TASKS_PER_FINISH_MAX = 100;

/** An escalation's feedback becomes the Task's status reason, so both share one bound. */
export const FEEDBACK_MAX = TASK_STATUS_REASON_MAX_LENGTH;
/** The owner's reason for abandoning a Specification; also the status reason of each Task it cancels. */
export const ABANDON_REASON_MAX = 2000;
export const ARTIFACTS_MAX = 100;
export const ARTIFACT_MAX = 1000;
/**
 * Checkout entries a glob `path` context reference may visit to decide whether it matches: the
 * check runs under the project control lock.
 */
export const CONTEXT_PATH_ENTRIES_MAX = 20_000;

/**
 * Byte budget of a stored resource that is not history: the Task index, a Task manifest, a new Task
 * document, one note and one change of a note. A change that would store a larger one is refused
 * (`WORKFLOW_INPUT_INVALID`); a stored file over it fails a read as `WORKFLOW_STATE_CORRUPT`.
 */
export const RESOURCE_BYTES_MAX = 256 * 1024;
/**
 * Corruption guard of one file of a run: its state (`.execution/specification.yaml`,
 * `.execution/tasks/<id>.yaml`) or one history entry (`.execution/history/**`). A larger file is damaged
 * or foreign and is not loaded (`WORKFLOW_STATE_CORRUPT`). It is no budget: a state does not grow with
 * the history, and a real entry takes about 3 KB. A change that would pass it is refused before anything
 * is stored, since the file could not be read back. Every later reader of the committed file (commit
 * queue, manual commit, Close) accepts it.
 */
export const RUN_RECORD_GUARD_BYTES = 64 * 1024 * 1024;
/**
 * Corruption guard of the local change journal, which holds every record of one change JSON-escaped.
 * It is the longest text the JavaScript engine can hold (about 512 MiB), so it adds no limit of its
 * own to the size of the records.
 */
export const JOURNAL_GUARD_BYTES = constants.MAX_STRING_LENGTH;

/**
 * Budgets of the agent step context (`workflow/agent/context`). The context is references with
 * digests; only the entries' `instructions` and the catalogue's texts are inline. A context over a
 * budget is refused (`WORKFLOW_INPUT_INVALID`), never silently cut.
 */
export const AGENT_CONTEXT_DOCUMENTS_MAX = 500;
export const AGENT_CONTEXT_DOCUMENT_TYPES_MAX = 100;
/** The inline `instructions` entries of a Task's context, in total. */
export const AGENT_CONTEXT_INSTRUCTIONS_BYTES_MAX = 32 * 1024;
/** The instruction texts of the document types and archetype templates, in total. */
export const AGENT_CONTEXT_CATALOGUE_BYTES_MAX = 256 * 1024;
/** A referenced file is hashed only up to this size; a larger one refuses the context. */
export const AGENT_CONTEXT_REFERENCE_BYTES_MAX = 8 * 1024 * 1024;
/** The entries of one Task context. */
export const AGENT_CONTEXT_ENTRIES_MAX = 100;
/** Every process context file of one context hashed together. */
export const AGENT_CONTEXT_HASHED_BYTES_MAX = 32 * 1024 * 1024;
