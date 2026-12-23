import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';
import { stringify } from 'yaml';

import { bootstrapProjectHome } from '../../src/testing';
import { migrateRunHistory } from '../../src/workflow/state/migration/split-run-history';
import type { AttemptRecord, WorkflowRun } from '../../src/workflow/state/model';
import { readSpecificationRun, readTaskRun } from '../../src/workflow/state/run-files.test-support';
import { record, runRecord, SPEC } from '../../src/workflow/state/store-contract.test-support';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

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
const specification = { ...record('review'), run: run() };
const task = { ...runRecord('api'), run: { ...run(), retired: 'kept' } };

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
  root = await createGitTestProject('split-run-history-', 'runtime: {}\n');
  await put(`${ACTIVE}/.execution/specification.yaml`, previous(specification));
  await put(`${ACTIVE}/.execution/tasks/api.yaml`, previous(task));
  await put(`${ARCHIVED}/.execution/specification.yaml`, previous(specification));
  commit();
});

afterEach(async () => {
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

it('leaves a damaged Specification unchanged and converts the others', async () => {
  const gap = previous({ ...specification, run: { ...run(), returns: [] } });
  await put(`${ACTIVE}/.execution/specification.yaml`, gap);
  // Passes as files, but the store refuses the read: the step has no attempt 2.
  const unjustified = previous({
    ...specification,
    run: { ...run(), attempts: [ended(1, 1), ended(3, 2)], returns: [] },
  });
  await put('specs/archive/three/.execution/specification.yaml', unjustified);
  commit();

  expect((await migrate(true)).specifications).toMatchObject([
    { directory: ACTIVE, format: 'damaged', problem: expect.any(String) as string },
    { directory: 'specs/archive/three', format: 'damaged' },
    { directory: ARCHIVED, format: 'converted' },
  ]);
  expect(await readFile(join(root, ACTIVE, '.execution/specification.yaml'), 'utf8')).toBe(gap);
  expect(status().split('\n')).toSatisfy((lines: string[]) =>
    lines.every((line) => line.includes(ARCHIVED)),
  );
}, 60_000);

it('refuses uncommitted workflow state, an interrupted change and a Runtime, changing nothing', async () => {
  const engine = await bootstrapProjectHome(root);
  const journal = join(engine.context.project.stateRoot, 'engine/operations/workflow');
  await mkdir(journal, { recursive: true });
  await writeFile(join(journal, `${SPEC}.json`), '{}');
  await put(`${ACTIVE}/.execution/tasks/new.yaml`, previous(runRecord('new')));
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
