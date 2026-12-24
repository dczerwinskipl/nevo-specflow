import type { RecentResult } from '@nevo/specflow-contracts/specs/workspace';
import type { WorkflowActor, WorkflowHistory } from '@nevo/specflow-contracts/workflow';

type HistoryAttempt = Extract<WorkflowHistory['items'][number], { readonly kind: 'attempt' }>;

/** The workspace's actor shape for a recorded workflow actor (an agent's launch or a person). */
function actorOf(actor: WorkflowActor): RecentResult['actor'] {
  if (actor.class === 'human') {
    return { actorId: actor.details.actorId };
  }

  const { provider, providerTitle, model, modelTitle } = actor.details;

  return {
    provider,
    ...(providerTitle !== undefined ? { providerTitle } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(modelTitle !== undefined ? { modelTitle } : {}),
  };
}

/**
 * Whether an attempt's result still waits for the owner's Confirm or Reject: the history names no
 * decision, and the agent's own record says it went to confirmation (or the projection's position
 * is that attempt). Such a result is a NOW row, never Last completed.
 */
function pendingConfirmation(
  item: HistoryAttempt,
  pending: { readonly step: string; readonly attempt: number } | undefined,
): boolean {
  if (item.confirmation) {
    return false;
  }

  return (
    (pending?.step === item.step && pending.attempt === item.attempt) ||
    (item.agent?.events.some((event) => event.kind === 'awaiting-confirmation') ?? false)
  );
}

/**
 * Last completed on the Task screen: the record rule of the workspace's `recentResults` applied to
 * the Task's existing `/workflow/history` (one rule in two places, kept equal by shared fixtures).
 * Counted: an attempt of a work step (it has an actor) that ended with a transition whose result is
 * not pending confirmation (absent, confirmed or rejected). Not counted: a result pending
 * confirmation, wait-step attempts, returned, abandoned and taken-over attempts, owner returns.
 * Order: `at` (the decision's time when one was decided, else the attempt's end) descending, then
 * the run's `sequence` descending. Pure.
 */
export function historyResultsOf(
  history: WorkflowHistory,
  task: { readonly taskId: string; readonly taskTitle: string },
  pending?: { readonly step: string; readonly attempt: number },
): readonly RecentResult[] {
  const results = history.items.flatMap((item): RecentResult[] => {
    if (
      item.kind !== 'attempt' ||
      item.actor === undefined ||
      item.outcome?.kind !== 'transition' ||
      item.endedAt === undefined ||
      pendingConfirmation(item, pending)
    ) {
      return [];
    }

    const { outcome, confirmation } = item;
    const ownStep = { id: item.step, title: item.stepTitle };
    const target: RecentResult['target'] =
      confirmation?.state !== 'rejected' && item.transitionTarget
        ? item.transitionTarget.kind === 'step'
          ? {
              kind: 'step',
              step: { id: item.transitionTarget.step, title: item.transitionTarget.stepTitle },
            }
          : { kind: 'terminal', outcome: item.transitionTarget.outcome }
        : { kind: 'step', step: ownStep };
    const feedback = confirmation?.state === 'rejected' ? confirmation.feedback : outcome.feedback;
    const sessionId = item.actor.class === 'agent' ? item.actor.details.sessionId : undefined;

    return [
      {
        subject: { kind: 'task', taskId: task.taskId, taskTitle: task.taskTitle },
        step: ownStep,
        attempt: item.attempt,
        sequence: item.sequence,
        at: confirmation ? confirmation.at : item.endedAt,
        transition: {
          id: outcome.transition,
          ...(item.transitionLabel !== undefined ? { label: item.transitionLabel } : {}),
          ...(outcome.result !== undefined ? { result: outcome.result } : {}),
          ...(item.transitionVerdict !== undefined ? { verdict: item.transitionVerdict } : {}),
        },
        target,
        ...(confirmation
          ? {
              confirmation: {
                state: confirmation.state,
                at: confirmation.at,
                actor: actorOf(confirmation.actor),
              },
            }
          : {}),
        actor: actorOf(item.actor),
        ...(sessionId !== undefined ? { sessionId } : {}),
        hasFeedback: feedback !== undefined && feedback.trim() !== '',
      },
    ];
  });

  return results.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.sequence - a.sequence);
}
