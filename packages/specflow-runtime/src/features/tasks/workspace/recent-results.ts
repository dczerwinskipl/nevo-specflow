import {
  recentResultsOf,
  type RecentAttemptCommit,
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
  const definition =
    specification && !specification.definitionChanged
      ? specification.record.run.definition
      : undefined;
  const own: RecentResultRun[] = specification
    ? [
        {
          subject: { kind: 'specification' },
          run: specification.record.run,
          ...(definition ? { definition } : {}),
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

function wireOf(
  item: EngineRecentResult,
  commits: ReadonlyMap<string, RecentAttemptCommit>,
): RecentResult {
  const { subject, actor, target, confirmation } = item;
  const sessionId = actor.class === 'agent' ? actor.details.sessionId : undefined;
  const commit = item.attemptId !== undefined ? commits.get(item.attemptId) : undefined;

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
      ...(item.transitionVerdict !== undefined ? { verdict: item.transitionVerdict } : {}),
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
    ...(commit ? { commit: { ...commit } } : {}),
    hasFeedback: item.hasFeedback,
  };
}

function recentResultsOfBasis(basis: Pick<InspectionBasis, 'reading' | 'catalogue'>) {
  return recentResultsOf(runsOf(basis), WORKSPACE_RECENT_RESULTS_LIMIT);
}

/**
 * The workspace `tasks.recentResults` (Last completed) of ONE Engine reading: the Engine's record
 * rule and order (`recentResultsOf`) over the runs the reading already holds, so the results never
 * disagree with the rest of the section. `commits`: the attempt commits of its agent items, by
 * attempt id ({@link readRecentResultCommits}); an item without one carries no `commit`. Pure.
 */
export function workspaceRecentResultsOf(
  basis: Pick<InspectionBasis, 'reading' | 'catalogue'>,
  commits: ReadonlyMap<string, RecentAttemptCommit> = new Map(),
): RecentResults {
  const { items, hasMore } = recentResultsOfBasis(basis);

  return { items: items.map((item) => wireOf(item, commits)), hasMore };
}

/**
 * Reads the attempt commits of agent attempts of one Specification, committed attempts only
 * (`readAttemptCommits` of the Engine); a journal it cannot read is left out.
 */
export type AttemptCommitSource = (
  specId: string,
  attemptIds: readonly string[],
) => Promise<ReadonlyMap<string, RecentAttemptCommit>>;

/** How many committed results {@link createRecentResultCommits} keeps per process. */
export const RECENT_RESULT_COMMITS_CACHE_SIZE = 500;

/**
 * The attempt commits of a reading's recent results (at most `WORKSPACE_RECENT_RESULTS_LIMIT`
 * items, agent attempts only), read in ONE parallel batch from the attempt journals, with a bounded
 * per-process LRU of committed results: a committed attempt's commit never changes, so it needs no
 * invalidation, and an attempt not committed yet is read again next time. A failed read leaves the
 * commits out (the result then offers no View changes); it never fails the section.
 */
export function createRecentResultCommits(
  source: AttemptCommitSource,
  capacity: number = RECENT_RESULT_COMMITS_CACHE_SIZE,
): (
  specId: string,
  basis: Pick<InspectionBasis, 'reading' | 'catalogue'>,
) => Promise<ReadonlyMap<string, RecentAttemptCommit>> {
  // Keyed by the Specification and the attempt: the journal's subject is part of the answer.
  const cache = new Map<string, RecentAttemptCommit>();
  const keyOf = (specId: string, attemptId: string) => `${specId}/${attemptId}`;

  return async (specId, basis) => {
    const ids = recentResultsOfBasis(basis).items.flatMap((item) =>
      item.attemptId !== undefined ? [item.attemptId] : [],
    );
    const commits = new Map<string, RecentAttemptCommit>();
    const missing: string[] = [];
    for (const id of ids) {
      const key = keyOf(specId, id);
      const cached = cache.get(key);
      if (cached) {
        // Most recently used last.
        cache.delete(key);
        cache.set(key, cached);
        commits.set(id, cached);
      } else {
        missing.push(id);
      }
    }

    if (missing.length === 0) {
      return commits;
    }

    const read = await source(specId, missing).catch(() => undefined);
    for (const [id, commit] of read ?? []) {
      commits.set(id, commit);
      cache.set(keyOf(specId, id), commit);
      while (cache.size > capacity) {
        cache.delete(cache.keys().next().value!);
      }
    }

    return commits;
  };
}
