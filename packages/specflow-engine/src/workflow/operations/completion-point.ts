import { findStep } from '@nevo/workflow';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { WorkflowDefinition } from '../definitions/model';
import type { ExecutionTask, WorkflowRun } from '../state/model';
import type { ExecutionSnapshot } from '../state/store';
import { tasksOpenAtCompletion } from '../tasks/tasks';
import { completes, waitRecoveryBlockers } from './advance';
import { executionTasks } from './loaded-execution';
import { pinnedDefinitionIfUnchanged } from '../state/pinned-definition';

/**
 * Whether only its notes can hold the Specification's completion now: the step its run is at has a
 * transition to `completed`, and no Task is open (for a wait: none it still waits for).
 */
export function isAtCompletion(
  definition: WorkflowDefinition,
  run: WorkflowRun,
  tasks: readonly ExecutionTask[],
  broken: readonly string[],
): boolean {
  const { position } = run;
  if (position.state === 'terminal' || position.state === 'not-started') {
    return false;
  }

  const step = findStep(definition, position.step);
  const completing = step?.transitions.find((transition) => completes(transition.target));
  if (step === undefined || completing === undefined) {
    return false;
  }

  return step.kind === 'wait'
    ? waitRecoveryBlockers(tasks, broken).length === 0
    : tasksOpenAtCompletion({ kind: 'specification' }, completing.target, tasks, broken).length ===
        0;
}

/**
 * Whether every open note nobody accounted for holds the Specification's completion now, a postponed
 * one too ({@link isAtCompletion}, unless the workflow allows open notes). The one condition of the
 * `notes-open` item and of a postponed note's attention, so the item counts only notes the list shows.
 */
export function openNotesHoldCompletion(
  definition: WorkflowDefinition,
  run: WorkflowRun,
  tasks: readonly ExecutionTask[],
  broken: readonly string[],
): boolean {
  return (
    definition.annotations.openNotesAtCompletion !== 'allow' &&
    isAtCompletion(definition, run, tasks, broken)
  );
}

/** {@link openNotesHoldCompletion} for a snapshot's Specification; `false` when nothing is known. */
export function openNotesHoldCompletionOf(
  catalogue: ExecutionCatalogue,
  snapshot: ExecutionSnapshot | undefined,
): boolean {
  const run = snapshot?.specification?.value.run;
  if (snapshot === undefined || run === undefined || run.position.state === 'terminal') {
    return false;
  }

  const definition = pinnedDefinitionIfUnchanged(catalogue, run);
  if (definition === undefined) {
    return false;
  }

  const { tasks, broken } = executionTasks(catalogue, snapshot);

  return openNotesHoldCompletion(definition, run, tasks, broken);
}
