import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { useAppServices } from '../../../../app/useAppServices';
import { useGitOperationHolding } from '../../../git/read-model';
import { taskRowViewOf } from '../../list/taskListModel';
import { taskRowLines } from '../../list/taskRowLine';
import { taskKeys } from '../../queries';
import { resolveInProgressWorkState, shownWorkState, useTaskStepTitles } from '../../read-model';
import { agentWorksOn } from './automationModel';

/** Where a Task stands, in the words of its row on the Tasks page. */
export interface AutomationTaskFacts {
  /** The step its run stands on or starts next. */
  readonly step?: string | undefined;
  readonly state?: string | undefined;
  readonly agentWorks: boolean;
  /** Something about it has to be repaired before any of its steps can start. */
  readonly cannotStart: boolean;
}

/** The panel's lines, from the Tasks list the pages around it already read. */
export function useAutomationTaskFacts(
  specId: string,
  activeWorks: readonly ActiveWork[],
  enabled: boolean,
): (taskId: string) => AutomationTaskFacts | undefined {
  const { t } = useTranslation();
  const { taskApi } = useAppServices();
  const steps = useTaskStepTitles(specId, enabled);
  const heldByGit = useGitOperationHolding(specId, 'runWithAgent', { enabled }) !== undefined;
  const list = useQuery({
    queryKey: taskKeys.list(specId, {}),
    queryFn: ({ signal }) => taskApi.getTaskList(specId, {}, signal),
    enabled,
  }).data;
  const tasks = new Map(
    (list?.groups ?? []).flatMap((group) => group.tasks.map((task) => [task.id, task] as const)),
  );

  return (taskId) => {
    const task = tasks.get(taskId);
    if (!task) {
      return undefined;
    }

    const row = taskRowViewOf(task);
    const work = activeWorks.find((active) => active.taskId === taskId);
    const agentWorks = work !== undefined && agentWorksOn(work);
    const shown = work && { ...work, state: shownWorkState(work) };
    const titleOf = (id: string) => list?.taskTitles?.[id];
    const lines = taskRowLines(row, t, undefined, titleOf, false, shown);
    const started = resolveInProgressWorkState(
      {
        statusId: row.statusId,
        ...(row.runState !== undefined ? { runState: row.runState } : {}),
        ...(row.changesRequested ? { changesRequested: true } : {}),
        work: shown,
      },
      t,
    );
    // Also the next step of started work; that changes were requested says more.
    const canStart =
      !heldByGit &&
      (row.statusId === 'ready' ||
        (work === undefined && row.runState === 'ready' && row.changesRequested !== true));
    const next = 'nextExecution' in task ? task.nextExecution?.step.title : undefined;

    return {
      agentWorks,
      cannotStart: row.statusId === 'blocked',
      step: next ?? (row.stepId ? steps.title(row.typeId, row.stepId) : undefined),
      state: agentWorks
        ? t('automation.panel.agentWorks')
        : (lines.overlay?.text ??
          (canStart ? t('automation.panel.canStart') : (started?.text ?? lines.status.text))),
    };
  };
}
