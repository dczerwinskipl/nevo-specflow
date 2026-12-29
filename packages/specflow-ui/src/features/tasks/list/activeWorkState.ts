import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { shownWorkState, type ShownWork } from '../read-model';

/**
 * What each Task's open attempt shows, by Task id, from the workspace's `activeWorks` (the read the
 * Overview's NOW shows), for the Task rows that say where started work is.
 */
export function activeWorkOf(
  activeWorks:
    readonly Pick<ActiveWork, 'taskId' | 'state' | 'stop' | 'sessionId' | 'answer'>[] | undefined,
): (taskId: string) => ShownWork | undefined {
  const works = new Map(
    (activeWorks ?? []).map((work) => [work.taskId, { ...work, state: shownWorkState(work) }]),
  );

  return (taskId) => works.get(taskId);
}
