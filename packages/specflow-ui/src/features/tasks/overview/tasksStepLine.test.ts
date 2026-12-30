import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import type { WorkflowActionProjection, WorkflowOutline } from '@nevo/specflow-contracts/workflow';
import { emptyTasks, tasksStepLine } from './tasksStepLine';

/** The outline's declared steps, which these cases do not read. */
const NO_STEPS: WorkflowOutline['steps'] = [];

const t = ((key: string, values?: Record<string, unknown>) =>
  [key, JSON.stringify(values)].join(' ')) as unknown as TFunction;
const step = (position: number) => ({ step: 's' + position, title: 'Step ' + position, position });
const at = (position: number) => ({
  stepCount: 7,
  steps: NO_STEPS,
  current: step(position),
  tasksStep: step(4),
});
const finishes = 'specification.tasksAppearAfter {"step":"Step 4","position":4,"total":7}';

describe('tasksStepLine', () => {
  it('names the finish of the producing step in every state the run is certain to reach it', () => {
    expect(
      tasksStepLine(t, { stepCount: 7, steps: NO_STEPS, next: step(1), tasksStep: step(4) }),
    ).toBe(finishes);
    expect(tasksStepLine(t, at(2))).toBe(finishes);
    expect(tasksStepLine(t, at(4))).toBe(finishes);
    // A later step whose only way on loops back to the producing step: the Engine claims it.
    expect(tasksStepLine(t, at(5))).toBe(finishes);
  });

  it('says nothing when the Engine claims no Tasks step, or while the projection is unknown', () => {
    expect(tasksStepLine(t, { stepCount: 7, steps: NO_STEPS, current: step(2) })).toBeUndefined();
    expect(tasksStepLine(t, undefined)).toBeUndefined();
  });
});

describe('emptyTasks', () => {
  const projection = (position: WorkflowActionProjection['position']) =>
    ({
      position,
      outline: { stepCount: 7, steps: NO_STEPS, current: step(2), tasksStep: step(4) },
    }) as WorkflowActionProjection;

  it('names the producing step while the workflow runs', () => {
    expect(emptyTasks(t, projection({ kind: 'active', step: 's2' } as never))).toEqual({
      title: 'specification.tasksEmptyTitle ',
      line: finishes,
      ended: false,
    });
  });

  it('says none were created once the workflow ended, without a step line', () => {
    expect(emptyTasks(t, projection({ kind: 'terminal', outcome: 'completed' }))).toEqual({
      title: 'specification.tasksNoneCreated ',
      ended: true,
    });
  });

  it('says none were created while the Specification is closed or being closed', () => {
    expect(emptyTasks(t, projection({ kind: 'active', step: 's2' } as never), true)).toEqual({
      title: 'specification.tasksNoneCreated ',
      ended: true,
    });
  });
});
