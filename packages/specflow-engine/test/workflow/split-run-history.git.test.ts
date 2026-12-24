import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';

import { bootstrapProjectHome } from '../../src/testing';
import type * as AtomicFiles from '../../src/project/fs/atomic-json';
import { migrateRunHistory } from '../../src/workflow/state/migration/split-run-history';
import type * as FilesystemStore from '../../src/workflow/state/filesystem-store';
import type { ExecutionSnapshot } from '../../src/workflow/state/store';
import type { AttemptRecord, WorkflowRun } from '../../src/workflow/state/model';
import {
  readSpecificationRun,
  readTaskRun,
  withoutDefinition,
} from '../../src/workflow/state/run-files.test-support';
import { record, runRecord, SPEC } from '../../src/workflow/state/store-contract.test-support';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

/** Changes what the store reads back from the checkout after a conversion. */
const readBack = vi.hoisted(() => ({
  edit: undefined as ((snapshot: ExecutionSnapshot) => ExecutionSnapshot) | undefined,
}));
/** The process is killed while it publishes the file `at` names: half a stage file, no rename. */
const kill = vi.hoisted(() => ({
  at: undefined as ((path: string, text: string) => boolean) | undefined,
  killed: undefined as (() => void) | undefined,
}));
vi.mock('../../src/project/fs/atomic-json', async (original) => {
  const module = await original<typeof AtomicFiles>();

  return {
    ...module,
    writeTextAtomically: async (...write: Parameters<typeof module.writeTextAtomically>) => {
      const [path, text] = write;
      if (kill.at?.(path, text) !== true) {
        return module.writeTextAtomically(...write);
      }

      kill.at = undefined;
      const stage = `.${basename(path)}.0b9d2f9e-4f1c-4a8e-9d55-5f2b6c1a7e10.tmp`;
      await writeFile(join(dirname(path), stage), text.slice(0, text.length / 2));
      kill.killed?.();

      // Nothing after the write runs, not even an error handler.
      return new Promise<void>(() => undefined);
    },
  };
});
vi.mock('../../src/workflow/state/filesystem-store', async (original) => {
  const module = await original<typeof FilesystemStore>();

  return {
    ...module,
    createFilesystemWorkflowStore: (
      ...options: Parameters<typeof module.createFilesystemWorkflowStore>
    ) => {
      const store = module.createFilesystemWorkflowStore(...options);

      return {
        ...store,
        read: async (specId: string) => {
          const snapshot = await store.read(specId);

          const [{ specificationDirectory }] = options;
          const inCheckout = (await specificationDirectory(specId)).startsWith(root);

          return (inCheckout ? readBack.edit?.(snapshot) : undefined) ?? snapshot;
        },
      };
    },
  };
});

const ACTIVE = 'specs/active/one';
const ARCHIVED = 'specs/archive/two';
const at = '2026-12-23T10:00:00.000Z';

const ended = (attempt: number, sequence: number): AttemptRecord => ({
  step: 'review',
  attempt,
  sequence,
  startedAt: at,
  endedAt: at,
  outcome: { kind: 'interrupted' },
});
/** Two ended attempts, a return between them and an attempt in progress. */
const run = (): WorkflowRun => ({
  ...record('review').run,
  position: { state: 'active', step: 'review', attempt: 3 },
  attempts: [ended(1, 1), ended(2, 3), { step: 'review', attempt: 3, sequence: 4, startedAt: at }],
  returns: [{ sequence: 2, at, from: { state: 'ready', step: 'build' }, to: 'review' }],
});
const specification = withoutDefinition({ ...record('review'), run: run() });
const task = withoutDefinition({ ...runRecord('api'), run: { ...run(), retired: 'kept' } });

let root: string;

const put = async (path: string, text: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
};

const previous = (value: object) => stringify({ version: 3, ...value }, { lineWidth: 0 });
const commit = () => {
  git(root, 'add', '-A');
  commitStaged(root, 'state');
};

const migrate = (write: boolean, runtimeBlocker?: () => Promise<string | undefined>) =>
  migrateRunHistory({ directory: root, write, ...(runtimeBlocker ? { runtimeBlocker } : {}) });
const status = () => git(root, 'status', '--porcelain', '--untracked-files=all');

beforeEach(async () => {
  root = await realpath(await createGitTestProject('split-run-history-', 'runtime: {}\n'));
  await put(`${ACTIVE}/.execution/specification.yaml`, previous(specification));
  await put(`${ACTIVE}/.execution/tasks/api.yaml`, previous(task));
  await put(`${ARCHIVED}/.execution/specification.yaml`, previous(specification));
  commit();
});

afterEach(async () => {
  readBack.edit = undefined;
  kill.at = undefined;
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

it('reports, converts and leaves a converted project alone', async () => {
  const counts = [
    { directory: ACTIVE, runs: 2, entries: 6, activeAttempts: 2 },
    { directory: ARCHIVED, runs: 1, entries: 3, activeAttempts: 1 },
  ];
  expect(await migrate(false)).toMatchObject({
    specifications: counts.map((entry) => ({ ...entry, format: 'old' })),
    refusals: [],
  });
  expect(status()).toBe('');

  expect(await migrate(true)).toMatchObject({
    specifications: counts.map((entry) => ({ ...entry, format: 'converted' })),
  });
  expect(await readSpecificationRun(join(root, ACTIVE))).toEqual(specification);
  expect(await readSpecificationRun(join(root, ARCHIVED))).toEqual(specification);
  expect(await readTaskRun(join(root, ACTIVE), 'api')).toEqual(task);
  const converted = status();
  // Three state files and nine entries; the open attempts stay in the state files.
  expect(converted.split('\n')).toHaveLength(12);

  // Not committed yet, and nothing left to convert: neither refused nor changed.
  expect(await migrate(true)).toMatchObject({
    specifications: counts.map((entry) => ({ ...entry, format: 'new' })),
    refusals: [],
  });
  expect(status()).toBe(converted);
}, 60_000);

it('changes nothing in the checkout while one Specification is damaged', async () => {
  const gap = previous({ ...specification, run: { ...run(), returns: [] } });
  await put(`${ACTIVE}/.execution/specification.yaml`, gap);
  // Passes as files, but the store refuses the read: the step has no attempt 2.
  const unjustified = previous({
    ...specification,
    run: { ...run(), attempts: [ended(1, 1), ended(3, 2)], returns: [] },
  });
  await put('specs/archive/three/.execution/specification.yaml', unjustified);
  commit();

  for (const write of [false, true]) {
    expect(await migrate(write)).toMatchObject({
      specifications: [
        { directory: ACTIVE, format: 'damaged', problem: expect.any(String) as string },
        { directory: 'specs/archive/three', format: 'damaged' },
        { directory: ARCHIVED, format: 'old' },
      ],
      refusals: [
        expect.stringMatching(
          /^Nothing is converted while.*specs\/active\/one, specs\/archive\/three\./u,
        ) as string,
      ],
    });
    expect(status()).toBe('');
  }

  const old = await readFile(join(root, ARCHIVED, '.execution/specification.yaml'), 'utf8');
  expect(old).toBe(previous(specification));
}, 60_000);

/** Runs a conversion up to the kill `at` names. */
const killedAt = async (at: (path: string, text: string) => boolean) => {
  const killed = new Promise<void>((resolve) => {
    kill.killed = resolve;
  });
  kill.at = at;
  void migrate(true);
  await killed;
};

/** The stage files in the checkout. */
const stages = () =>
  status()
    .split('\n')
    .filter((line) => line.endsWith('.tmp'))
    .map((line) => line.replace(/^\S+\s+/u, ''));

const entryFile = (sequence: number, run = 'specification') =>
  `${ACTIVE}/.execution/history/${run}/${String(sequence).padStart(6, '0')}.yaml`;

it('finishes a conversion that was interrupted between its files', async () => {
  await migrate(true);
  const complete = status();
  // Stopped after the Specification run and one entry of the Task run.
  await put(`${ACTIVE}/.execution/tasks/api.yaml`, previous(task));
  await rm(join(root, entryFile(2, 'tasks/api')));
  await rm(join(root, entryFile(3, 'tasks/api')));

  expect(await migrate(true)).toMatchObject({
    specifications: [{ format: 'converted', entries: 6 }, { format: 'new' }],
    refusals: [],
  });
  expect(status()).toBe(complete);
  expect(await readTaskRun(join(root, ACTIVE), 'api')).toEqual(task);
}, 60_000);

it.each<[string, (path: string, text: string) => boolean]>([
  ['an entry', (path) => path === join(root, entryFile(2))],
  ['the state file', (path) => path === join(root, ACTIVE, '.execution/specification.yaml')],
  ['a Task state file', (path) => path === join(root, ACTIVE, '.execution/tasks/api.yaml')],
])(
  'finishes a conversion that was killed while it published %s',
  async (_name, at) => {
    await killedAt(at);
    const [stage] = stages();
    expect(stage).toBeDefined();
    // The target is untouched: an entry is missing, a state file still has the previous format.
    const target = stage!.replace(/\.([^/]+)\.[0-9a-f-]{36}\.tmp$/u, '$1');
    const text = await readFile(join(root, target), 'utf8').catch(() => undefined);
    expect(text?.startsWith('version: 3\n')).toBe(target.includes('/history/') ? undefined : true);

    expect(await migrate(false)).toMatchObject({
      specifications: [{ format: 'old', runs: 2, entries: 6 }, { format: 'old' }],
      refusals: [],
    });
    expect(stages()).toEqual([stage]);
    expect(await migrate(true)).toMatchObject({
      specifications: [{ format: 'converted' }, { format: 'converted' }],
      refusals: [],
    });
    expect(stages()).toEqual([]);
    expect(status().split('\n')).toHaveLength(12);
    expect(await readSpecificationRun(join(root, ACTIVE))).toEqual(specification);
    expect(await readTaskRun(join(root, ACTIVE), 'api')).toEqual(task);
  },
  60_000,
);

it('goes on after a kill while it put a Specification back', async () => {
  readBack.edit = (snapshot) => ({ ...snapshot, runs: [] });
  // The Specification run is back in the previous format, the Task run is being put back.
  await killedAt((path, text) => path.endsWith('api.yaml') && text.startsWith('version: 3\n'));
  readBack.edit = undefined;
  expect(stages()).toHaveLength(1);

  expect(await migrate(true)).toMatchObject({
    specifications: [{ format: 'converted', entries: 6 }, { format: 'converted' }],
    refusals: [],
  });
  expect(stages()).toEqual([]);
  expect(status().split('\n')).toHaveLength(12);
  expect(await readTaskRun(join(root, ACTIVE), 'api')).toEqual(task);
}, 60_000);

it.each<[string, () => Promise<void>, string]>([
  ['missing', () => rm(join(root, entryFile(2))), '000002.yaml'],
  ['extra', () => put(entryFile(4), 'version: 1\n'), '000004.yaml'],
  ['damaged', () => put(entryFile(2), 'edited'), '000002.yaml'],
])(
  'reports a converted run as damaged when an entry is %s',
  async (_name, damage, file) => {
    await migrate(true);
    await damage();
    const problem = expect.stringContaining(file) as string;

    expect(await migrate(false)).toMatchObject({
      specifications: [{ directory: ACTIVE, format: 'damaged', problem }, { format: 'new' }],
    });
    // The same in a Specification whose other run is still to convert.
    await put(`${ACTIVE}/.execution/tasks/api.yaml`, previous(task));
    const before = status();
    expect((await migrate(true)).specifications[0]).toMatchObject({ format: 'damaged', problem });
    expect(status()).toBe(before);
  },
  60_000,
);

it('reports a history whose only run has no state file as damaged', async () => {
  await migrate(true);
  await rm(join(root, ARCHIVED, '.execution/specification.yaml'));

  expect((await migrate(false)).specifications[1]).toMatchObject({
    directory: ARCHIVED,
    format: 'damaged',
    problem: expect.stringContaining('belongs to no Specification run') as string,
  });
}, 60_000);

it('names a history file that no conversion wrote, and an edit after an interrupted one', async () => {
  await put(entryFile(1), 'edited');
  expect((await migrate(true)).specifications[0]).toMatchObject({
    format: 'damaged',
    problem: expect.stringMatching(
      /still complete in the previous format.*000001\.yaml.*Remove the folder/u,
    ) as string,
  });
  await rm(join(root, ACTIVE, '.execution/history'), { recursive: true });

  await migrate(true);
  await put(`${ACTIVE}/.execution/tasks/api.yaml`, previous(task));
  const entry = await readFile(join(root, entryFile(2)), 'utf8');
  await put(entryFile(2), `${entry}# edited\n`);
  const before = status();
  const { refusals } = await migrate(true);
  expect(refusals).toEqual([expect.stringContaining(entryFile(2))]);
  // Only the edited file is in the way.
  expect(refusals[0]).not.toContain(entryFile(1));
  expect(status()).toBe(before);
}, 60_000);

it('leaves a run unchanged that would read back in another order, or that the store reads differently', async () => {
  const { attempts, ...rest } = run();
  const swapped = previous({
    ...specification,
    run: { ...rest, attempts: [attempts[1], attempts[0], attempts[2]] },
  });
  await put(`${ACTIVE}/.execution/specification.yaml`, swapped);
  commit();

  expect((await migrate(true)).specifications[0]).toMatchObject({
    format: 'damaged',
    problem: expect.stringContaining('does not read back as the same run') as string,
  });
  expect(status()).toBe('');

  // The comparison after the write: the store answers with another run than the converted one.
  readBack.edit = (snapshot) => ({
    ...snapshot,
    specification: {
      ...snapshot.specification!,
      value: { ...snapshot.specification!.value, archetype: 'other' },
    },
  });
  await put(`${ACTIVE}/.execution/specification.yaml`, previous(specification));
  commit();
  expect((await migrate(true)).specifications).toMatchObject([
    { format: 'damaged', problem: expect.stringContaining('does not read back') as string },
    { format: 'damaged' },
  ]);
  expect(status()).toBe('');
}, 60_000);

it('refuses uncommitted workflow state, an interrupted change and a Runtime, changing nothing', async () => {
  const engine = await bootstrapProjectHome(root);
  const journal = join(engine.context.project.stateRoot, 'engine/operations/workflow');
  await mkdir(journal, { recursive: true });
  await writeFile(join(journal, `${SPEC}.json`), '{}');
  await put(`${ACTIVE}/.execution/tasks/new.yaml`, previous(withoutDefinition(runRecord('new'))));
  const before = status();

  const { refusals, specifications } = await migrate(true, () => Promise.resolve('Stop it.'));

  expect(refusals).toEqual([
    expect.stringContaining('tasks/new.yaml'),
    expect.stringContaining(`${SPEC}.json`),
    'Stop it.',
  ]);
  expect(specifications.map((entry) => entry.format)).toEqual(['old', 'old']);
  expect(status()).toBe(before);
}, 60_000);
