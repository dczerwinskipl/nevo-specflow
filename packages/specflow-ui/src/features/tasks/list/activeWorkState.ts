import type { ActiveWork, ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';
import { shownWorkState } from '../read-model';

/**
 * The shown state of each Task's open attempt, by Task id, from the workspace's `activeWorks` (the read
 * the Overview's NOW shows), for the Task rows that say where started work is.
 */
export function activeWorkStateOf(
  activeWorks: readonly Pick<ActiveWork, 'taskId' | 'state' | 'stop' | 'sessionId'>[] | undefined,
): (taskId: string) => ActiveWorkState | undefined {
  const states = new Map((activeWorks ?? []).map((work) => [work.taskId, shownWorkState(work)]));

  return (taskId) => states.get(taskId);
}
