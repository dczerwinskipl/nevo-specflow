import type { SetAutomationRequest } from '@nevo/specflow-contracts/automation';
import { WorkflowError } from '@nevo/specflow-engine';

import type { AutomationLoopDependencies } from './dependencies';
import type { AutomationRecord } from './record';
import { progressOf } from './standing';
import type { StoredAutomation } from './store';
import type { AutomationView } from './view';

/** The owner's change of the state or the choice. */
export async function setAutomation(
  {
    store,
    views,
    update,
  }: Pick<AutomationLoopDependencies, 'store' | 'views'> & Pick<AutomationRecord, 'update'>,
  specId: string,
  { state, tasks, expectedRevision }: SetAutomationRequest,
  principal: string,
): Promise<StoredAutomation> {
  const known = await store.read(specId);
  const added = tasks.filter((taskId) => !known?.scope.tasks.includes(taskId));
  const sameChoice = added.length === 0 && known?.scope.tasks.length === tasks.length;
  // Pause and off with the same choice never wait for a reading of the workflow. Another choice has
  // its own progress. Without a record the reading also refuses a Specification that does not exist.
  const view = state === 'on' || !sameChoice ? await views(specId) : undefined;
  if (view) {
    refuseChoice(view, state, tasks, added);
  }

  const changed = await update(specId, (stored) => {
    if ((stored?.revision ?? 0) !== expectedRevision) {
      throw new WorkflowError(
        'WORKFLOW_STATE_CONFLICT',
        'Automation of this Specification changed meanwhile; read it again.',
      );
    }

    if (state === 'paused' && (stored?.state ?? 'off') === 'off') {
      throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'Automation is not on.');
    }

    const base = stored ?? {
      version: 1 as const,
      specId,
      started: [],
      needsYou: [],
      missing: [],
      progress: { completed: 0, total: 0 },
    };
    const { pausedBy, standing, ...rest } = base as Partial<StoredAutomation> & typeof base;

    return {
      ...rest,
      revision: expectedRevision + 1,
      principal: state === 'on' || !stored ? principal : stored.principal,
      state,
      ...(state === 'paused' ? { pausedBy: pausedBy ?? 'owner' } : {}),
      // What the last look found says nothing about this choice: `on` waits for its first look.
      ...(standing && (state === 'on' ? { lastNumber: standing.number } : { standing })),
      scope: { tasks: [...tasks], specificationSteps: [] },
      specificationReturn: view?.specificationReturn ?? stored?.specificationReturn ?? 0,
      queued: [],
      progress: view ? progressOf(view, tasks) : base.progress,
    };
  });

  return changed!;
}

function refuseChoice(
  view: AutomationView,
  state: SetAutomationRequest['state'],
  tasks: readonly string[],
  added: readonly string[],
): void {
  if (state === 'on' && (tasks.length === 0 || view.ended)) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      view.ended ? 'The Specification has no open work.' : 'Choose at least one Task.',
    );
  }

  const options = new Map(view.tasks().map((task) => [task.taskId, task]));
  const refused = added.find((taskId) => options.get(taskId)?.unavailable ?? !options.has(taskId));
  if (refused !== undefined) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The Task "${refused}" cannot be chosen: ${options.get(refused)?.unavailable ?? 'it is not a Task of this Specification'}.`,
    );
  }
}
