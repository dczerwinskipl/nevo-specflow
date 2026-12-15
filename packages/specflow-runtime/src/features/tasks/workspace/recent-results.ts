import {
  recentResultsOf,
  type RecentResult as EngineRecentResult,
  type RecentResultRun,
  type WorkflowActor,
} from '@nevo/specflow-engine';
import {
  WORKSPACE_RECENT_RESULTS_LIMIT,
  type ActiveWork,
  type RecentResult,
  type RecentResults,
} from '@nevo/specflow-contracts/specs/workspace';

import { workflowOf, type InspectionBasis } from '../engine/projection';

/**
 * The runs of ONE Engine reading the recent results are selected from: the Specification's own and
 * every readable Task's that started, each with the definition it is pinned to while unchanged (a
 * broken Task is not in the reading's Tasks).
 */
function runsOf(basis: Pick<InspectionBasis, 'reading' | 'catalogue'>): RecentResultRun[] {
  const { inspection } = basis.reading;
  const specification = inspection.specification;
  const own: RecentResultRun[] = specification
    ? [
        {
          subject: { kind: 'specification' },
          run: specification.record.run,
          ...(specification.definitionChanged
            ? {}
            : { definition: basis.catalogue.workflow(specification.record.run.workflow.id) }),
        },
      ]
    : [];
  const tasks = inspection.tasks.flatMap((entry): RecentResultRun[] => {
    const run = entry.record.run;
    if (!run) {
      return [];
    }

    const definition = workflowOf(basis.catalogue, entry);

    return [
      {
        subject: { kind: 'task', taskId: entry.record.taskId, title: entry.record.title },
        run,
        ...(definition ? { definition } : {}),
      },
    ];
  });

  return [...own, ...tasks];
}

/** A run's actor as the workspace names it: the agent as the attempt recorded it, or the person. */
function actorOf(actor: WorkflowActor, effort?: string): ActiveWork['actor'] {
  if (actor.class === 'human') {
    return { actorId: actor.details.actorId };
  }

  const { details } = actor;

  return {
    provider: details.provider,
    ...(details.providerTitle !== undefined ? { providerTitle: details.providerTitle } : {}),
    ...(details.model !== undefined ? { model: details.model } : {}),
    ...(details.modelTitle !== undefined ? { modelTitle: details.modelTitle } : {}),
    ...(effort !== undefined ? { effort } : {}),
  };
}

function wireOf(item: EngineRecentResult): RecentResult {
  const { subject, actor, target, confirmation } = item;
  const sessionId = actor.class === 'agent' ? actor.details.sessionId : undefined;

  return {
    subject:
      subject.kind === 'task'
        ? { kind: 'task', taskId: subject.taskId, taskTitle: subject.title }
        : { kind: 'specification' },
    step: { id: item.step, title: item.stepTitle },
    attempt: item.attempt,
    sequence: item.sequence,
    at: item.at,
    transition: {
      id: item.transition,
      ...(item.transitionLabel !== undefined ? { label: item.transitionLabel } : {}),
      ...(item.result !== undefined ? { result: item.result } : {}),
    },
    target:
      target.kind === 'step'
        ? { kind: 'step', step: { id: target.step, title: target.stepTitle } }
        : { kind: 'terminal', outcome: target.outcome },
    ...(confirmation
      ? {
          confirmation: {
            state: confirmation.state,
            at: confirmation.at,
            actor: actorOf(confirmation.actor),
          },
        }
      : {}),
    actor: actorOf(actor, item.effort),
    ...(sessionId ? { sessionId } : {}),
    hasFeedback: item.hasFeedback,
  };
}

/**
 * The workspace `tasks.recentResults` (Last completed) of ONE Engine reading: the Engine's record
 * rule and order (`recentResultsOf`) over the runs the reading already holds, so no other read is
 * made and the results never disagree with the rest of the section. Pure.
 */
export function workspaceRecentResultsOf(
  basis: Pick<InspectionBasis, 'reading' | 'catalogue'>,
): RecentResults {
  const { items, hasMore } = recentResultsOf(runsOf(basis), WORKSPACE_RECENT_RESULTS_LIMIT);

  return { items: items.map(wireOf), hasMore };
}
