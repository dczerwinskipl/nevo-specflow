import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { parse } from 'yaml';

import { createDefaultDefinitionRegistry } from '../../../definitions/shipped-registry';
import { withProjectControlLock } from '../../../project/control-lock';
import type { ResolvedProjectHome } from '../../../project/home/home';
import { loadDefinitions } from '../../../specs/definitions/loader';
import {
  createFilesystemDefinitionSource,
  DEFINITIONS_RELATIVE_PATH,
} from '../../../specs/definitions/source';
import {
  EXECUTION_DIRECTORY,
  EXECUTION_RUNS_DIRECTORY,
  runRecordPath,
} from '../../../specs/execution-paths';
import { listUncleanPaths } from '../../../specs/lifecycle/preflight';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../../definitions/catalogue';
import { carryingDefinition } from '../../operations/pinned-definition';
import { createFilesystemWorkflowStore } from '../filesystem-store';
import type { WorkflowRun } from '../model';
import type { ExecutionChange, ExecutionSnapshot } from '../store';
import {
  checkoutRoot,
  messageOf,
  namesIn,
  projectHome,
  specificationDirectories,
} from './checkout';

/**
 * Adds the workflow definition to the open runs that started before runs carried one (ADR 0041), for
 * `tools/migrations/pin-run-definitions.mjs`. A run does the same with its next change; the script is
 * for the runs that would not change before the definitions of the project do.
 *
 * A run takes the loaded definition of the Project Home only while that is exactly the one it is
 * pinned to (the same revision). Any other run is reported and left as it is: nothing is
 * reconstructed. It covers the active Specifications of the checkout it is given and never commits.
 * The files are written by the Engine's store, one change per Specification, so a write that is cut
 * off is finished by the next change of the Specification or the next `write`. It can be removed once
 * no project holds such a run.
 */

export type RunDefinitionState =
  /** The run has none, and the loaded definition is the one it is pinned to; `--write` adds it. */
  | 'missing'
  /** Added by this call. */
  | 'added'
  | 'carried'
  /** The run has none, and the loaded definition is missing or another one. */
  | 'no-match';

export interface RunDefinitionEntry {
  /** Absent: the run of the Specification itself. */
  readonly taskId?: string;
  readonly workflow: WorkflowRun['workflow'];
  readonly state: RunDefinitionState;
}

export interface SpecificationRunDefinitions {
  /** `specs/active/<slug>`. */
  readonly directory: string;
  /** The open runs: the Specification's first, then its Tasks'. */
  readonly runs: readonly RunDefinitionEntry[];
  /** Why the Specification could not be read or written; its files are as they were. */
  readonly problem?: string;
}

export interface RunDefinitionMigration {
  readonly root: string;
  readonly specifications: readonly SpecificationRunDefinitions[];
  /** Why a write is refused as a whole; nothing was changed when there is one. */
  readonly refusals: readonly string[];
}

export interface RunDefinitionMigrationOptions {
  /** A folder of the checkout. */
  readonly directory: string;
  readonly write: boolean;
  /** Why a Runtime may be using the project, or `undefined` when none does. */
  readonly runtimeBlocker?: (
    home: ResolvedProjectHome,
    root: string,
  ) => Promise<string | undefined>;
}

export async function pinRunDefinitions(
  options: RunDefinitionMigrationOptions,
): Promise<RunDefinitionMigration> {
  const root = await checkoutRoot(options.directory);
  const home = await projectHome(root);
  if (home === undefined) {
    throw new Error(
      `"${root}" belongs to no SpecFlow project on this computer, so there are no definitions to compare with. Run a SpecFlow command in the project first.`,
    );
  }

  const run = () => pinCheckout(root, home, options);

  return options.write ? withProjectControlLock(home, run) : run();
}

interface SpecificationPlan {
  readonly result: SpecificationRunDefinitions;
  /** Reads and writes the Specification; absent when it could not be read. */
  readonly store?: ReturnType<typeof createFilesystemWorkflowStore>;
  readonly specId?: string;
  readonly change?: ExecutionChange;
}

async function pinCheckout(
  root: string,
  home: ResolvedProjectHome,
  options: RunDefinitionMigrationOptions,
): Promise<RunDefinitionMigration> {
  const catalogue = resolveExecutionCatalogue(
    await loadDefinitions(
      createFilesystemDefinitionSource(
        join(home.project.homeRoot, ...DEFINITIONS_RELATIVE_PATH.split('/')),
      ),
      createDefaultDefinitionRegistry(),
    ),
  );
  const plans: SpecificationPlan[] = [];
  for (const directory of await specificationDirectories(root)) {
    if (directory.startsWith('specs/active/')) {
      plans.push(await planSpecification(root, directory, home, catalogue));
    }
  }

  const affected = plans.filter((plan) => plan.change !== undefined);
  const refusals = affected.length === 0 ? [] : await refusalsOf(root, home, affected, options);
  const specifications: SpecificationRunDefinitions[] = [];
  for (const plan of plans) {
    specifications.push(options.write && refusals.length === 0 ? await write(plan) : plan.result);
  }

  return { root, specifications, refusals };
}

async function planSpecification(
  root: string,
  directory: string,
  home: ResolvedProjectHome,
  catalogue: ExecutionCatalogue,
): Promise<SpecificationPlan> {
  const base = join(root, directory);
  try {
    const specId = await specificationIdOf(base);
    if (specId === undefined) {
      return { result: { directory, runs: [] } };
    }

    const store = createFilesystemWorkflowStore({
      stateRoot: home.project.stateRoot,
      specificationDirectory: () => Promise.resolve(base),
    });
    const snapshot = await store.read(specId);
    const change = changeOf(snapshot, catalogue);

    return {
      result: { directory, runs: openRunsOf(snapshot, catalogue) },
      store,
      specId,
      ...(change ? { change } : {}),
    };
  } catch (error) {
    return { result: { directory, runs: [], problem: messageOf(error) } };
  }
}

/** The Specification's id as its first run record names it; `undefined` without a run. */
async function specificationIdOf(base: string): Promise<string | undefined> {
  const isRecord = (name: string) => name.endsWith('.yaml') && !name.startsWith('.');
  const own = runRecordPath({});
  const tasks = (await namesIn(join(base, EXECUTION_DIRECTORY, EXECUTION_RUNS_DIRECTORY)))
    .filter(isRecord)
    .map((name) => runRecordPath({ taskId: name.slice(0, -'.yaml'.length) }));
  const names = await namesIn(join(base, EXECUTION_DIRECTORY));
  const [path] = [...(names.includes(own.slice(own.lastIndexOf('/') + 1)) ? [own] : []), ...tasks];
  if (path === undefined) {
    return undefined;
  }

  const record = parse(await readFile(join(base, path), 'utf8'), { maxAliasCount: 0 }) as {
    readonly specId?: unknown;
  } | null;
  if (typeof record?.specId !== 'string') {
    throw new Error(`"${path}" is not a run record.`);
  }

  return record.specId;
}

const isOpen = (run: WorkflowRun) => run.position.state !== 'terminal';

function openRunsOf(
  snapshot: ExecutionSnapshot,
  catalogue: ExecutionCatalogue,
): RunDefinitionEntry[] {
  const entry = (run: WorkflowRun, taskId?: string): RunDefinitionEntry => ({
    ...(taskId !== undefined ? { taskId } : {}),
    workflow: run.workflow,
    state: run.definition
      ? 'carried'
      : carryingDefinition(catalogue, run).definition
        ? 'missing'
        : 'no-match',
  });
  const own = snapshot.specification?.value.run;

  return [
    ...(own && isOpen(own) ? [entry(own)] : []),
    ...snapshot.runs
      .filter(({ value }) => isOpen(value.run))
      .map(({ value }) => entry(value.run, value.taskId)),
  ];
}

/** The change that adds the definition to every open run that can take it; `undefined` for none. */
function changeOf(
  snapshot: ExecutionSnapshot,
  catalogue: ExecutionCatalogue,
): ExecutionChange | undefined {
  const adopted = (run: WorkflowRun) => {
    const next = carryingDefinition(catalogue, run);

    return isOpen(run) && next !== run ? next : undefined;
  };

  const own = snapshot.specification;
  const run = own && adopted(own.value.run);
  const runs = snapshot.runs.flatMap(({ value, revision }) => {
    const next = adopted(value.run);

    return next
      ? [{ taskId: value.taskId, expected: revision, next: { ...value, run: next } }]
      : [];
  });

  return run === undefined && runs.length === 0
    ? undefined
    : {
        ...(own && run
          ? { specification: { expected: own.revision, next: { ...own.value, run } } }
          : {}),
        ...(runs.length > 0 ? { runs } : {}),
        summary: 'add the workflow definition of the open runs',
      };
}

async function refusalsOf(
  root: string,
  home: ResolvedProjectHome,
  plans: readonly SpecificationPlan[],
  options: RunDefinitionMigrationOptions,
): Promise<string[]> {
  const folders = plans.map((plan) => `${plan.result.directory}/${EXECUTION_DIRECTORY}/`);
  const unclean = (await listUncleanPaths(root)).filter(({ path }) =>
    folders.some((folder) => path.startsWith(folder)),
  );
  const blocker = await options.runtimeBlocker?.(home, root);

  return [
    ...(unclean.length > 0
      ? [
          `Commit or restore the uncommitted workflow state first: ${unclean.map(({ path }) => path).join(', ')}.`,
        ]
      : []),
    ...(blocker !== undefined ? [blocker] : []),
  ];
}

async function write({
  result,
  store,
  specId,
  change,
}: SpecificationPlan): Promise<SpecificationRunDefinitions> {
  if (store === undefined || specId === undefined) {
    return result;
  }

  try {
    // An empty change finishes one that was interrupted, this script's own included.
    await store.apply(specId, change ?? {});
  } catch (error) {
    return { ...result, problem: messageOf(error) };
  }

  return {
    ...result,
    runs: result.runs.map((entry) =>
      entry.state === 'missing' ? { ...entry, state: 'added' as const } : entry,
    ),
  };
}
