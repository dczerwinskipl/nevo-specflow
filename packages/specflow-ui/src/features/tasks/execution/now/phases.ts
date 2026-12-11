import type { WorkflowOutline } from '@nevo/specflow-contracts/workflow';

/** Where a step of the phase bar stands against the run's current step (declared position). */
export type PhaseSegmentState = 'done' | 'current' | 'future';
export type PhaseId = 'preparation' | 'execution' | 'finish';

export interface PhaseBar {
  readonly preparation: readonly PhaseSegmentState[];
  readonly execution: PhaseSegmentState;
  readonly finish: readonly PhaseSegmentState[];
  /** The phase the current step belongs to (its label is highlighted). */
  readonly current: PhaseId;
}

/**
 * The Specification's phases (O4 = D), from the outline's step kinds only, never from names: with
 * exactly one `wait` step, the steps declared before it are Preparation, the wait step is Execution
 * and the steps after it are Finish. A segment's state is its declared position against the current
 * step's (SD6: definition position, not progress; on a branching workflow a skipped step can show as
 * done). `undefined` when there is no current step or not exactly one wait step: NOW then falls back
 * to the phase-less header.
 */
export function phaseBarOf(outline: WorkflowOutline | undefined): PhaseBar | undefined {
  const current = outline?.current;
  const waits = outline?.steps.filter((step) => step.kind === 'wait') ?? [];
  const wait = waits[0];
  if (!outline || !current || waits.length !== 1 || !wait) {
    return undefined;
  }

  const stateOf = (position: number): PhaseSegmentState =>
    position === current.position ? 'current' : position < current.position ? 'done' : 'future';
  const positions = outline.steps.map((step) => step.position);

  return {
    preparation: positions.filter((position) => position < wait.position).map(stateOf),
    execution: stateOf(wait.position),
    finish: positions.filter((position) => position > wait.position).map(stateOf),
    current:
      current.position < wait.position
        ? 'preparation'
        : current.position === wait.position
          ? 'execution'
          : 'finish',
  };
}
