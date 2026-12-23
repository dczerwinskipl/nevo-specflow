import { mkdir, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { createFilesystemWorkflowStore } from '../state/filesystem-store';
import { withLongHistory } from '../state/long-history.test-support';
import type { WorkflowSubject } from '../state/model';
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
const MIB = 1024 * 1024;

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
  if (subject.kind === 'specification') {
    const { value, revision } = snapshot.specification!;
    await dependencies.store.apply(SPEC, {
      specification: {
        expected: revision,
        next: { ...value, run: withLongHistory(value.run, ATTEMPTS, FEEDBACK) },
      },
    });
  } else {
    const entry = snapshot.runs.find(({ value }) => value.taskId === subject.taskId)!;
    await dependencies.store.apply(SPEC, {
      runs: [
        {
          taskId: subject.taskId,
          expected: entry.revision,
          next: { ...entry.value, run: withLongHistory(entry.value.run, ATTEMPTS, FEEDBACK) },
        },
      ],
    });
  }
}

it('starts, finishes, returns and accepts with over 1000 attempts and 1 MiB in both runs', async () => {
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

  for (const path of ['specification.yaml', join('tasks', 'api.yaml')]) {
    expect((await stat(join(directory, '.execution', path))).size).toBeGreaterThan(MIB);
  }
}, 120_000);
