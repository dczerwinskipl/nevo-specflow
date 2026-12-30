import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { WorkflowError as CoreWorkflowError } from '@nevo/workflow';

import { PROJECT_STATE_RELATIVE_PATH } from '../project/home/home';
import { parseTaskIndex, parseTaskManifest } from '../tasks/resource/codec';
import { TASK_INDEX_FILE, TASK_MANIFEST_FILE, TASKS_FOLDER } from '../tasks/resource/model';
import { validateTaskContext, type TaskResourceIssue } from '../tasks/resource/validate';
import {
  parseFindingDecision,
  parseRunEntry,
  parseSpecificationState,
  parseTaskRunState,
  type EntryOwner,
} from '../workflow/state/codec';
import { createFilesystemWorkflowStore } from '../workflow/state/filesystem-store';
import { findingOfDecisionFile, sequenceOfEntryFile } from '../workflow/state/run-history';
import {
  EXECUTION_DIRECTORY,
  EXECUTION_HISTORY_DIRECTORY,
  EXECUTION_RUNS_DIRECTORY,
  EXECUTION_SPECIFICATION_HISTORY,
  runRecordPath,
} from './execution-paths';
import { SpecificationError } from './model';
import {
  listSpecificationFolders,
  readSpecificationFolder,
  SPECIFICATION_ROOT,
  type WorkspaceSpecification,
} from './repository';

export interface SpecificationProblem {
  /** `warning`: the Engine reads the Specification and shows this. `error`: it refuses the file. */
  readonly severity: 'error' | 'warning';
  /** The file or folder, relative to the checkout, with `/`. */
  readonly source: string;
  readonly code: string;
  readonly message: string;
}

export interface SpecificationsReport {
  /** Folders of `specs/active` and `specs/archive`. */
  readonly specifications: number;
  /** In the order of the folders, the active ones first. */
  readonly problems: readonly SpecificationProblem[];
  readonly hasErrors: boolean;
}

/**
 * Checks every Specification of a checkout, active and archived, with the parsers the Engine reads
 * them with: what is an error here is refused there, and nothing else is. It reads files only: no Git,
 * no registry, no lock.
 */
export async function validateSpecificationFolders(
  checkout: string,
): Promise<SpecificationsReport> {
  const root = await realpath(checkout);
  const problems: SpecificationProblem[] = [];
  const refuse = (source: string, error: unknown) =>
    problems.push({ severity: 'error', source, ...refusalOf(error) });
  let folders: Awaited<ReturnType<typeof listSpecificationFolders>>;
  try {
    folders = await listSpecificationFolders(root);
  } catch (error) {
    refuse(SPECIFICATION_ROOT, error);

    return { specifications: 0, problems, hasErrors: true };
  }

  const ids = new Map<string, string>();
  const slugs = new Map<string, string>();
  for (const folder of folders) {
    const path = `${SPECIFICATION_ROOT}/${folder.location}/${folder.name}`;
    const manifestPath = `${path}/specification.yaml`;
    let specification: WorkspaceSpecification;
    try {
      specification = await readSpecificationFolder(root, folder);
    } catch (error) {
      refuse(manifestPath, error);
      continue;
    }

    for (const [name, value, seen] of [
      ['id', specification.specId, ids],
      ['folder name', specification.slug, slugs],
    ] as const) {
      const other = seen.get(value);
      if (other === undefined) {
        seen.set(value, path);
      } else {
        problems.push({
          severity: 'error',
          source: manifestPath,
          code: 'SPEC_CONFLICT',
          message: `Has the same ${name} as ${other}.`,
        });
      }
    }

    problems.push(...(await contentProblems(root, path, specification)));
  }

  return {
    specifications: folders.length,
    problems,
    hasErrors: problems.some(({ severity }) => severity === 'error'),
  };
}

/** The Tasks, the run records, the notes and the registered documents of one Specification. */
async function contentProblems(
  root: string,
  path: string,
  specification: WorkspaceSpecification,
): Promise<SpecificationProblem[]> {
  const { specId, documents } = specification;
  const directory = join(root, path);
  const problems: SpecificationProblem[] = [];
  const warn = (source: string, code: string, message: string) =>
    problems.push({ severity: 'warning', source: `${path}/${source}`, code, message });
  const missing = async (folder: string, registered: typeof documents) => {
    for (const document of registered) {
      if (!(await isFile(join(directory, folder, document.path)))) {
        warn(
          `${folder}${document.path}`,
          'document-missing',
          `The document "${document.id}" is registered and has no file.`,
        );
      }
    }
  };

  await missing('', documents);
  const store = createFilesystemWorkflowStore({
    // The Engine keeps an interrupted change in the main folder: only there is it read with the files.
    stateRoot: join(root, PROJECT_STATE_RELATIVE_PATH),
    specificationDirectory: () => Promise.resolve(directory),
  });
  try {
    const { manifests, issues } = await store.read(specId);
    for (const issue of issues) {
      const { source, message } = textOf(issue);
      warn(source, `task-${issue.kind}`, message);
    }

    const known = new Set(documents.map(({ id }) => id));
    for (const { value: task } of manifests) {
      await missing(`${TASKS_FOLDER}/${task.id}/`, task.documents);
      // Files and project documents are the repository's: they change long after a Task is done.
      const context = validateTaskContext(task, {
        specificationDocument: (id) => known.has(id),
        projectDocument: () => true,
        path: () => true,
        sections: () => undefined,
      });
      for (const { entry, reason } of context) {
        if ((reason === 'not-found' || reason === 'not-registered') && 'id' in entry) {
          warn(
            `${TASKS_FOLDER}/${task.id}/${TASK_MANIFEST_FILE}`,
            'context-missing',
            `The context names the document "${entry.id}", which is not registered.`,
          );
        }
      }
    }
  } catch (error) {
    const refusal = refusalOf(error);
    const damaged = await damagedFiles(directory, specId);
    problems.push(
      ...(damaged.length > 0
        ? damaged.map((file) => ({ ...file, source: `${path}/${file.source}` }))
        : // The message names the file: it is about how the files fit together.
          [{ severity: 'error' as const, source: path, ...refusal }]),
    );
  }

  try {
    for (const file of (await store.readNotes(specId)).unreadable) {
      problems.push({
        severity: 'error',
        source: `${path}/${file.path}`,
        code: 'WORKFLOW_STATE_CORRUPT',
        message: file.reason,
      });
    }
  } catch (error) {
    problems.push({ severity: 'error', source: path, ...refusalOf(error) });
  }

  return problems;
}

/** The files that do not parse on their own: a refusal of the whole read does not name them. */
async function damagedFiles(directory: string, specId: string): Promise<SpecificationProblem[]> {
  const damaged: SpecificationProblem[] = [];
  const parsed = async <T>(source: string, parse: (text: string) => T): Promise<T | undefined> => {
    const text = await readFile(join(directory, source), 'utf8').catch(() => undefined);
    try {
      return text === undefined ? undefined : parse(text);
    } catch (error) {
      damaged.push({ severity: 'error', source, ...refusalOf(error) });

      return undefined;
    }
  };

  const histories = `${EXECUTION_DIRECTORY}/${EXECUTION_HISTORY_DIRECTORY}`;
  const history = async (folder: string, owner: EntryOwner) => {
    for (const name of await namesIn(join(directory, folder))) {
      const finding = findingOfDecisionFile(name);
      const sequence = sequenceOfEntryFile(name);
      if (finding !== undefined) {
        await parsed(`${folder}/${name}`, (text) => parseFindingDecision(text, owner, finding));
      } else if (sequence !== undefined) {
        await parsed(`${folder}/${name}`, (text) => parseRunEntry(text, owner, sequence));
      }
    }
  };

  await parsed(runRecordPath({}), parseSpecificationState);
  await history(`${histories}/${EXECUTION_SPECIFICATION_HISTORY}`, { specId });
  const runs = `${EXECUTION_DIRECTORY}/${EXECUTION_RUNS_DIRECTORY}`;
  for (const name of await namesIn(join(directory, runs))) {
    if (name.endsWith('.yaml')) {
      await parsed(`${runs}/${name}`, parseTaskRunState);
    }
  }

  for (const taskId of await namesIn(join(directory, histories, EXECUTION_RUNS_DIRECTORY))) {
    await history(`${histories}/${EXECUTION_RUNS_DIRECTORY}/${taskId}`, { specId, taskId });
  }

  const index = await parsed(`${TASKS_FOLDER}/${TASK_INDEX_FILE}`, parseTaskIndex);
  for (const { id } of index?.tasks ?? []) {
    await parsed(`${TASKS_FOLDER}/${id}/${TASK_MANIFEST_FILE}`, (text) =>
      parseTaskManifest(text, id),
    );
  }

  return damaged;
}

const namesIn = (folder: string): Promise<string[]> =>
  readdir(folder).then(
    (names) => names.filter((name) => !name.startsWith('.')).sort(),
    () => [],
  );

const isFile = (path: string): Promise<boolean> =>
  lstat(path).then(
    (stat) => stat.isFile(),
    () => false,
  );

/** What the Engine says of data it refuses; any other error is not about the files. */
function refusalOf(error: unknown): Pick<SpecificationProblem, 'code' | 'message'> {
  if (error instanceof SpecificationError || error instanceof CoreWorkflowError) {
    return { code: String(error.code), message: error.message };
  }

  throw error;
}

function textOf(issue: TaskResourceIssue): Pick<SpecificationProblem, 'source' | 'message'> {
  const manifest = `${TASKS_FOLDER}/${issue.taskId}/${TASK_MANIFEST_FILE}`;
  switch (issue.kind) {
    case 'dangling':
      return {
        source: `${TASKS_FOLDER}/${TASK_INDEX_FILE}`,
        message: `The index lists the Task "${issue.taskId}", which has no ${issue.reason === 'missing-folder' ? 'folder' : TASK_MANIFEST_FILE}.`,
      };
    case 'unregistered':
      return {
        source: `${TASKS_FOLDER}/${issue.taskId}`,
        message: `The index does not list the Task "${issue.taskId}".`,
      };
    case 'broken':
      return {
        source: runRecordPath(issue),
        message: {
          'unregistered-run': 'The run belongs to a Task that does not exist.',
          'draft-with-run': 'The Task is a draft and has a run.',
          'cancelled-while-active': 'The Task is cancelled and has an active step.',
        }[issue.reason],
      };
    case 'dependency':
      return {
        source: manifest,
        message: `The Task depends on "${issue.dependency}", which ${issue.reason === 'unknown' ? 'the index does not list' : `has no ${TASK_MANIFEST_FILE}`}.`,
      };
    case 'cycle':
      return { source: manifest, message: 'The Task depends on itself through other Tasks.' };
  }
}
