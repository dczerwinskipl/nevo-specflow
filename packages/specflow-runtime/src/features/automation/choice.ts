import type { SetAutomationRequest } from '@nevo/specflow-contracts/automation';
import {
  GitOperationInProgressError,
  WorkflowError,
  gitOperationRemedy,
} from '@nevo/specflow-engine';

import type { AutomationLoopDependencies } from './dependencies';
import type { AutomationRecord } from './record';
import { progressOf } from './standing';
import { DAMAGED, type StoredAutomation } from './store';
import { readOutsideGitOperation, type AutomationView } from './view';

/** The owner's change of the state or the choice. */
export async function setAutomation(
  {
    store,
    views,
    gitOperation,
    now,
    set,
  }: Pick<AutomationLoopDependencies, 'store' | 'views' | 'gitOperation' | 'now'> &
    Pick<AutomationRecord, 'set'>,
  specId: string,
  { state, tasks, expectedRevision }: SetAutomationRequest,
  principal: string,
): Promise<StoredAutomation> {
  const read = await store.read(specId);
  const known = read === DAMAGED ? undefined : read;
  const added = tasks.filter((taskId) => !known?.scope.tasks.includes(taskId));
  const sameChoice = added.length === 0 && known?.scope.tasks.length === tasks.length;
  // Pause and off with the same choice never wait for a reading of the workflow. Another choice has
  // its own progress. Without a record the reading also refuses a Specification that does not exist.
  const view =
    state === 'on' || !sameChoice
      ? await readForChoice({ views, gitOperation }, specId)
      : undefined;
  if (view) {
    refuseChoice(view, state, tasks, added);
  }

  return set(specId, (found): StoredAutomation => {
    const stored = found === DAMAGED ? undefined : found;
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
      // The numbers a damaged record used are lost. A page may still show one of them, so the count goes
      // on from one that no page can have.
      revision: found === DAMAGED ? (now?.() ?? new Date()).getTime() : expectedRevision + 1,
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
}

/** What the choice is judged by and what is stored of it: never the records of a Git operation. */
async function readForChoice(
  dependencies: Parameters<typeof readOutsideGitOperation>[0],
  specId: string,
): Promise<AutomationView> {
  const read = await readOutsideGitOperation(dependencies, specId);
  switch (read.kind) {
    case 'view':
      return read.view;
    case 'git-operation':
      throw new GitOperationInProgressError(
        `Automation was not changed: ${gitOperationRemedy(read.operation)}`,
        read.operation,
      );
    case 'failed':
      throw read.error;
  }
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
