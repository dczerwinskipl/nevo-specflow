import { assertPositionJustified, isPinnedTo } from '@nevo/workflow';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { WorkflowDefinition } from '../definitions/model';
import type { WorkflowRun } from '../state/model';

/** The definition the run is pinned to, or `undefined` when it is missing or changed. */
export function unchangedDefinition(
  catalogue: ExecutionCatalogue,
  run: WorkflowRun,
): WorkflowDefinition | undefined {
  const definition = catalogue.workflow(run.workflow.id);

  return definition && isPinnedTo(run.workflow, definition) ? definition : undefined;
}

/**
 * The pinned definition, or `undefined` when it is missing or changed. Throws only when the run's
 * position does not follow from its history (`WORKFLOW_STATE_CORRUPT`).
 */
export function pinnedDefinitionIfUnchanged(
  catalogue: ExecutionCatalogue,
  run: WorkflowRun,
): WorkflowDefinition | undefined {
  const definition = unchangedDefinition(catalogue, run);
  if (definition) {
    assertPositionJustified(run, definition);
  }

  return definition;
}
