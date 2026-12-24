import { beforeAll, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { inspectExecution } from './inspect';
import {
  SPEC,
  agent,
  claude,
  memoryDependencies,
  owner,
  seedExecutionCatalogue,
  specificationWithTasks,
  startSpecification,
  task,
  work,
} from './operations.test-support';
import { returnToStep } from './return';
import { startSpecificationExecution, startTaskExecution } from './start';

let catalogue: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

describe('start Specification execution', () => {
  it('pins the archetype workflow and starts the interactive requirements step', async () => {
    const dependencies = memoryDependencies(catalogue);
    const started = await startSpecification(dependencies);

    expect(started.kind).toBe('started');
    if (started.kind === 'terminal') {
      return;
    }

    expect(started.context.step).toMatchObject({
      id: 'requirements',
      executors: ['agent', 'human'],
      interaction: 'interactive',
    });
    // The shipped archetypes are portable: inline instructions, no profile file of this repository.
    expect(started.context.archetype).toMatchObject({ id: 'spec-writer' });
    expect(started.context.archetype?.instructions).toContain('decision-complete Specification');
    expect(started.context.archetype?.profile).toBeUndefined();
    const inspection = await inspectExecution(dependencies, SPEC);
    expect(inspection.specification?.record).toMatchObject({
      archetype: 'feature',
      taskTypes: ['*'],
      run: {
        workflow: { id: 'specification-standard', version: 1 },
        attempts: [{ step: 'requirements', actor: claude }],
      },
    });
  });

  it('refuses a start decided before the owner returned the run to the same step', async () => {
    const dependencies = memoryDependencies(catalogue);
    await specificationWithTasks(dependencies);
    const subject = task('api');
    await work(dependencies, subject, { result: 'done' }, claude);
    await work(
      dependencies,
      subject,
      { result: 'fail', feedback: 'No test.' },
      agent('codex', 'session-b'),
    );
    const start = (expected: { readonly step: string; readonly after?: number }) =>
      startTaskExecution(dependencies, { specId: SPEC, taskId: 'api', actor: claude, expected });
    await returnToStep(dependencies, {
      actor: owner,
      subject,
      step: 'implement',
      feedback: 'Another way.',
    });

    await expect(start({ step: 'implement', after: 2 })).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
    });
    expect(await start({ step: 'implement', after: 3 })).toMatchObject({ kind: 'started' });
  });

  it('resumes the active attempt idempotently', async () => {
    const dependencies = memoryDependencies(catalogue);
    await startSpecification(dependencies);
    const again = await startSpecification(dependencies);

    expect(again).toMatchObject({ kind: 'resumed', context: { attempt: 1 } });
    expect(dependencies.store.applied).toHaveLength(1);
  });

  it('refuses an archetype without an execution binding', async () => {
    const dependencies = memoryDependencies(catalogue);

    await expect(
      startSpecificationExecution(dependencies, {
        specId: SPEC,
        archetype: 'unknown',
        actor: claude,
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOT_CONFIGURED' });
  });
});

describe('the executor of a started step', () => {
  it('lets the owner do a step an agent may also do, recording the owner as its actor', async () => {
    const dependencies = memoryDependencies(catalogue);

    await expect(startSpecification(dependencies, owner)).resolves.toMatchObject({
      kind: 'started',
      context: { step: { id: 'requirements', executors: ['agent', 'human'] } },
    });
    const inspection = await inspectExecution(dependencies, SPEC);
    expect(inspection.specification?.record.run.attempts).toMatchObject([{ actor: owner }]);
  });

  it('refuses an actor the stored records cannot hold', async () => {
    const dependencies = memoryDependencies(catalogue);
    const forged = { class: 'human', details: { actorId: 'x', trust: 'claimed' } };

    await expect(
      startSpecification(dependencies, forged as unknown as typeof owner),
    ).rejects.toMatchObject({ code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED' });
    expect(dependencies.store.applied).toEqual([]);
  });

  it('refuses a start without an executor', async () => {
    const dependencies = memoryDependencies(catalogue);

    await expect(
      startSpecificationExecution(dependencies, {
        specId: SPEC,
        archetype: 'feature',
      } as unknown as Parameters<typeof startSpecificationExecution>[1]),
    ).rejects.toMatchObject({ code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED' });
    expect(dependencies.store.applied).toEqual([]);
  });

  it.each([
    ['another Session of the same provider', agent('claude', 'session-b')],
    ['the same Session id of another provider', agent('codex', 'session-a')],
  ])('refuses %s resuming an active agent attempt', async (_name, other) => {
    const dependencies = memoryDependencies(catalogue);
    await startSpecification(dependencies);

    await expect(startSpecification(dependencies, other)).rejects.toMatchObject({
      code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED',
      message: 'Only the Session that works on "requirements" can resume or finish it.',
    });
    expect(dependencies.store.applied).toHaveLength(1);
  });

  it('refuses a person resuming an active agent step', async () => {
    const dependencies = memoryDependencies(catalogue);
    await startSpecification(dependencies);

    await expect(startSpecification(dependencies, owner)).rejects.toMatchObject({
      code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    });
  });
});
