import type { RecentResult } from '@nevo/specflow-contracts/specs/workspace';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import type { ChangesStackParams, CommitChangesSource } from '../../../git';

type AttemptItem = Extract<WorkflowHistory['items'][number], { kind: 'attempt' }>;

/**
 * What an entry point opens the Changes viewer with (#418): the committed attempt's commit and how
 * the host names it. It exists only for a commit with a sha (D13): an entry point without one is
 * never rendered, so the viewer never opens onto nothing. `initialPath`: a history's file row opens
 * it at that file.
 */
export type CommitChangesTarget = Pick<ChangesStackParams, 'identity' | 'initialPath'> & {
  readonly source: CommitChangesSource;
};

/** How a Now, history or Session host opens a target: a tab, a push or a replaced Secondary. */
export type OpenCommitChanges = (target: CommitChangesTarget) => void;

/** The facts of a committed attempt as the workflow history records them. */
export interface CommittedAttempt {
  readonly specId: string;
  /** The step's title as the history names it ("Implementation"). */
  readonly stepTitle: string;
  readonly attempt: number;
  readonly commit:
    | {
        readonly state: string;
        readonly sha?: string | undefined;
        readonly suspended?: { readonly work?: string | undefined } | undefined;
        readonly interrupted?: { readonly work?: string | undefined } | undefined;
      }
    | undefined;
}

/**
 * The viewer's target of a committed attempt, `undefined` without a committed sha. A suspended or
 * interrupted attempt that committed its work holds work in progress (the hand-off record's rule); a
 * commit of only SpecFlow's records is not work in progress.
 */
export function commitChangesOf(attempt: CommittedAttempt): CommitChangesTarget | undefined {
  const { commit } = attempt;
  if (commit?.state !== 'committed' || !commit.sha) {
    return undefined;
  }

  const unfinished = commit.suspended ?? commit.interrupted;

  return {
    source: { kind: 'commit', specId: attempt.specId, sha: commit.sha },
    identity: {
      kind: 'attempt',
      step: attempt.stepTitle,
      attempt: attempt.attempt,
      ...(unfinished?.work === 'commit' ? { workInProgress: true } : {}),
    },
  };
}

/**
 * The target of a recent result (the Specification's Now, Last completed), from the attempt commit
 * the workspace carries with it: no history is read. A Task's result names its Task in the viewer's
 * identity ("Task: ‹title›"), where the Specification's Now opens it.
 */
export function recentResultChanges(
  specId: string,
  item: RecentResult,
): CommitChangesTarget | undefined {
  const { commit } = item;
  if (!commit) {
    return undefined;
  }

  return {
    source: { kind: 'commit', specId, sha: commit.sha },
    identity: {
      kind: 'attempt',
      step: item.step.title || item.step.id,
      attempt: item.attempt,
      ...(commit.workInProgress ? { workInProgress: true } : {}),
      ...(item.subject.kind === 'task' ? { subject: item.subject.taskTitle } : {}),
    },
  };
}

/** The target of a workflow history's attempt record. */
export function historyItemChanges(
  specId: string,
  item: AttemptItem,
): CommitChangesTarget | undefined {
  return commitChangesOf({
    specId,
    stepTitle: item.stepTitle || item.step,
    attempt: item.attempt,
    commit: item.agent?.work.commit,
  });
}

/** The target of `step#attempt` in a subject's history, when it committed. */
export function attemptChangesIn(
  specId: string,
  history: WorkflowHistory | undefined,
  step: string,
  attempt: number,
): CommitChangesTarget | undefined {
  const item = history?.items.find(
    (candidate): candidate is AttemptItem =>
      candidate.kind === 'attempt' && candidate.step === step && candidate.attempt === attempt,
  );

  return item ? historyItemChanges(specId, item) : undefined;
}
