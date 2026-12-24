// Integration (real Git, real files): the definitions a one-time script adds to the open runs that
// started before runs carried one (ADR 0041).
import { mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { bootstrapProjectHome, installDefinitionsForTesting } from '../../src/testing';
import {
  newWorkflowRun,
  type AttemptRecord,
  type WorkflowRun,
} from '../../src/workflow/state/model';
import { serializeRunRecord } from '../../src/workflow/state/codec';
import {
  createFilesystemWorkflowStoreForTest,
  type RecordHooks,
} from '../../src/workflow/state/filesystem-store';
import {
  pinRunDefinitions,
  pinSummary,
} from '../../src/workflow/state/migration/pin-run-definitions';
import {
  readSpecificationRun,
  readTaskRun,
  withoutDefinition,
} from '../../src/workflow/state/run-files.test-support';
import { record, runRecord } from '../../src/workflow/state/store-contract.test-support';
import type { WorkflowDefinition } from '../../src/workflow/definitions/model';
import { openWorkflow } from '../../src/workflow';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

const ONE = 'specs/active/one';
const CLOSED = 'specs/archive/two';

let root: string;
let stateRoot: string;
let task: WorkflowDefinition;

/** The open attempt of the Task `api` with an answer to a finding its person saved in it. */
let answered: AttemptRecord;

const put = async (path: string, text: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
};

const earlier = (value: ReturnType<typeof record> | ReturnType<typeof runRecord>) =>
  serializeRunRecord(withoutDefinition(value)).state;
const status = () => git(root, 'status', '--porcelain', '--untracked-files=all');
const pin = (write: boolean, runtimeBlocker?: () => Promise<string | undefined>) =>
  pinRunDefinitions({ directory: root, write, ...(runtimeBlocker ? { runtimeBlocker } : {}) });

beforeEach(async () => {
  root = await realpath(await createGitTestProject('pin-run-definitions-', 'runtime: {}\n'));
  const engine = await bootstrapProjectHome(root);
  stateRoot = engine.context.project.stateRoot;
  await installDefinitionsForTesting(engine);
  const { catalogue } = await openWorkflow(engine);
  task = catalogue.workflow('task-standard')!;
  const actor = { class: 'human', details: { actorId: 'owner', trust: 'local' } } as const;
  const startedAt = '2026-12-24T10:00:00.000Z';
  answered = {
    step: task.entryStep,
    attempt: 1,
    sequence: 1,
    startedAt,
    actor,
    hostData: {
      kind: 'finding-progress',
      marks: [{ kind: 'addressed', finding: 'F1', at: startedAt, actor }],
    },
  };
  const run = (taskId: string, overrides: Partial<WorkflowRun> = {}) => ({
    ...runRecord(taskId),
    run: { ...newWorkflowRun(task), ...overrides },
  });

  // Pinned to a definition the project does not have.
  await put(`${ONE}/.execution/specification.yaml`, earlier(record('requirements')));
  await put(
    `${ONE}/.execution/tasks/api.yaml`,
    earlier(
      run('api', {
        position: { state: 'active', step: task.entryStep, attempt: 1 },
        attempts: [answered],
      }),
    ),
  );
  await put(
    `${ONE}/.execution/tasks/done.yaml`,
    earlier(run('done', { position: { state: 'terminal', outcome: 'abandoned' } })),
  );
  await put(`${CLOSED}/.execution/tasks/old.yaml`, earlier(run('old')));
  git(root, 'add', '-A');
  commitStaged(root, 'state');
}, 120_000);

/** Changes the run of the Specification `one` and stops before that change is recorded. */
async function interrupted(
  change: { readonly taskId: string; readonly next: ReturnType<typeof runRecord> },
  summary: string,
  cut: 'publish' | RecordHooks,
) {
  const stop = () => Promise.reject(new Error('cut off'));
  const store = createFilesystemWorkflowStoreForTest(
    { stateRoot, specificationDirectory: () => Promise.resolve(join(root, ONE)) },
    cut === 'publish' ? stop : () => Promise.resolve(),
    cut === 'publish' ? {} : cut,
  );
  const { runs } = await store.read(change.next.specId);
  const expected = runs.find(({ value }) => value.taskId === change.taskId)!.revision;
  await expect(
    store.apply(change.next.specId, { runs: [{ ...change, expected }], summary }),
  ).rejects.toThrow('cut off');
}

const journals = () => readdir(join(stateRoot, 'engine/operations/workflow'));

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

it('adds the definition to an open run only on an exact match, lists the rest, and is done once', async () => {
  const specification = { workflow: { id: 'specification-standard' }, state: 'no-match' };
  const api = { taskId: 'api', workflow: { id: 'task-standard' } };
  const before = await readFile(join(root, ONE, '.execution/specification.yaml'), 'utf8');

  expect(await pin(false)).toMatchObject({
    specifications: [{ directory: ONE, runs: [specification, { ...api, state: 'missing' }] }],
    refusals: [],
  });
  expect(status()).toBe('');

  expect(await pin(true)).toMatchObject({
    specifications: [{ directory: ONE, runs: [specification, { ...api, state: 'added' }] }],
    refusals: [],
  });
  const { run } = await readTaskRun(join(root, ONE), 'api');
  expect(run.definition).toEqual(task);
  expect(run.attempts).toEqual([answered]);
  expect((await readSpecificationRun(join(root, ONE))).run.definition).toBeUndefined();
  expect(await readFile(join(root, ONE, '.execution/specification.yaml'), 'utf8')).toBe(before);
  const added = status();
  expect(added.split('\n').map((line) => line.trim().split(' ').at(-1))).toEqual([
    `${ONE}/.execution/tasks/api.yaml`,
    `${ONE}/.execution/history/tasks/api/workflow.yaml`,
  ]);

  // Not committed yet, and nothing left to add: neither refused nor changed.
  expect(await pin(true, () => Promise.resolve('Stop it.'))).toMatchObject({
    specifications: [{ directory: ONE, runs: [specification, { ...api, state: 'carried' }] }],
    refusals: [],
  });
  expect(status()).toBe(added);
}, 120_000);

it('refuses uncommitted workflow state and a Runtime, changing nothing', async () => {
  const path = `${ONE}/.execution/tasks/api.yaml`;
  await put(path, (await readFile(join(root, path), 'utf8')).replace(/\n$/u, '\n# edited\n'));
  const before = status();

  const { refusals, specifications } = await pin(true, () => Promise.resolve('Stop it.'));

  expect(refusals).toEqual([expect.stringContaining(path), 'Stop it.']);
  expect(specifications[0]?.runs.at(-1)?.state).toBe('missing');
  expect(status()).toBe(before);
}, 120_000);

it('leaves the interrupted change of another writer alone, also when it has nothing to add', async () => {
  const stop = () => Promise.reject(new Error('cut off'));
  const api = { ...runRecord('api'), run: newWorkflowRun(task) };
  // Published, but not recorded: the Engine that finishes it must still record it.
  await interrupted({ taskId: 'api', next: api }, 'start step implement', { beforeRecord: stop });
  const before = status();
  const [journal, ...others] = await journals();
  expect(others).toEqual([]);

  const { refusals, specifications } = await pin(true);

  expect(refusals).toEqual([expect.stringContaining(journal!)]);
  expect(refusals[0]).toContain('Do not delete');
  expect(specifications).toMatchObject([{ directory: ONE, runs: [] }]);
  expect(await journals()).toEqual([journal]);
  expect(status()).toBe(before);
}, 120_000);

it('finishes its own interrupted write in this checkout', async () => {
  const [plan] = (await pin(false)).specifications;
  expect(plan?.runs.at(-1)?.state).toBe('missing');
  const api = { ...runRecord('api'), run: newWorkflowRun(task) };
  await interrupted({ taskId: 'api', next: api }, pinSummary(root), 'publish');

  // Another worktree of the project shares the journals: its interrupted write is not this one's.
  expect(pinSummary(join(root, 'other'))).not.toBe(pinSummary(root));
  expect(await pin(true, () => Promise.resolve('Stop it.'))).toMatchObject({
    refusals: ['Stop it.'],
  });
  expect(await journals()).toHaveLength(1);

  const { refusals, specifications } = await pin(true);

  expect(refusals).toEqual([]);
  expect(specifications[0]?.runs.at(-1)).toMatchObject({ taskId: 'api', state: 'added' });
  expect(await journals()).toEqual([]);
  expect((await readTaskRun(join(root, ONE), 'api')).run.definition).toEqual(task);
}, 120_000);
