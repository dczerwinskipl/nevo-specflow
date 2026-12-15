import type { TaskTypeOption } from '@nevo/specflow-contracts/workflow';
import { useSpecificationActions } from './specificationActions';

/** A Task step's title by its Task type and step id; `undefined` when the read does not name it. */
export type TaskStepTitle = (typeId: string | undefined, stepId: string) => string | undefined;

/** A Task step's declared position among its workflow's work steps: "2 / 3". */
export interface TaskStepPosition {
  readonly position: number;
  readonly total: number;
}

/**
 * The step titles of the Task types the Specification projection lists (`specification.taskTypes`,
 * the work steps of each type's workflow), for rows that name an idle Task's step from its
 * position (`facts.position.step`, an id). A type the projection no longer offers names none.
 */
export function taskStepTitlesOf(taskTypes: readonly TaskTypeOption[] | undefined): TaskStepTitle {
  return (typeId, stepId) =>
    taskTypes?.find((type) => type.id === typeId)?.workflow.steps.find((step) => step.id === stepId)
      ?.title;
}

/** A step's declared position among its Task type's work steps, when the projection lists it. */
export function taskStepPositionOf(
  taskTypes: readonly TaskTypeOption[] | undefined,
  typeId: string,
  stepId: string,
): TaskStepPosition | undefined {
  const steps = taskTypes?.find((type) => type.id === typeId)?.workflow.steps ?? [];
  const index = steps.findIndex((step) => step.id === stepId);

  return index < 0 ? undefined : { position: index + 1, total: steps.length };
}

/** The Specification projection's Task step titles (the read the Overview already holds). */
export function useTaskStepTitles(specId: string, enabled = true) {
  const taskTypes = useSpecificationActions(specId, enabled).data?.specification?.taskTypes;

  return { title: taskStepTitlesOf(taskTypes), taskTypes };
}
