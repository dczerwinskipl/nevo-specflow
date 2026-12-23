import { mkdir, mkdtemp, readdir, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { createFilesystemWorkflowStore } from '../state/filesystem-store';
import { withLongHistory } from '../state/long-history.test-support';
import type { WorkflowSubject } from '../state/model';
import { writeRunFiles } from '../state/run-files.test-support';
import {
  claude,
  memoryDependencies,
  owner,
  positionOf,
  runToBreakdown,
  seedExecutionCatalogue,
  SPEC,
  specification,
  startSpecification,
  task,
  work,
} from './operations.test-support';
import { finishStep } from './finish';
import type { WorkflowDependencies } from './loaded-execution';
import { returnToStep } from './return';
import { startTaskExecution } from './start';

const ATTEMPTS = 1010;
const FEEDBACK = 'x'.repeat(1000);
/** What a state file stays below, whatever the length of the history. */
const STATE_BYTES = 2048;

let root: string;
let directory: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'long-history-')));
  directory = join(root, 'checkout', 'specs', 'one');
  await mkdir(join(root, 'state'), { recursive: true });
  await mkdir(directory, { recursive: true });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Store the subject's run with a long history before its current position. */
async function lengthen(dependencies: WorkflowDependencies, subject: WorkflowSubject) {
  const snapshot = await dependencies.store.read(SPEC);
  const { value } =
    subject.kind === 'specification'
      ? snapshot.specification!
      : snapshot.runs.find((entry) => entry.value.taskId === subject.taskId)!;
  await writeRunFiles(directory, {
    ...value,
    run: withLongHistory(value.run, ATTEMPTS, FEEDBACK),
  });
}

it('starts, finishes, returns and accepts with over 1000 attempts in both runs, and keeps their state files small', async () => {
  const dependencies: WorkflowDependencies = {
    ...memoryDependencies(await seedExecutionCatalogue()),
    store: createFilesystemWorkflowStore({
      stateRoot: join(root, 'state'),
      specificationDirectory: () => Promise.resolve(directory),
    }),
  };

  // The Specification: a breakdown sent back over and over, then accepted.
  await runToBreakdown(dependencies);
  await finishStep(dependencies, {
    subject: specification,
    step: 'breakdown',
    attempt: 1,
    input: { tasks: [] },
    actor: claude,
  });
  await work(dependencies, specification, { result: 'fail', feedback: 'Once more.' }, owner);
  await lengthen(dependencies, specification);
  await work(dependencies, specification, {
    tasks: [{ id: 'api', title: 'API', type: 'implementation' }],
  });
  await work(dependencies, specification, { result: 'pass' }, owner);
  expect(await positionOf(dependencies, specification)).toMatchObject({ step: 'implementation' });

  // The Task: an implementation the review sends back over and over.
  const api = task('api');
  await work(dependencies, api, { result: 'done' });
  await work(dependencies, api, { result: 'fail', feedback: 'Once more.' });
  await lengthen(dependencies, api);
  const started = await startTaskExecution(dependencies, {
    specId: SPEC,
    taskId: 'api',
    actor: claude,
  });
  expect(started).toMatchObject({ context: { handoff: { feedback: FEEDBACK } } });
  await returnToStep(dependencies, {
    actor: owner,
    subject: api,
    step: 'implement',
    feedback: 'Start over.',
  });
  await work(dependencies, api, { result: 'done' });
  await work(dependencies, api, { result: 'pass' });

  // The final acceptance, over both long histories.
  expect(await positionOf(dependencies, specification)).toMatchObject({ step: 'acceptance' });
  await startSpecification(dependencies, owner);
  await finishStep(dependencies, {
    subject: specification,
    step: 'acceptance',
    attempt: 1,
    input: {},
    actor: owner,
  });
  expect(await positionOf(dependencies, specification)).toEqual({
    state: 'terminal',
    outcome: 'completed',
  });

  for (const [state, history] of [
    ['specification.yaml', 'specification'],
    [join('tasks', 'api.yaml'), join('tasks', 'api')],
  ] as const) {
    expect((await stat(join(directory, '.execution', state))).size).toBeLessThan(STATE_BYTES);
    const entries = await readdir(join(directory, '.execution', 'history', history));
    expect(entries.length).toBeGreaterThan(ATTEMPTS);
  }
}, 120_000);
