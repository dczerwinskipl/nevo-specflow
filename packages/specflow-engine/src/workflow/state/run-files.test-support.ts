import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { EXECUTION_RUN_WORKFLOW_FILE, runRecordPath } from '../../specs/execution-paths';
import {
  parseRunEntry,
  parseSpecificationState,
  parseTaskRunState,
  serializeRunRecord,
} from './codec';
import type { SpecificationExecutionRecord, TaskRunRecord, WorkflowRun } from './model';
import { joinRun, runEntryFileName, sequenceOfEntryFile, type RunState } from './run-history';
import { parseRunWorkflow } from './run-workflow';

/** The files of a run below a Specification directory, for tests that edit or check stored state. */

type RunRecord = SpecificationExecutionRecord | TaskRunRecord;

/** A record as it was stored before runs carried their definition. */
export function withoutDefinition<T extends RunRecord>(record: T): T {
  const { definition: _definition, ...run } = record.run;

  return { ...record, run };
}

/** The text of a state file that stands alone, in the format of a run without its definition. */
export const stateTextOf = (record: RunRecord): string =>
  serializeRunRecord(withoutDefinition(record)).state;

/** The path of the definition the Specification run, or the run of `taskId`, started with. */
export const workflowPath = (specificationDirectory: string, taskId?: string) =>
  join(historyOf(specificationDirectory, taskId), EXECUTION_RUN_WORKFLOW_FILE);

const historyOf = (specificationDirectory: string, taskId?: string): string =>
  join(
    specificationDirectory,
    '.execution',
    'history',
    ...(taskId === undefined ? ['specification'] : ['tasks', taskId]),
  );

/** The path of a history entry of the Specification run, or of the run of `taskId`. */
export const entryPath = (specificationDirectory: string, sequence: number, taskId?: string) =>
  join(historyOf(specificationDirectory, taskId), runEntryFileName(sequence));

/** Writes a record in place of the stored one, its whole history included. */
export async function writeRunFiles(
  specificationDirectory: string,
  record: RunRecord,
): Promise<void> {
  const taskId = 'taskId' in record ? record.taskId : undefined;
  const { state, entries, workflow } = serializeRunRecord(record);
  const statePath = join(specificationDirectory, runRecordPath({ taskId }));
  await mkdir(dirname(statePath), { recursive: true });
  await writeFile(statePath, state);
  await rm(historyOf(specificationDirectory, taskId), { recursive: true, force: true });
  await mkdir(historyOf(specificationDirectory, taskId), { recursive: true });
  await Promise.all(
    entries.map(({ sequence, text }) =>
      writeFile(entryPath(specificationDirectory, sequence, taskId), text),
    ),
  );
  if (workflow !== undefined) {
    await writeFile(workflowPath(specificationDirectory, taskId), workflow);
  }
}

async function readEntries(specificationDirectory: string, specId: string, taskId?: string) {
  const folder = historyOf(specificationDirectory, taskId);
  const names = (await readdir(folder).catch(() => [])).filter(
    (name) => sequenceOfEntryFile(name) !== undefined,
  );

  return Promise.all(
    names.sort().map(async (name, index) => {
      const text = await readFile(join(folder, name), 'utf8');

      return parseRunEntry(text, { specId, ...(taskId ? { taskId } : {}) }, index + 1).value;
    }),
  );
}

async function readRun(
  specificationDirectory: string,
  state: RunState,
  specId: string,
  taskId?: string,
): Promise<WorkflowRun> {
  const path = workflowPath(specificationDirectory, taskId);
  const workflow = await readFile(path, 'utf8').catch(() => undefined);

  return joinRun(
    state,
    await readEntries(specificationDirectory, specId, taskId),
    workflow === undefined ? undefined : parseRunWorkflow(workflow, state.workflow, path),
  );
}

/** The stored Specification run with its history. */
export async function readSpecificationRun(
  specificationDirectory: string,
): Promise<SpecificationExecutionRecord> {
  const path = join(specificationDirectory, runRecordPath({}));
  const { value } = parseSpecificationState(await readFile(path, 'utf8'));

  return {
    ...value,
    run: await readRun(specificationDirectory, value.run, value.specId),
  };
}

/** The stored run of a Task with its history. */
export async function readTaskRun(
  specificationDirectory: string,
  taskId: string,
): Promise<TaskRunRecord> {
  const path = join(specificationDirectory, runRecordPath({ taskId }));
  const { value } = parseTaskRunState(await readFile(path, 'utf8'));

  return {
    ...value,
    run: await readRun(specificationDirectory, value.run, value.specId, taskId),
  };
}
