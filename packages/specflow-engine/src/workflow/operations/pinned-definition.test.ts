import { beforeAll, describe, expect, it } from 'vitest';

import { createDefaultDefinitionRegistry } from '../../definitions/shipped-registry';
import { loadDefinitions } from '../../specs/definitions/loader';
import { MemoryDefinitionSource } from '../../specs/definitions/test-support';
import { resolveExecutionCatalogue, type ExecutionCatalogue } from '../definitions/catalogue';
import type { WorkflowSubject } from '../state/model';
import { inspectActions } from './actions';
import { finishStep } from './finish';
import { inspectExecution } from './inspect';
import {
  claude,
  memoryDependencies,
  owner,
  positionOf,
  runToBreakdown,
  seedDefinitionFiles,
  seedExecutionCatalogue,
  SPEC,
  specification,
  specificationWithTasks,
  startSpecification,
  task,
  withoutRunDefinitions,
  work,
  type Dependencies,
} from './operations.test-support';
import { reevaluateWait } from './reevaluate-wait';
import { startTaskExecution } from './start';
import { createTask } from './task-resource';
import { setTaskStatus } from './task-status';

let catalogue: ExecutionCatalogue;
/** The loaded definitions after an update: both workflows have other steps and results. */
let updated: ExecutionCatalogue;
/** The loaded definitions after every workflow was deleted. */
const deleted = (): ExecutionCatalogue => ({ ...catalogue, workflow: () => undefined });

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
  const files = await seedDefinitionFiles();
  const edit = (path: string, edits: readonly (readonly [string, string])[]) => {
    files[path] = edits.reduce((text, [from, to]) => {
      expect(text).toContain(from);

      return text.replaceAll(from, to);
    }, files[path] ?? '');
  };

  edit('workflow/task-standard.yaml', [
    ['id: review\n', 'id: check\n'],
    ['step: review ', 'step: check '],
    ['result: pass\n', 'result: ok\n'],
  ]);
  edit('workflow/specification-standard.yaml', [
    ['step: breakdown-review ', 'step: breakdown-check '],
    ['id: breakdown-review\n', 'id: breakdown-check\n'],
  ]);
  const loaded = await loadDefinitions(
    new MemoryDefinitionSource(files),
    createDefaultDefinitionRegistry(),
  );
  expect([...(loaded.invalid.get('workflow') ?? [])]).toEqual([]);
  updated = resolveExecutionCatalogue(loaded);
});

/** The same stored state, read by a SpecFlow that loaded other definitions. */
const reloaded = (dependencies: Dependencies, next: ExecutionCatalogue): Dependencies => ({
  ...dependencies,
  catalogue: next,
});

const storedRun = async (dependencies: Dependencies, subject: WorkflowSubject) => {
  const snapshot = await dependencies.store.read(SPEC);

  return subject.kind === 'specification'
    ? snapshot.specification?.value.run
    : snapshot.runs.find((entry) => entry.value.taskId === subject.taskId)?.value.run;
};

async function readyTask(dependencies: Dependencies, taskId: string) {
  await createTask(dependencies, {
    specId: SPEC,
    taskId,
    title: taskId,
    type: 'implementation',
    actor: owner,
  });
  await setTaskStatus(dependencies, { specId: SPEC, taskId, status: 'ready', actor: owner });
}

describe.each([
  ['updated', () => updated],
  ['deleted', deleted],
] as const)('a started run whose workflow was %s', (_change, next) => {
  it('takes the Specification to its end on the steps it started with', async () => {
    const before = memoryDependencies(catalogue);
    await specificationWithTasks(before);
    await setTaskStatus(before, {
      specId: SPEC,
      taskId: 'screen',
      status: 'cancelled',
      actor: owner,
    });
    await startTaskExecution(before, { specId: SPEC, taskId: 'api', actor: claude });
    const after = reloaded(before, next());

    const inspection = await inspectExecution(after, SPEC);
    expect(inspection.specification).not.toHaveProperty('definitionChanged');
    expect(inspection.attention.map((item) => item.reason)).not.toContain('definition-changed');

    // The Task was in the middle of its first step; its review and the wait follow.
    await finishStep(after, {
      subject: task('api'),
      step: 'implement',
      attempt: 1,
      input: {},
      actor: claude,
    });
    expect(await positionOf(after, task('api'))).toEqual({ state: 'ready', step: 'review' });
    await work(after, task('api'), { result: 'pass' }, owner);
    expect(await positionOf(after, task('api'))).toMatchObject({ outcome: 'completed' });
    expect(await positionOf(after, specification)).toEqual({ state: 'ready', step: 'acceptance' });
    await work(after, specification, {}, owner);
    expect(await positionOf(after, specification)).toMatchObject({ outcome: 'completed' });
  });

  it('is offered the transitions it started with', async () => {
    const before = memoryDependencies(catalogue);
    await readyTask(before, 'api');
    await work(before, task('api'));
    await startTaskExecution(before, { specId: SPEC, taskId: 'api', actor: owner });

    const { actions } = await inspectActions(reloaded(before, next()), task('api'));

    expect(actions.finish?.transitions.map((transition) => transition.id)).toEqual([
      'approved',
      'changes-requested',
      'escalated',
    ]);
  });

  it('takes a Specification that broke down before through its own review step', async () => {
    const before = memoryDependencies(catalogue);
    await runToBreakdown(before);
    // The drafts are new Tasks: their type and its workflow are the current ones.
    const after = reloaded(before, {
      ...catalogue,
      workflow: (id) => (id === 'task-standard' ? catalogue : next()).workflow(id),
    });

    await finishStep(after, {
      subject: specification,
      step: 'breakdown',
      attempt: 1,
      input: { tasks: [{ id: 'api', title: 'API', type: 'implementation' }] },
      actor: claude,
    });

    expect(await positionOf(after, specification)).toEqual({
      state: 'ready',
      step: 'breakdown-review',
    });
  });

  it('ends a missed wait on request', async () => {
    const before = memoryDependencies(catalogue);
    await specificationWithTasks(before);
    const after = reloaded(before, next());
    // The Tasks end without the event reaching the wait.
    const snapshot = await before.store.read(SPEC);
    await before.store.apply(SPEC, {
      manifests: snapshot.manifests.map(({ value, revision }) => ({
        taskId: value.id,
        expected: revision,
        next: { ...value, status: 'cancelled' },
      })),
    });

    await expect(
      reevaluateWait(after, { specId: SPEC, step: 'implementation', attempt: 1, actor: owner }),
    ).resolves.toMatchObject({ status: 'settled' });
    expect(await storedRun(before, specification)).toMatchObject({
      position: { state: 'ready', step: 'acceptance' },
    });
  });
});

describe('a run that starts after an update', () => {
  it('uses the current workflow, also in a Specification that started before', async () => {
    const before = memoryDependencies(catalogue);
    await specificationWithTasks(before);
    await startTaskExecution(before, { specId: SPEC, taskId: 'api', actor: claude });
    const after = reloaded(before, updated);

    await readyTask(after, 'later');
    await work(after, task('later'));

    expect(await positionOf(after, task('later'))).toEqual({ state: 'ready', step: 'check' });
    expect((await storedRun(before, task('later')))?.definition).toEqual(
      updated.workflow('task-standard'),
    );
    expect((await storedRun(before, task('api')))?.definition).toEqual(
      catalogue.workflow('task-standard'),
    );
  });
});

describe('a run started before runs carried their definition', () => {
  /** The stored state of a Task at its review, as an earlier version wrote it. */
  async function earlier() {
    const dependencies = memoryDependencies(catalogue);
    await readyTask(dependencies, 'api');
    await work(dependencies, task('api'));

    return { ...dependencies, store: withoutRunDefinitions(dependencies.store) };
  }

  it('takes the loaded definition with its next change while that is still the pinned one', async () => {
    const dependencies = await earlier();
    const before = dependencies.store.applied.length;

    await inspectExecution(dependencies, SPEC);
    expect(dependencies.store.applied).toHaveLength(before);
    await startTaskExecution(dependencies, { specId: SPEC, taskId: 'api', actor: owner });

    expect(
      dependencies.store.applied.at(-1)?.runs?.map((write) => write.next?.run.definition),
    ).toEqual([catalogue.workflow('task-standard')]);
  });

  it('is not rewritten by a change of its Task alone', async () => {
    const dependencies = await earlier();
    await setTaskStatus(dependencies, {
      specId: SPEC,
      taskId: 'api',
      status: 'on-hold',
      reason: 'Later.',
      actor: owner,
    });

    expect(dependencies.store.applied.at(-1)).toHaveProperty('manifests');
    expect(dependencies.store.applied.at(-1)).not.toHaveProperty('runs');
  });

  it.each([
    ['changed', () => updated],
    ['deleted', deleted],
  ] as const)('stops once the loaded definition was %s', async (_change, next) => {
    const dependencies = { ...(await earlier()), catalogue: next() };

    const inspection = await inspectExecution(dependencies, SPEC);
    expect(inspection.tasks[0]?.definitionChanged).toBe(true);
    await expect(
      startTaskExecution(dependencies, { specId: SPEC, taskId: 'api', actor: owner }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_DEFINITION_CHANGED' });
  });
});

it('a first start is refused while the archetype’s workflow is missing', async () => {
  await expect(startSpecification(memoryDependencies(deleted()))).rejects.toMatchObject({
    code: 'WORKFLOW_NOT_CONFIGURED',
  });
});
