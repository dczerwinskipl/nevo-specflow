// Integration (real Git, real files): the definitions a one-time script adds to the open runs that
// started before runs carried one (ADR 0041).
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { bootstrapProjectHome, installDefinitionsForTesting } from '../../src/testing';
import { newWorkflowRun, type WorkflowRun } from '../../src/workflow/state/model';
import { serializeRunRecord } from '../../src/workflow/state/codec';
import { pinRunDefinitions } from '../../src/workflow/state/migration/pin-run-definitions';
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
let task: WorkflowDefinition;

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
  await installDefinitionsForTesting(engine);
  const { catalogue } = await openWorkflow(engine);
  task = catalogue.workflow('task-standard')!;
  const run = (taskId: string, overrides: Partial<WorkflowRun> = {}) => ({
    ...runRecord(taskId),
    run: { ...newWorkflowRun(task), ...overrides },
  });

  // Pinned to a definition the project does not have.
  await put(`${ONE}/.execution/specification.yaml`, earlier(record('requirements')));
  await put(`${ONE}/.execution/tasks/api.yaml`, earlier(run('api')));
  await put(
    `${ONE}/.execution/tasks/done.yaml`,
    earlier(run('done', { position: { state: 'terminal', outcome: 'abandoned' } })),
  );
  await put(`${CLOSED}/.execution/tasks/old.yaml`, earlier(run('old')));
  git(root, 'add', '-A');
  commitStaged(root, 'state');
});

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
  expect((await readTaskRun(join(root, ONE), 'api')).run.definition).toEqual(task);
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
