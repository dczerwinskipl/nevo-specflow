import { describe, expect, it } from 'vitest';
import type { WorkflowActionProjection, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import {
  SPEC,
  TASK,
  dominik,
  specificationWorkflowProjection,
  taskWorkflowProjection,
} from '../projections.stories-support';
import { outlineSteps, returnHeld, type InspectorStep } from './inspectorModel';
import { stepperOf } from './stepperModel';

const waiting = (): WorkflowActionProjection => ({
  ...specificationWorkflowProjection('waiting'),
  outline: {
    stepCount: 4,
    steps: [
      { step: 'solution', title: 'Solution', kind: 'work', position: 1 },
      { step: 'breakdown', title: 'Breakdown', kind: 'work', position: 2 },
      { step: 'wait-for-tasks', title: 'Waiting for tasks', kind: 'wait', position: 3 },
      { step: 'close', title: 'Close', kind: 'work', position: 4 },
    ],
    current: { step: 'wait-for-tasks', title: 'Waiting for tasks', position: 3 },
    next: { step: 'close', title: 'Close', position: 4 },
  },
});

const at = (hour: number) => `2026-11-13T${String(hour).padStart(2, '0')}:00:00Z`;

const finished = (
  sequence: number,
  step: string,
  stepTitle: string,
  attempt: number,
  label: string,
  to: { step: string; title: string },
  verdict?: 'passes' | 'returns',
): WorkflowHistory['items'][number] => ({
  kind: 'attempt',
  sequence,
  step,
  stepTitle,
  attempt,
  startedAt: at(sequence),
  endedAt: at(sequence + 1),
  actor: dominik,
  outcome: {
    kind: 'transition',
    transition: label,
    artifacts: [],
  },
  transitionLabel: label,
  ...(verdict ? { transitionVerdict: verdict } : {}),
  transitionTarget: { kind: 'step', step: to.step, stepTitle: to.title },
});

const buildSteps: readonly InspectorStep[] = [
  {
    id: 'design',
    title: 'Design',
    transitions: [
      { label: 'Design approved', to: { kind: 'step', id: 'implement', title: 'Implementation' } },
    ],
  },
  { id: 'implement', title: 'Implementation', purpose: 'Build it.' },
  {
    id: 'review',
    title: 'Review',
    transitions: [
      { label: 'Approved', to: { kind: 'end' } },
      {
        label: 'Changes requested',
        verdict: 'returns',
        to: { kind: 'step', id: 'implement', title: 'Implementation' },
      },
    ],
  },
];

describe('the Workflow stepper', () => {
  it('reads the waiting Specification: done steps, the wait with its Tasks, the rest to come', () => {
    const projection = waiting();
    const history: WorkflowHistory = {
      subject: { kind: 'specification', specId: SPEC },
      items: [
        finished(1, 'solution', 'Solution', 1, 'Solution ready', {
          step: 'breakdown',
          title: 'Breakdown',
        }),
        finished(2, 'breakdown', 'Breakdown', 1, 'Breakdown ready', {
          step: 'wait-for-tasks',
          title: 'Waiting for tasks',
        }),
        {
          kind: 'attempt',
          sequence: 3,
          step: 'wait-for-tasks',
          stepTitle: 'Waiting',
          attempt: 1,
          startedAt: at(3),
        },
      ],
    };

    const stepper = stepperOf(projection, outlineSteps(projection.outline), history);

    expect(stepper.steps.map((step) => `${step.title}:${step.state}`)).toEqual([
      'Solution:done',
      'Breakdown:done',
      'Waiting for tasks:current',
      'Close:todo',
    ]);
    expect(stepper.current).toEqual({ status: 'waiting', wait: { open: 4 } });
    expect(stepper.steps[0]?.attempts[0]?.end).toMatchObject({
      kind: 'result',
      result: { label: 'Solution ready', direction: 'next' },
    });
    // The wait's open attempt is where the run is, not a finished one.
    expect(stepper.steps[2]?.attempts).toEqual([]);
    expect(returnHeld(projection, false)).toBeUndefined();
    expect(returnHeld(projection, true)).toBe('stale');
  });

  it('keeps the rework loop: the reason it came back, its earlier attempt and Review ran before', () => {
    const projection = taskWorkflowProjection('rework');
    const history: WorkflowHistory = {
      subject: { kind: 'task', specId: SPEC, taskId: TASK },
      items: [
        {
          kind: 'attempt',
          sequence: 4,
          step: 'implement',
          stepTitle: 'Implementation',
          attempt: 2,
          startedAt: at(5),
          actor: dominik,
        },
        finished(
          3,
          'review',
          'Review',
          1,
          'Changes requested',
          { step: 'implement', title: 'Implementation' },
          'returns',
        ),
        finished(2, 'implement', 'Implementation', 1, 'Ready for review', {
          step: 'review',
          title: 'Review',
        }),
        finished(1, 'design', 'Design', 1, 'Design approved', {
          step: 'implement',
          title: 'Implementation',
        }),
      ],
    };

    const stepper = stepperOf(projection, buildSteps, history);
    const [design, implement, review] = stepper.steps;

    expect(design?.state).toBe('done');
    expect(implement).toMatchObject({ state: 'current', purpose: 'Implementation of the change.' });
    expect(implement?.attempts.map((attempt) => attempt.attempt)).toEqual([1]);
    expect(stepper.current).toMatchObject({
      status: 'working',
      attempt: { number: 2 },
      arrived: {
        reason: 'Changes requested',
        attention: true,
        feedback: { step: 'review', attempt: 1 },
      },
    });
    expect(review?.state).toBe('todo');
    expect(review?.attempts[0]?.end).toMatchObject({
      kind: 'result',
      result: { label: 'Changes requested', direction: 'back', attention: true },
    });
    expect(review?.results?.map((result) => result.direction)).toEqual(['end', 'back']);
  });

  it('shows a step done when its attempts are older than the history read returns', () => {
    const projection = taskWorkflowProjection('rework');
    const history: WorkflowHistory = {
      subject: { kind: 'task', specId: SPEC, taskId: TASK },
      items: [],
      truncated: true,
      finishedEarlier: ['design', 'implement', 'review'],
    };

    const stepper = stepperOf(projection, buildSteps, history);

    expect(stepper.steps.map((step) => step.state)).toEqual(['done', 'current', 'todo']);
    expect(stepper.steps[0]?.attempts).toEqual([]);
  });

  it('says why an attempt ran again after a return, and holds Return while work is committed', () => {
    const projection: WorkflowActionProjection = {
      ...taskWorkflowProjection('implement-gate'),
      attemptCommit: {
        reason: 'attempt-commit-failed',
        subject: { specId: SPEC, taskId: TASK },
        step: 'design',
        stepTitle: 'Design',
        attempt: 1,
        attemptId: 'attempt-design-1',
      },
    };
    const history: WorkflowHistory = {
      subject: { kind: 'task', specId: SPEC, taskId: TASK },
      items: [
        finished(1, 'design', 'Design', 1, 'Design approved', {
          step: 'implement',
          title: 'Implementation',
        }),
        {
          kind: 'attempt',
          sequence: 2,
          step: 'implement',
          stepTitle: 'Implementation',
          attempt: 1,
          startedAt: at(2),
          endedAt: at(3),
          actor: dominik,
          outcome: { kind: 'returned', to: 'design' },
        },
        finished(3, 'design', 'Design', 2, 'Design approved', {
          step: 'implement',
          title: 'Implementation',
        }),
      ],
    };

    const design = stepperOf(projection, buildSteps, history).steps[0];

    expect(design?.attempts.map((attempt) => attempt.arrived)).toEqual([
      undefined,
      { kind: 'returned', from: 'Implementation' },
    ]);
    expect(returnHeld(projection, false)).toBe('attempt-commit');
  });

  it('lets the step the run is at stand alone when the definition could not be read', () => {
    const stepper = stepperOf(taskWorkflowProjection('implement-gate'), undefined, undefined);

    expect(stepper.steps.map((step) => step.state)).toEqual(['current']);
    expect(stepperOf(specificationWorkflowProjection('completed'), [], undefined).terminal).toBe(
      'completed',
    );
  });
});
