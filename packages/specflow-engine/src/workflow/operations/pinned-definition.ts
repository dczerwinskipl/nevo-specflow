import { assertPinned, assertPositionJustified, isPinnedTo } from '@nevo/workflow';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import type { WorkflowDefinition } from '../definitions/model';
import { WorkflowError } from '../errors';
import type { WorkflowRun } from '../state/model';

/**
 * The definition a run is executed and read with, the only lookup of it (ADR 0041): the one the run
 * carries, whatever the loaded definitions say. A run started before runs carried one is read with the
 * loaded definition of its workflow while that is still the pinned revision; `undefined` when it is
 * missing or changed.
 */
export function definitionOfRun(
  catalogue: Pick<ExecutionCatalogue, 'workflow'>,
  run: WorkflowRun,
): WorkflowDefinition | undefined {
  if (run.definition) {
    return run.definition;
  }

  const loaded = catalogue.workflow(run.workflow.id);

  return loaded && isPinnedTo(run.workflow, loaded) ? loaded : undefined;
}

/**
 * The run carrying its definition, so the next change of a run started before runs carried one stores
 * it. The run itself when it carries one already, or when none is available.
 */
export function carryingDefinition(
  catalogue: Pick<ExecutionCatalogue, 'workflow'>,
  run: WorkflowRun,
): WorkflowRun {
  const definition = run.definition ? undefined : definitionOfRun(catalogue, run);

  return definition ? { ...run, definition } : run;
}

/**
 * The definition of the run ({@link definitionOfRun}); refused with `WORKFLOW_DEFINITION_CHANGED`
 * when it is not available. The run's position is checked against its history with it
 * (`assertPositionJustified`), so no operation or inspection interprets an unjustified position.
 */
export function pinnedDefinition(
  catalogue: ExecutionCatalogue,
  run: WorkflowRun,
): WorkflowDefinition {
  const definition = definitionOfRun(catalogue, run);
  if (!definition) {
    const loaded = catalogue.workflow(run.workflow.id);
    if (loaded) {
      assertPinned(run.workflow, loaded);
    }

    throw new WorkflowError(
      'WORKFLOW_DEFINITION_CHANGED',
      `The workflow "${run.workflow.id}" the run started with cannot be found: it is not defined any more and the run carries no copy.`,
    );
  }

  assertPositionJustified(run, definition);

  return definition;
}

/**
 * {@link pinnedDefinition}, or `undefined` when it is not available. Throws only when the run's
 * position does not follow from its history (`WORKFLOW_STATE_CORRUPT`).
 */
export function pinnedDefinitionIfUnchanged(
  catalogue: ExecutionCatalogue,
  run: WorkflowRun,
): WorkflowDefinition | undefined {
  const definition = definitionOfRun(catalogue, run);
  if (definition) {
    assertPositionJustified(run, definition);
  }

  return definition;
}
