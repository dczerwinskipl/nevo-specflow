import type { ActiveWork, ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';

/**
 * The state of each Task's open attempt, by Task id, from the workspace's `activeWorks` (the read
 * the Overview's NOW shows), for the Task rows that say where started work is.
 */
export function activeWorkStateOf(
  activeWorks: readonly Pick<ActiveWork, 'taskId' | 'state'>[] | undefined,
): (taskId: string) => ActiveWorkState | undefined {
  const states = new Map((activeWorks ?? []).map((work) => [work.taskId, work.state]));

  return (taskId) => states.get(taskId);
}
