import { describe, expect, it } from 'vitest';
import type { WorkflowActionProjection, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import {
  SPEC,
  TASK,
  dominik,
  specificationWorkflowProjection,
  taskWorkflowProjection,
} from '../projections.stories-support';
import { nextTransitions, outlineSteps, pathSoFar, returnHeld, whereNow } from './inspectorModel';

const waiting = (): WorkflowActionProjection => ({
  ...specificationWorkflowProjection('waiting'),
  outline: {
    stepCount: 4,
    steps: [
      { step: 'solution', title: 'Solution', kind: 'work', position: 1 },
      { step: 'breakdown', title: 'Breakdown', kind: 'work', position: 2 },
      { step: 'wait-for-tasks', title: 'Waiting for tasks', kind: 'wait', position: 3 },
      { step: 'acceptance', title: 'Acceptance', kind: 'work', position: 4 },
    ],
    current: { step: 'wait-for-tasks', title: 'Waiting for tasks', position: 3 },
    next: { step: 'acceptance', title: 'Acceptance', position: 4 },
  },
});

const attempt = (sequence: number, step: string, stepTitle: string, number: number) =>
  ({
    kind: 'attempt',
    sequence,
    step,
    stepTitle,
    attempt: number,
    startedAt: '2026-11-13T10:00:00Z',
    actor: dominik,
  }) as const;

describe('the Workflow inspector model', () => {
  it('places the waiting Specification in its outline and goes on by itself', () => {
    const projection = waiting();
    const steps = outlineSteps(projection.outline);

    expect(whereNow(projection, steps)).toMatchObject({
      kind: 'step',
      title: 'Waiting for tasks',
      position: { index: 3, total: 4 },
      wait: true,
      upcoming: false,
    });
    expect(nextTransitions(projection)).toEqual([
      { kind: 'automatic', to: 'Acceptance', openTasks: 4 },
    ]);
    expect(returnHeld(projection, false)).toBeUndefined();
    expect(returnHeld(projection, true)).toBe('stale');
  });

  it("lists the active Task step's results and says an ended run ended", () => {
    const projection = taskWorkflowProjection('implement-gate');

    expect(whereNow(projection, [])).toMatchObject({ title: 'Implement', upcoming: false });
    expect(nextTransitions(projection)).toEqual([
      { kind: 'result', label: 'Ready for review', to: { kind: 'step', title: 'Review' } },
    ]);
    expect(whereNow(specificationWorkflowProjection('completed'), [])).toEqual({
      kind: 'terminal',
      outcome: 'completed',
    });
  });

  it('holds Return while a result is being committed', () => {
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

    expect(returnHeld(projection, false)).toBe('attempt-commit');
  });

  it('numbers repeated steps, names returns and marks where the run is now', () => {
    const history: WorkflowHistory = {
      subject: { kind: 'task', specId: SPEC, taskId: TASK },
      items: [
        attempt(4, 'implement', 'Implement', 2),
        { kind: 'return', sequence: 3, at: '2026-11-13T11:00:00Z', to: 'design' },
        attempt(2, 'implement', 'Implement', 1),
        attempt(1, 'design', 'Design', 1),
      ],
    };
    const projection = taskWorkflowProjection('implement-gate');
    const now = {
      ...projection,
      position: {
        ...(projection.position as Extract<typeof projection.position, { kind: 'active' }>),
        attempt: { number: 2, startedAt: '2026-11-13T12:00:00Z', actor: dominik },
      },
    } satisfies WorkflowActionProjection;

    expect(
      pathSoFar(history, now).map((entry) =>
        entry.kind === 'return'
          ? `returned to ${entry.to}`
          : `${entry.title}${entry.attempt ? ` #${String(entry.attempt)}` : ''}${entry.current ? ' (now)' : ''}`,
      ),
    ).toEqual(['Design', 'Implement', 'returned to Design', 'Implement #2 (now)']);
  });
});
