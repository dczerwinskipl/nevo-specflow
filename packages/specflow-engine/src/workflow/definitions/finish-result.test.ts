import { beforeAll, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from './catalogue';
import { finishResultOf, transitionVerdict, transitionWithoutResult } from './finish-result';
import type { WorkflowStep } from './model';
import { inspectActions } from '../operations/actions';
import { finishStep } from '../operations/finish';
import {
  memoryDependencies,
  owner,
  positionOf,
  SPEC,
  seedExecutionCatalogue,
  task,
  type Dependencies,
} from '../operations/operations.test-support';
import { startTaskExecution } from '../operations/start';
import { createTask } from '../operations/task-resource';
import { setTaskStatus } from '../operations/task-status';

/** A work step with these transitions; only what rule B reads is real. */
const step = (...transitions: [id: string, result: string | undefined, escalate: boolean][]) =>
  ({
    id: 'implement',
    kind: 'work',
    transitions: transitions.map(([id, result, escalate]) => ({
      id,
      ...(result !== undefined ? { result } : {}),
      annotations: { escalate },
    })),
  }) as unknown as WorkflowStep;

describe('what a result says about the judged work', () => {
  type Declared = [
    id: string,
    feedback: 'optional' | 'required',
    escalate: boolean,
    verdict?: 'passes' | 'returns',
  ];
  const verdicts = (...transitions: Declared[]) => {
    const declared = {
      id: 'check',
      kind: 'work',
      transitions: transitions.map(([id, feedback, escalate, verdict]) => ({
        id,
        feedback,
        annotations: { escalate, ...(verdict ? { verdict } : {}) },
      })),
    } as unknown as WorkflowStep;

    return transitions.map(([id]) => transitionVerdict(declared, { id }));
  };

  it.each<[string, Declared[], (string | undefined)[]]>([
    [
      'the result that needs feedback sends the work back, an escalation says nothing',
      [
        ['ok', 'optional', false],
        ['no', 'required', false],
        ['up', 'required', true],
      ],
      ['passes', 'returns', undefined],
    ],
    [
      'a single ordinary result judges nothing',
      [
        ['done', 'optional', false],
        ['up', 'required', true],
      ],
      [undefined, undefined],
    ],
    [
      'every result needs feedback',
      [
        ['a', 'required', false],
        ['b', 'required', false],
      ],
      [undefined, undefined],
    ],
    [
      'no result needs feedback',
      [
        ['a', 'optional', false],
        ['b', 'optional', false],
      ],
      [undefined, undefined],
    ],
    [
      'declared verdicts, when every result needs feedback',
      [
        ['ok', 'required', false, 'passes'],
        ['no', 'required', false, 'returns'],
      ],
      ['passes', 'returns'],
    ],
    [
      'declared verdicts, when no result needs feedback',
      [
        ['ok', 'optional', false, 'passes'],
        ['no', 'optional', false, 'returns'],
      ],
      ['passes', 'returns'],
    ],
    [
      'declared verdicts against what the feedback would say',
      [
        ['ok', 'required', false, 'passes'],
        ['no', 'optional', false, 'returns'],
      ],
      ['passes', 'returns'],
    ],
    [
      'a neutral result beside both declared ones',
      [
        ['ok', 'optional', false, 'passes'],
        ['no', 'required', false, 'returns'],
        ['later', 'required', false],
      ],
      ['passes', 'returns', undefined],
    ],
    [
      'only `returns` declared: the other result is not filled in',
      [
        ['ok', 'optional', false],
        ['no', 'required', false, 'returns'],
      ],
      [undefined, 'returns'],
    ],
    [
      'only `passes` declared: the other result is not filled in',
      [
        ['ok', 'optional', false, 'passes'],
        ['no', 'required', false],
      ],
      ['passes', undefined],
    ],
    [
      'a single declared result',
      [
        ['ok', 'optional', false, 'passes'],
        ['up', 'required', true],
      ],
      ['passes', undefined],
    ],
  ])('%s', (_name, declared, expected) => {
    expect(verdicts(...declared)).toEqual(expected);
  });
});

describe('rule B: the transition of a finish without a result', () => {
  it.each([
    ['one ordinary transition without a result', step(['done', undefined, false]), 'done'],
    ['one ordinary transition with a result', step(['done', 'done', false]), 'done'],
    [
      'one ordinary and one escalating transition',
      step(['done', 'done', false], ['spec', 'spec', true]),
      'done',
    ],
    [
      'one ordinary and several escalating transitions',
      step(['spec', 'spec', true], ['done', 'done', false], ['scope', 'scope', true]),
      'done',
    ],
    [
      'several ordinary transitions',
      step(['pass', 'pass', false], ['fail', 'fail', false], ['spec', 'spec', true]),
      undefined,
    ],
    ['only escalating transitions', step(['spec', 'spec', true]), undefined],
    [
      'two escalating transitions only',
      step(['spec', 'spec', true], ['scope', 'scope', true]),
      undefined,
    ],
  ])('%s', (_name, declared, expected) => {
    expect(transitionWithoutResult(declared)?.id).toBe(expected);
  });

  it('takes a named result as given, an escalating one included', () => {
    const declared = step(['done', 'done', false], ['spec', 'spec', true]);
    expect(finishResultOf(declared, 'spec')).toBe('spec');
    expect(finishResultOf(declared, 'other')).toBe('other');
    expect(finishResultOf(declared, undefined)).toBe('done');
    expect(finishResultOf(step(['spec', 'spec', true]), undefined)).toBeUndefined();
  });
});

describe('rule B on the seed Task workflow', () => {
  let catalogue: ExecutionCatalogue;
  beforeAll(async () => {
    catalogue = await seedExecutionCatalogue();
  });

  async function implementing(dependencies: Dependencies) {
    await createTask(dependencies, {
      specId: SPEC,
      taskId: 'api',
      title: 'API',
      type: 'implementation',
      actor: owner,
    });
    await setTaskStatus(dependencies, {
      specId: SPEC,
      taskId: 'api',
      status: 'ready',
      actor: owner,
    });
    await startTaskExecution(dependencies, { specId: SPEC, taskId: 'api', actor: owner });
  }

  it('finishes implement (one ordinary result beside an escalating one) without a result', async () => {
    const dependencies = memoryDependencies(catalogue);
    await implementing(dependencies);

    const transitions = (await inspectActions(dependencies, task('api'))).actions.finish
      ?.transitions;
    expect(transitions).toEqual([
      expect.objectContaining({ id: 'implemented', result: 'done', withoutResult: true }),
      expect.objectContaining({ id: 'blocked-by-specification', escalates: true }),
    ]);
    expect(transitions?.[1]).not.toHaveProperty('withoutResult');

    const finished = await finishStep(dependencies, {
      subject: task('api'),
      step: 'implement',
      attempt: 1,
      input: {},
      actor: owner,
    });
    expect(finished.transition).toBe('implemented');
    expect(await positionOf(dependencies, task('api'))).toEqual({ state: 'ready', step: 'review' });

    // The same finish again is its replay, and so is the same finish naming the result now.
    await expect(
      finishStep(dependencies, {
        subject: task('api'),
        step: 'implement',
        attempt: 1,
        input: {},
        actor: owner,
      }),
    ).resolves.toMatchObject({ transition: 'implemented', replayed: true });
  });

  it('takes the escalation only when its result is named', async () => {
    const dependencies = memoryDependencies(catalogue);
    await implementing(dependencies);

    const escalated = await finishStep(dependencies, {
      subject: task('api'),
      step: 'implement',
      attempt: 1,
      input: { result: 'needs-spec-change', feedback: 'The token lifetime is not decided.' },
      actor: owner,
    });
    expect(escalated.transition).toBe('blocked-by-specification');
  });

  it('refuses a finish without a result of review (two ordinary results and an escalating one)', async () => {
    const dependencies = memoryDependencies(catalogue);
    await implementing(dependencies);
    await finishStep(dependencies, {
      subject: task('api'),
      step: 'implement',
      attempt: 1,
      input: {},
      actor: owner,
    });
    await startTaskExecution(dependencies, { specId: SPEC, taskId: 'api', actor: owner });

    const transitions = (await inspectActions(dependencies, task('api'))).actions.finish
      ?.transitions;
    expect(transitions?.some((transition) => transition.withoutResult)).toBe(false);
    await expect(
      finishStep(dependencies, {
        subject: task('api'),
        step: 'review',
        attempt: 1,
        input: {},
        actor: owner,
      }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
  });
});
