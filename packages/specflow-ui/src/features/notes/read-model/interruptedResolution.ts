import { useQueries } from '@tanstack/react-query';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/notes';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../app/useAppServices';

/**
 * What backs a note's resolution by an attempt the owner interrupted (ADR 0036, c1-design §6a):
 * `committed` its work in progress (`sha`), `owner` the owner's recovery commit of it, `none` no
 * work at all, `pending` / `failed` its work not secured yet (never shown as done).
 */
export type InterruptedResolution =
  | { readonly work: 'committed' | 'owner'; readonly sha?: string }
  | { readonly work: 'none' | 'pending' | 'failed' };

/**
 * The attempt whose change decided a note (its status event's author), when an agent attempt made
 * it: `attemptId` names it. Owner and ad-hoc Session changes have none.
 */
export function decidingAttemptOf(
  entry: AgentNoteEntry,
): { readonly attemptId: string; readonly taskId?: string } | undefined {
  const event = entry.events.find((candidate) => candidate.id === entry.state.statusEventId);
  const author = event?.author;

  return author?.kind === 'attempt'
    ? { attemptId: author.attemptId, ...(author.taskId ? { taskId: author.taskId } : {}) }
    : undefined;
}

/** Closed, or planned in the Task a resolution names: what the deciding change says holds. */
const isDecided = ({ state }: AgentNoteEntry): boolean =>
  state.status !== 'open' || state.plan?.by === 'resolution';

/**
 * The notes an attempt resolved (done, or planned in the Task its resolution names), oldest first,
 * by title.
 */
export function notesResolvedBy(
  entries: readonly AgentNoteEntry[],
  attemptId: string,
): readonly string[] {
  return entries
    .filter(
      (entry) =>
        (entry.state.status === 'done' || entry.state.plan?.by === 'resolution') &&
        decidingAttemptOf(entry)?.attemptId === attemptId,
    )
    .map((entry) => entry.note.title);
}

/**
 * The mark of a decided note (closed, or planned by its resolution) whose deciding attempt ended `interrupted`, read
 * from its run's history; `undefined` for any other open note (a derived reopen included) and for any
 * other decider.
 */
export function interruptedResolutionOf(
  entry: AgentNoteEntry,
  items: WorkflowHistory['items'] | undefined,
): InterruptedResolution | undefined {
  const decider = isDecided(entry) ? decidingAttemptOf(entry) : undefined;
  const agent =
    decider === undefined
      ? undefined
      : (items ?? []).flatMap((item) =>
          item.kind === 'attempt' && item.agent?.attemptId === decider.attemptId
            ? [item.agent]
            : [],
        )[0];

  if (agent?.ended !== 'interrupted') {
    return undefined;
  }

  const { commit } = agent.work;
  switch (commit.state) {
    case 'pending':
    case 'failed':
      return { work: commit.state };
    case 'committed':
      return {
        work: commit.by === 'owner' ? 'owner' : 'committed',
        ...(commit.sha ? { sha: commit.sha } : {}),
      };
    case 'none':
      return { work: 'none' };
  }
}

/**
 * The interrupted-attempt marks of the given notes, by note id: one history read per Task (the
 * same cache entry as the Task's own history, `['workflow', 'history', specId, taskId]`), only for
 * notes an agent attempt decided.
 */
export function useInterruptedResolutions(
  specId: string,
  entries: readonly AgentNoteEntry[],
): ReadonlyMap<string, InterruptedResolution> {
  const { workflowExecutionApi } = useAppServices();
  const decided = entries.flatMap((entry) => {
    const decider = isDecided(entry) ? decidingAttemptOf(entry) : undefined;

    return decider ? [{ entry, taskId: decider.taskId }] : [];
  });
  const taskIds = [...new Set(decided.map(({ taskId }) => taskId))];
  const histories = useQueries({
    queries: taskIds.map((taskId) => ({
      queryKey: ['workflow', 'history', specId, taskId ?? null] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        workflowExecutionApi.history(
          taskId === undefined ? { specId } : { specId, taskId },
          signal,
        ),
      retry: false,
    })),
  });
  const marks = new Map<string, InterruptedResolution>();
  for (const { entry, taskId } of decided) {
    const mark = interruptedResolutionOf(entry, histories[taskIds.indexOf(taskId)]?.data?.items);
    if (mark) {
      marks.set(entry.note.id, mark);
    }
  }

  return marks;
}
