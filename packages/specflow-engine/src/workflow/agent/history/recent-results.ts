import {
  findStep,
  historyOf,
  isReturnRecord,
  type ReturnRecord,
  type RunPosition,
} from '@nevo/workflow';

import type { TransitionVerdict } from '@nevo/specflow-contracts/documents';
import { transitionVerdict } from '../../definitions/finish-result';
import type { WorkflowDefinition } from '../../definitions/model';
import {
  agentAttemptBindingOf,
  type AttemptRecord,
  type WorkflowActor,
  type WorkflowRun,
} from '../../state/model';
import {
  takenTransitionOf,
  transitionTargetOf,
  type WorkflowHistoryTransitionTarget,
} from './workflow';

/** The newest results {@link recentResultsOf} returns by default. */
export const RECENT_RESULTS_LIMIT = 10;

/** Whose run a result belongs to: the Specification's own, or one of its Tasks'. */
export type RecentResultSubject =
  | { readonly kind: 'specification' }
  | { readonly kind: 'task'; readonly taskId: string; readonly title: string };

/** One run of the set {@link recentResultsOf} selects from. */
export interface RecentResultRun {
  readonly subject: RecentResultSubject;
  readonly run: WorkflowRun;
  /**
   * The definition the run is pinned to; `undefined` when it is missing or changed (the titles are
   * then the step ids, and the transition has no label).
   */
  readonly definition?: WorkflowDefinition;
}

/**
 * A completed result: an attempt of a work step that ended with a transition whose confirmation is
 * absent, confirmed or rejected.
 *
 * - `at`: the confirmation's time when one was decided, otherwise when the attempt ended;
 * - `target`: where the result handed the work: the step or the end its transition leads to, or,
 *   for a rejected result, the attempt's own step (the run went back there);
 * - `hasFeedback`: the outcome carries feedback, or the rejection does.
 */
export interface RecentResult {
  readonly subject: RecentResultSubject;
  readonly step: string;
  readonly stepTitle: string;
  readonly attempt: number;
  readonly sequence: number;
  readonly at: string;
  readonly transition: string;
  readonly transitionLabel?: string;
  /**
   * What the transition says about the work the step judged; absent when nothing, or when the
   * definition the run is pinned to changed.
   */
  readonly transitionVerdict?: TransitionVerdict;
  /** The definition's `result` of the transition, as the outcome recorded it (`pass`, `fail`). */
  readonly result?: string;
  readonly target: WorkflowHistoryTransitionTarget;
  readonly confirmation?: {
    readonly state: 'confirmed' | 'rejected';
    readonly at: string;
    readonly actor: WorkflowActor;
  };
  readonly actor: WorkflowActor;
  /** The effort an agent attempt was launched with, when one was chosen. */
  readonly effort?: string;
  /**
   * An agent attempt's id (its binding in the run record), so a reader can look up its journal
   * (`readAttemptCommits`); absent for a person's attempt.
   */
  readonly attemptId?: string;
  readonly hasFeedback: boolean;
}

export interface RecentResults {
  /** Newest first, at most the limit. */
  readonly items: readonly RecentResult[];
  /** More results exist than `items` holds. */
  readonly hasMore: boolean;
}

/**
 * The newest completed results across a set of runs (a Specification's own and its Tasks'), newest
 * first. Counted: an attempt of a work step (it has an actor) that ended with a transition whose
 * confirmation is absent, `confirmed` or `rejected`. Not counted: a result pending confirmation,
 * wait-step attempts, `returned`, `abandoned`, `taken-over` and `interrupted` attempts, and owner
 * returns.
 *
 * Order: `at` descending; ties: the Specification before Tasks, then Task id ascending, then the
 * run's `sequence` descending (within one run `sequence` decides even when clocks repeat). Pure;
 * bounded by the run records it is given.
 */
export function recentResultsOf(
  runs: readonly RecentResultRun[],
  limit: number = RECENT_RESULTS_LIMIT,
): RecentResults {
  const results = runs.flatMap(resultsOfRun).sort(newestFirst);

  return { items: results.slice(0, limit), hasMore: results.length > limit };
}

function resultsOfRun({ subject, run, definition }: RecentResultRun): RecentResult[] {
  const records = historyOf(run);

  return records.flatMap((record, index): RecentResult[] => {
    if (isReturnRecord(record)) {
      return [];
    }

    const { actor, outcome, confirmation } = record;
    if (
      actor === undefined ||
      outcome?.kind !== 'transition' ||
      record.endedAt === undefined ||
      confirmation?.state === 'pending'
    ) {
      return [];
    }

    const taken = definition ? takenTransitionOf(definition, record) : undefined;
    const step = definition ? findStep(definition, record.step) : undefined;
    const verdict = step && taken ? transitionVerdict(step, taken) : undefined;
    const title = (step: string) =>
      (definition ? findStep(definition, step)?.title : undefined) ?? step;
    const target: WorkflowHistoryTransitionTarget =
      confirmation?.state === 'rejected'
        ? { kind: 'step', step: record.step, stepTitle: title(record.step) }
        : definition && taken
          ? transitionTargetOf(definition, taken)
          : targetFromRun(run, records[index + 1], record, title);
    const binding = agentAttemptBindingOf(record);
    const effort = binding?.launch?.effort;
    const feedback = confirmation?.state === 'rejected' ? confirmation.feedback : outcome.feedback;

    return [
      {
        subject,
        step: record.step,
        stepTitle: title(record.step),
        attempt: record.attempt,
        sequence: record.sequence,
        at: confirmation ? confirmation.at : record.endedAt,
        transition: outcome.transition,
        ...(taken?.label !== undefined ? { transitionLabel: taken.label } : {}),
        ...(verdict !== undefined ? { transitionVerdict: verdict } : {}),
        ...(outcome.result !== undefined ? { result: outcome.result } : {}),
        target,
        ...(confirmation
          ? {
              confirmation: {
                state: confirmation.state,
                at: confirmation.at,
                actor: confirmation.actor,
              },
            }
          : {}),
        actor,
        ...(effort !== undefined ? { effort } : {}),
        ...(binding ? { attemptId: binding.attemptId } : {}),
        hasFeedback: feedback !== undefined && feedback.trim() !== '',
      },
    ];
  });
}

/**
 * Where a performed transition led when the pinned definition cannot tell: the run itself records
 * it. The next record is an attempt of that step, or an owner return from the position it left;
 * with no later record, the run is still there (or was abandoned from there).
 */
function targetFromRun(
  run: WorkflowRun,
  next: AttemptRecord | ReturnRecord | undefined,
  record: AttemptRecord,
  title: (step: string) => string,
): WorkflowHistoryTransitionTarget {
  const position: RunPosition | { readonly step: string } = next
    ? isReturnRecord(next)
      ? next.from
      : { step: next.step }
    : (run.abandonment?.from ?? run.position);
  if ('state' in position && position.state === 'terminal') {
    return { kind: 'terminal', outcome: position.outcome };
  }

  // A validated run never stands before its first start after an attempt; its own step stands in.
  const step = 'step' in position ? position.step : record.step;

  return { kind: 'step', step, stepTitle: title(step) };
}

function subjectRank(subject: RecentResultSubject): string {
  return subject.kind === 'specification' ? '' : `task:${subject.taskId}`;
}

function newestFirst(left: RecentResult, right: RecentResult): number {
  const byTime = Date.parse(right.at) - Date.parse(left.at);
  if (byTime !== 0 && !Number.isNaN(byTime)) {
    return byTime;
  }

  const leftSubject = subjectRank(left.subject);
  const rightSubject = subjectRank(right.subject);
  if (leftSubject !== rightSubject) {
    return leftSubject < rightSubject ? -1 : 1;
  }

  return right.sequence - left.sequence;
}
