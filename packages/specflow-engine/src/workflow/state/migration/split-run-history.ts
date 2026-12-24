import { cp, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { parse } from 'yaml';

import { executeGit } from '../../../git/process';
import { withProjectControlLock } from '../../../project/control-lock';
import {
  ProjectHomeError,
  resolveProjectHome,
  type ResolvedProjectHome,
} from '../../../project/home/home';
import {
  EXECUTION_DIRECTORY,
  EXECUTION_HISTORY_DIRECTORY,
  EXECUTION_RUNS_DIRECTORY,
  EXECUTION_SPECIFICATION_HISTORY,
  runRecordPath,
} from '../../../specs/execution-paths';
import { listUncleanPaths } from '../../../specs/lifecycle/preflight';
import { SPECIFICATION_ROOT } from '../../../specs/repository';
import { TASKS_FOLDER } from '../../../tasks/resource/model';
import {
  EXECUTION_STATE_VERSION,
  STATE_WITHOUT_DEFINITION_VERSION,
  parseRunEntry,
  parseSpecificationState,
  parseTaskRunState,
  serializeRunRecord,
} from '../codec';
import { RUN_RECORD_GUARD_BYTES } from '../../limits';
import { createFilesystemWorkflowStore } from '../filesystem-store';
import { JOURNAL_FOLDER_SEGMENTS } from '../journal';
import type { SpecificationExecutionRecord, TaskRunRecord } from '../model';
import {
  ensureFolder,
  listFolder,
  readRecordFile,
  recordOfStageFile,
  removeRecordFile,
  writeRecordFile,
  type RecordFolder,
} from '../record-files';
import { joinRun, runEntryFileName, sequenceOfEntryFile } from '../run-history';
import type { ExecutionSnapshot } from '../store';

/**
 * The one-time conversion of a checkout from one file per run (record version 3) to a state file and
 * one file per history entry (version 4, `../run-history.ts`), for `tools/migrations/split-run-history.mjs`.
 * It converts the active and the archived Specifications of the checkout it is given; every worktree
 * and branch is converted on its own. The same input always gives the same files, so branches that
 * convert the same Specification do not conflict. It never commits. The product does not use it, and
 * it can be removed once no project holds the previous format.
 *
 * Every Specification is read through the Engine's store before anything is written: one with nothing
 * to convert in place, one to convert as a converted copy in a temporary folder. One damaged
 * Specification refuses the write of the whole checkout. Files are published atomically and a state
 * file after its history, so a write or a restore that is cut off is finished by the next `write`.
 */

const PREVIOUS_VERSION = 3;

type RunRecord = SpecificationExecutionRecord | TaskRunRecord;

/** A run of the previous format, with the files it becomes. */
interface RunConversion {
  readonly record: RunRecord;
  /** The state file and its text as it was, relative to the Specification directory. */
  readonly path: string;
  readonly before: string;
  /** The folder the conversion creates. */
  readonly history: string;
  readonly after: readonly { readonly path: string; readonly text: string }[];
}

export type SpecificationFormat =
  /** At least one run has the previous format; `--write` converts it. */
  | 'old'
  | 'new'
  /** A file that cannot be read in either format, or whose conversion does not read back equal. */
  | 'damaged'
  /** Converted by this call. */
  | 'converted';

export interface SpecificationMigration {
  /** `specs/active/<slug>` or `specs/archive/<slug>`. */
  readonly directory: string;
  readonly format: SpecificationFormat;
  readonly runs: number;
  /** Ended attempts and returns over all runs, as the store reads them; 0 when it is damaged. */
  readonly entries: number;
  /** Runs with an attempt in progress, which stays in the state file. */
  readonly activeAttempts: number;
  readonly problem?: string;
}

export interface RunHistoryMigration {
  readonly root: string;
  readonly specifications: readonly SpecificationMigration[];
  /** Why a write is refused as a whole; nothing was changed when there is one. */
  readonly refusals: readonly string[];
}

export interface RunHistoryMigrationOptions {
  /** A folder of the checkout to convert. */
  readonly directory: string;
  readonly write: boolean;
  /** Why a Runtime may be using the project, or `undefined` when none does. */
  readonly runtimeBlocker?: (
    home: ResolvedProjectHome,
    root: string,
  ) => Promise<string | undefined>;
}

export async function migrateRunHistory(
  options: RunHistoryMigrationOptions,
): Promise<RunHistoryMigration> {
  const root = await checkoutRoot(options.directory);
  const home = await projectHome(root);
  const run = () => migrateCheckout(root, home, options);

  return home !== undefined && options.write ? withProjectControlLock(home, run) : run();
}

async function migrateCheckout(
  root: string,
  home: ResolvedProjectHome | undefined,
  options: RunHistoryMigrationOptions,
): Promise<RunHistoryMigration> {
  const plans = [];
  for (const directory of await specificationDirectories(root)) {
    plans.push(await planSpecification(root, directory, home));
  }

  const affected = plans.filter((plan) => plan.conversions.length > 0);
  const refusals = affected.length === 0 ? [] : await refusalsOf(root, home, affected, options);
  const damaged = plans.filter((plan) => plan.result.format === 'damaged');
  if (damaged.length > 0) {
    refusals.unshift(
      `Nothing is converted while a Specification is damaged: ${damaged.map(({ result }) => result.directory).join(', ')}. Repair it, then run the conversion again.`,
    );
  }

  if (options.write && refusals.length === 0) {
    for (const plan of plans) {
      await removeStageFilesOf(root, plan);
    }
  }

  const specifications: SpecificationMigration[] = [];
  for (const plan of plans) {
    specifications.push(
      options.write && refusals.length === 0 && plan.result.format === 'old'
        ? await convert(root, plan)
        : plan.result,
    );
  }

  return { root, specifications, refusals };
}

async function checkoutRoot(directory: string): Promise<string> {
  const result = await executeGit(directory, ['rev-parse', '--show-toplevel']);
  if (result.exitCode !== 0) {
    throw new Error(`"${directory}" is not in a Git checkout.`);
  }

  return realpath(result.stdout.trim());
}

/** The Project Home, or `undefined` in a clone SpecFlow never ran in (no local state to protect). */
async function projectHome(root: string): Promise<ResolvedProjectHome | undefined> {
  try {
    return await resolveProjectHome({ cwd: root });
  } catch (error) {
    if (error instanceof ProjectHomeError && error.code === 'PROJECT_HOME_NOT_FOUND') {
      return undefined;
    }

    throw error;
  }
}

/** The names in a folder; none when it does not exist. */
async function namesIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder)).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }

    throw error;
  }
}

/** The Specifications with execution state, active ones first, relative to the checkout. */
async function specificationDirectories(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const place of ['active', 'archive']) {
    for (const slug of await namesInDirectory(join(root, SPECIFICATION_ROOT, place))) {
      const directory = `${SPECIFICATION_ROOT}/${place}/${slug}`;
      if ((await namesIn(join(root, directory, EXECUTION_DIRECTORY))).length > 0) {
        found.push(directory);
      }
    }
  }

  return found;
}

async function namesInDirectory(folder: string): Promise<string[]> {
  const names = await namesIn(folder);
  if (names.length === 0) {
    return [];
  }

  return (await readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

const versionOf = (text: string): unknown =>
  (parse(text, { maxAliasCount: 0 }) as { version?: unknown } | null)?.version;

interface SpecificationPlan {
  readonly result: SpecificationMigration;
  readonly conversions: readonly RunConversion[];
  /** The state files, relative to the Specification directory, that have the new format already. */
  readonly converted: readonly { readonly path: string; readonly taskId?: string }[];
  /** The stage files a killed write of a run's file left, relative to the Specification directory. */
  readonly stageFiles: readonly string[];
}

/** The folder and the name of a file given relative to the Specification directory. */
function locate(base: string, path: string): { folder: RecordFolder; name: string } {
  const segments = path.split('/');
  const name = segments.pop() ?? path;

  return { folder: { root: base, segments }, name };
}

const readStateText = async (base: string, path: string): Promise<string> => {
  const { folder, name } = locate(base, path);

  return (await readRecordFile(folder, name, RUN_RECORD_GUARD_BYTES)) ?? '';
};

/** The history folder of a run, relative to the Specification directory. */
const historyOf = (taskId: string | undefined): string =>
  [
    EXECUTION_DIRECTORY,
    EXECUTION_HISTORY_DIRECTORY,
    ...(taskId === undefined
      ? [EXECUTION_SPECIFICATION_HISTORY]
      : [EXECUTION_RUNS_DIRECTORY, taskId]),
  ].join('/');

const isEntryFile = (name: string) => sequenceOfEntryFile(name) !== undefined;

async function planSpecification(
  root: string,
  directory: string,
  home: ResolvedProjectHome | undefined,
): Promise<SpecificationPlan> {
  const base = join(root, directory);
  const isRecord = (name: string) => name.endsWith('.yaml') && !name.startsWith('.');
  const taskIds = (await namesIn(join(base, EXECUTION_DIRECTORY, EXECUTION_RUNS_DIRECTORY)))
    .filter(isRecord)
    .map((name) => name.slice(0, -'.yaml'.length));
  const specification = (await namesIn(join(base, EXECUTION_DIRECTORY))).includes(
    'specification.yaml',
  );
  const conversions: RunConversion[] = [];
  const converted: { path: string; taskId?: string }[] = [];
  const stageFiles: string[] = [];
  const runs = [...(specification ? [undefined] : []), ...taskIds];
  let specId = NO_RUN_SPECIFICATION;
  let snapshot: ExecutionSnapshot;
  try {
    for (const taskId of runs) {
      const path = runRecordPath({ taskId });
      const text = await readStateText(base, path);
      const version = versionOf(text);
      stageFiles.push(...(await stageFilesOf(base, path, historyOf(taskId))));
      if (version === PREVIOUS_VERSION) {
        const conversion = conversionOf(taskId, path, text);
        await requireOwnHistory(base, conversion);
        conversions.push(conversion);
        specId = conversion.record.specId;
      } else if (
        version === EXECUTION_STATE_VERSION ||
        version === STATE_WITHOUT_DEFINITION_VERSION
      ) {
        ({ specId } = (taskId === undefined ? parseSpecificationState : parseTaskRunState)(
          text,
        ).value);
        converted.push({ path, ...(taskId !== undefined ? { taskId } : {}) });
      } else {
        throw new Error(`"${path}" has the unknown format version ${String(version)}.`);
      }
    }

    snapshot =
      conversions.length > 0
        ? await readConverted(base, specId, conversions)
        : await readInPlace(base, specId, home);
  } catch (error) {
    return {
      result: {
        directory,
        format: 'damaged',
        runs: runs.length,
        entries: 0,
        activeAttempts: 0,
        problem: messageOf(error),
      },
      conversions: [],
      converted: [],
      stageFiles: [],
    };
  }

  const stored = [
    ...(snapshot.specification ? [snapshot.specification.value.run] : []),
    ...snapshot.runs.map(({ value }) => value.run),
  ];
  const attempts = stored.flatMap((run) => run.attempts);
  const activeAttempts = attempts.filter((attempt) => attempt.outcome === undefined).length;
  const returns = stored.flatMap((run) => run.returns).length;

  return {
    result: {
      directory,
      format: conversions.length > 0 ? 'old' : 'new',
      runs: runs.length,
      entries: attempts.length - activeAttempts + returns,
      activeAttempts,
    },
    conversions,
    converted,
    stageFiles,
  };
}

/** Stands for the Specification in a read of one without a run, where only its folders are checked. */
const NO_RUN_SPECIFICATION = '00000000-0000-4000-8000-000000000000';

const storeOf = (base: string, stateRoot: string) =>
  createFilesystemWorkflowStore({
    stateRoot,
    specificationDirectory: () => Promise.resolve(base),
  });
/** A state root that does not exist: a read with it knows no pending change. */
const noStateRoot = (base: string) => join(base, EXECUTION_DIRECTORY, 'no-local-state');

/**
 * A Specification with nothing to convert, as the store reads it. A change the Engine left half
 * published reads only with its journal, which may belong to another worktree, so it comes second.
 */
async function readInPlace(
  base: string,
  specId: string,
  home: ResolvedProjectHome | undefined,
): Promise<ExecutionSnapshot> {
  try {
    return await storeOf(base, noStateRoot(base)).read(specId);
  } catch (error) {
    if (home === undefined) {
      throw error;
    }

    return storeOf(base, home.project.stateRoot)
      .read(specId)
      .catch(() => {
        throw error;
      });
  }
}

/** The Specification as the store will read it after the conversion, from a converted copy. */
async function readConverted(
  base: string,
  specId: string,
  conversions: readonly RunConversion[],
): Promise<ExecutionSnapshot> {
  const copy = await mkdtemp(join(await realpath(tmpdir()), 'nevo-run-history-'));
  try {
    for (const name of [EXECUTION_DIRECTORY, TASKS_FOLDER]) {
      if ((await namesIn(join(base, name))).length > 0) {
        await cp(join(base, name), join(copy, name), { recursive: true });
      }
    }

    for (const { history, after } of conversions) {
      await ensureFolder({ root: copy, segments: history.split('/') });
      for (const { path, text } of after) {
        await writeFile(join(copy, path), text);
      }
    }

    return await readSameRuns(copy, specId, conversions);
  } catch (error) {
    throw new Error(messageOf(error).replaceAll(copy, base), { cause: error });
  } finally {
    await rm(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** The stage files of a run's state file and entries. */
async function stageFilesOf(base: string, path: string, history: string): Promise<string[]> {
  const state = locate(base, path);
  const folder = state.folder.segments.join('/');
  const ofState = (await listFolder(state.folder)).filter(
    (name) => recordOfStageFile(name) === state.name,
  );

  return [
    ...ofState.map((name) => `${folder}/${name}`),
    ...(await listFolder({ root: base, segments: history.split('/') }))
      .filter((name) => isEntryFile(recordOfStageFile(name) ?? ''))
      .map((name) => `${history}/${name}`),
  ];
}

async function removeStageFilesOf(root: string, plan: SpecificationPlan): Promise<void> {
  for (const path of plan.stageFiles) {
    const { folder, name } = locate(join(root, plan.result.directory), path);
    await removeRecordFile(folder, name);
  }
}

/**
 * The history folder of a run to convert holds nothing, or files an interrupted conversion wrote: the
 * state file is replaced last, so the run is still complete and the same files are written again.
 */
async function requireOwnHistory(base: string, conversion: RunConversion): Promise<void> {
  const { path, history, after } = conversion;
  const planned = new Map(after.map((file) => [file.path, file.text]));
  for (const name of await namesIn(join(base, history))) {
    if (isEntryFile(recordOfStageFile(name) ?? '')) {
      continue;
    }

    const file = `${history}/${name}`;
    if (planned.get(file) !== (await readFile(join(base, file), 'utf8'))) {
      throw new Error(
        `"${path}" is still complete in the previous format, but "${file}" is not a file of its conversion. Remove the folder "${history}" and run the conversion again.`,
      );
    }
  }
}

/** The files of one run of the previous format, checked to read back as the same run. */
function conversionOf(taskId: string | undefined, path: string, before: string): RunConversion {
  const { version: _version, ...record } = parse(before, { maxAliasCount: 0 }) as RunRecord & {
    version: number;
  };
  if (!Array.isArray(record.run?.attempts) || !Array.isArray(record.run.returns)) {
    throw new Error(`"${path}" is not a run record.`);
  }

  if (
    (taskId === undefined) === 'taskId' in record ||
    ('taskId' in record && record.taskId !== taskId)
  ) {
    throw new Error(`"${path}" is the record of another run.`);
  }

  const history = historyOf(taskId);
  const { state, entries } = serializeRunRecord(record);
  const owner = { specId: record.specId, ...(taskId !== undefined ? { taskId } : {}) };
  const parsed = (taskId === undefined ? parseSpecificationState : parseTaskRunState)(state).value;
  const joined = {
    ...parsed,
    run: joinRun(
      parsed.run,
      entries.map(({ sequence, text }) => parseRunEntry(text, owner, sequence).value),
    ),
  };
  if (!isDeepStrictEqual(joined, record)) {
    throw new Error(`"${path}" does not read back as the same run in the new format.`);
  }

  return {
    record,
    path,
    before,
    history,
    after: [
      ...entries.map(({ sequence, text }) => ({
        path: `${history}/${runEntryFileName(sequence)}`,
        text,
      })),
      { path, text: state },
    ],
  };
}

async function refusalsOf(
  root: string,
  home: ResolvedProjectHome | undefined,
  plans: readonly SpecificationPlan[],
  options: RunHistoryMigrationOptions,
): Promise<string[]> {
  const refusals: string[] = [];
  const executions = plans.map((plan) => `${plan.result.directory}/${EXECUTION_DIRECTORY}/`);
  const written = new Set(
    (await Promise.all(plans.map((plan) => interruptedFilesOf(root, plan)))).flat(),
  );
  const unclean = (await listUncleanPaths(root)).filter(
    ({ path }) => executions.some((folder) => path.startsWith(folder)) && !written.has(path),
  );
  if (unclean.length > 0) {
    refusals.push(
      `Commit or restore the uncommitted workflow state first: ${unclean.map(({ path }) => path).join(', ')}.`,
    );
  }

  if (home !== undefined) {
    const journals = await namesIn(join(home.project.stateRoot, ...JOURNAL_FOLDER_SEGMENTS));
    const specIds = plans.flatMap((plan) => plan.conversions.map(({ record }) => record.specId));
    const pending = journals.filter((name) => specIds.some((specId) => name === `${specId}.json`));
    if (pending.length > 0) {
      refusals.push(
        `A workflow change was interrupted (${pending.join(', ')}). Finish it with the previous SpecFlow version: any change of that Specification does.`,
      );
    }

    const blocker = await options.runtimeBlocker?.(home, root);
    if (blocker !== undefined) {
      refusals.push(blocker);
    }
  }

  return refusals;
}

/**
 * The checkout paths an interrupted conversion of the Specification wrote and nothing changed since:
 * the entries of the runs still to convert (`requireOwnHistory` compared them), the files of a run that
 * is converted already while they are what its committed state file converts to, and stage files.
 */
async function interruptedFilesOf(root: string, plan: SpecificationPlan): Promise<string[]> {
  const { directory } = plan.result;
  const files = [
    ...plan.stageFiles,
    ...plan.conversions.flatMap(({ path, after }) =>
      after.map((file) => file.path).filter((file) => file !== path),
    ),
  ];
  for (const { path, taskId } of plan.converted) {
    const committed = await executeGit(root, ['show', `HEAD:${directory}/${path}`], {
      maxOutputBytes: RUN_RECORD_GUARD_BYTES,
    });
    if (committed.exitCode !== 0 || versionOf(committed.stdout) !== PREVIOUS_VERSION) {
      continue;
    }

    for (const file of conversionOf(taskId, path, committed.stdout).after) {
      const text = await readFile(join(root, directory, file.path), 'utf8').catch(() => undefined);
      if (text === file.text) {
        files.push(file.path);
      }
    }
  }

  return files.map((file) => `${directory}/${file}`);
}

/**
 * Writes the files of a Specification and reads them back; on any difference puts the old ones back.
 * Cut off at any point, each run is complete in one of the two formats: its state file is replaced
 * after its entries are written, and put back before they are removed.
 */
async function convert(root: string, plan: SpecificationPlan): Promise<SpecificationMigration> {
  const base = join(root, plan.result.directory);
  try {
    for (const { after } of plan.conversions) {
      for (const { path, text } of after) {
        const { folder, name } = locate(base, path);
        await writeRecordFile(folder, name, text);
      }
    }

    await readSameRuns(base, plan.conversions[0]!.record.specId, plan.conversions);

    return { ...plan.result, format: 'converted' };
  } catch (error) {
    for (const { path, before, history } of plan.conversions) {
      const { folder, name } = locate(base, path);
      await writeRecordFile(folder, name, before);
      await rm(join(base, history), { recursive: true, force: true });
    }

    await removeEmptyHistory(base);

    return { ...plan.result, format: 'damaged', problem: messageOf(error) };
  }
}

/** The Specification as the Engine's own store reads it; every converted run must be the run it was. */
async function readSameRuns(
  base: string,
  specId: string,
  conversions: readonly RunConversion[],
): Promise<ExecutionSnapshot> {
  // The migration refuses pending journals, so the read needs no local state.
  const snapshot = await storeOf(base, noStateRoot(base)).read(specId);
  for (const { record, path } of conversions) {
    const stored =
      'taskId' in record
        ? snapshot.runs.find((entry) => entry.value.taskId === record.taskId)?.value
        : snapshot.specification?.value;
    if (!isDeepStrictEqual(stored, record)) {
      throw new Error(`"${path}" does not read back as the same run.`);
    }
  }

  return snapshot;
}

async function removeEmptyHistory(base: string): Promise<void> {
  const history = join(base, EXECUTION_DIRECTORY, EXECUTION_HISTORY_DIRECTORY);
  for (const folder of [join(history, EXECUTION_RUNS_DIRECTORY), history]) {
    if ((await namesIn(folder)).length === 0) {
      await rm(folder, { recursive: true, force: true });
    }
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
