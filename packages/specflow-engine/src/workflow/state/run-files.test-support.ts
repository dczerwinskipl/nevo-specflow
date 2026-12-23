import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { runRecordPath } from '../../specs/execution-paths';
import {
  parseRunEntry,
  parseSpecificationState,
  parseTaskRunState,
  serializeRunRecord,
} from './codec';
import type { SpecificationExecutionRecord, TaskRunRecord } from './model';
import { joinRun, runEntryFileName } from './run-history';

/** The files of a run below a Specification directory, for tests that edit or check stored state. */

type RunRecord = SpecificationExecutionRecord | TaskRunRecord;

/** The text of a record's state file. */
export const stateTextOf = (record: RunRecord): string => serializeRunRecord(record).state;

const historyOf = (specificationDirectory: string, taskId?: string) =>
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
  const { state, entries } = serializeRunRecord(record);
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
}

async function readEntries(specificationDirectory: string, specId: string, taskId?: string) {
  const folder = historyOf(specificationDirectory, taskId);
  const names = await readdir(folder).catch(() => []);

  return Promise.all(
    names.sort().map(async (name, index) => {
      const text = await readFile(join(folder, name), 'utf8');

      return parseRunEntry(text, { specId, ...(taskId ? { taskId } : {}) }, index + 1).value;
    }),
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
    run: joinRun(value.run, await readEntries(specificationDirectory, value.specId)),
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
    run: joinRun(value.run, await readEntries(specificationDirectory, value.specId, taskId)),
  };
}
