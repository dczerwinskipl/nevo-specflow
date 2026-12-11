import { describe, expect, it } from 'vitest';
import type { WorkflowOutline } from '@nevo/specflow-contracts/workflow';
import { phaseBarOf } from './phases';

const step = (position: number, kind: 'work' | 'wait' = 'work') => ({
  step: `s${position}`,
  title: `Step ${position}`,
  position,
  kind,
});

const outline = (steps: WorkflowOutline['steps'], current?: number): WorkflowOutline => ({
  stepCount: steps.length,
  steps,
  ...(current !== undefined
    ? { current: { step: `s${current}`, title: `Step ${current}`, position: current } }
    : {}),
});

describe('phaseBarOf', () => {
  const linear = [step(1), step(2), step(3), step(4, 'wait'), step(5)];

  it('splits the steps around the one wait step, by declared position', () => {
    expect(phaseBarOf(outline(linear, 4))).toEqual({
      preparation: ['done', 'done', 'done'],
      execution: 'current',
      finish: ['future'],
      current: 'execution',
    });
  });

  it('highlights Preparation at an ordinary step before the wait', () => {
    expect(phaseBarOf(outline(linear, 2))).toEqual({
      preparation: ['done', 'current', 'future'],
      execution: 'future',
      finish: ['future'],
      current: 'preparation',
    });
  });

  it('falls back without a wait step, with two, or without a current step', () => {
    expect(phaseBarOf(outline([step(1), step(2)], 1))).toBeUndefined();
    expect(phaseBarOf(outline([step(1, 'wait'), step(2, 'wait')], 1))).toBeUndefined();
    expect(phaseBarOf(outline(linear))).toBeUndefined();
    expect(phaseBarOf(undefined)).toBeUndefined();
  });
});
