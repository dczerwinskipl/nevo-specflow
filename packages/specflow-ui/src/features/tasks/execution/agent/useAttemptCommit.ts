import { useQuery } from '@tanstack/react-query';
import type { AgentAttemptWork, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import type { WorkflowSubjectRef } from '../api';
import type { AttemptCommitView } from './AttemptCommitNote';
import { POLL_MS } from './usePolling';
import { commitChangesOf } from '../changes/commitChanges';

/** The history read of one subject; refreshed with the subject after a command. */
export const workflowHistoryKey = (specId: string, taskId: string | undefined) =>
  ['workflow', 'history', specId, taskId ?? null] as const;

/** The commit the attempt made: its id and how many documents and files it holds, when reported. */
export function committedFacts(commit: {
  readonly sha?: string | undefined;
  readonly documents?: number | undefined;
  readonly files?: number | undefined;
}) {
  return {
    ...(commit.sha ? { sha: commit.sha } : {}),
    ...(commit.documents !== undefined ? { documents: commit.documents } : {}),
    ...(commit.files !== undefined ? { files: commit.files } : {}),
  };
}

/**
 * What became of the work of the agent attempt that finished the step before: read from the
 * workflow history only when the last hand-off is an agent's (the Now block of a person's step reads
 * nothing). The attempt's commit is `committed` or `failed`; nothing is said while it is pending or
 * when the attempt did not finish with its own result.
 */
export function useFinishedAttemptCommit(
  subject: WorkflowSubjectRef,
  projection: WorkflowActionProjection,
): AttemptCommitView | undefined {
  const { workflowExecutionApi, specificationApi } = useAppServices();
  const { position, handoff } = projection;
  const from =
    handoff?.kind === 'transition' && handoff.from.actor?.class === 'agent'
      ? handoff.from
      : undefined;
  // Also while the next step runs: its Last hand-off keeps the commit line (dogfood 4b).
  const enabled = from !== undefined && position.kind !== 'awaiting-confirmation';
  const history = useQuery({
    queryKey: workflowHistoryKey(subject.specId, subject.taskId),
    queryFn: ({ signal }) => workflowExecutionApi.history(subject, signal),
    enabled,
    retry: false,
    // A commit still running changes by itself: read it again until it settles.
    refetchInterval: (query) =>
      query.state.data?.items.some(
        (candidate) =>
          candidate.kind === 'attempt' &&
          candidate.step === from?.step &&
          candidate.attempt === from.attempt &&
          candidate.agent?.work.commit.state === 'pending',
      )
        ? POLL_MS
        : false,
    refetchIntervalInBackground: false,
  });
  const branch = useSpecificationWorkspace(subject.specId, specificationApi).data?.repoContext
    ?.branch;
  if (!enabled || !from) {
    return undefined;
  }

  const item = history.data?.items.find(
    (candidate) =>
      candidate.kind === 'attempt' &&
      candidate.step === from.step &&
      candidate.attempt === from.attempt &&
      candidate.agent !== undefined,
  );
  if (item?.kind !== 'attempt' || !item.agent) {
    return undefined;
  }

  const next = position.kind === 'ready' ? position.next.step : undefined;
  const view = commitViewOf(item.agent.work, {
    specId: subject.specId,
    step: from.step,
    attempt: from.attempt,
    stepTitle: from.title || from.step,
    ...(branch ? { branch } : {}),
    ...(next ? { nextTitle: next.title || next.id } : {}),
  });

  // Nothing is said here while the commit is pending.
  return view?.state === 'pending' ? undefined : view;
}

interface CommitOf {
  /** The Specification of the attempt: a committed view then names its Changes viewer target. */
  readonly specId?: string;
  readonly step: string;
  readonly attempt: number;
  readonly stepTitle: string;
  readonly branch?: string;
  readonly nextTitle?: string;
  readonly waits?: 'confirm' | 'workflow';
  /** The code the projection names for a failed commit, before the history read has it. */
  readonly code?: string;
}

/** The attempt commit of an agent's work as the note says it; `undefined` when it has none. */
function commitViewOf(
  work: AgentAttemptWork | undefined,
  of: CommitOf,
): AttemptCommitView | undefined {
  const { stepTitle, branch } = of;
  const commit = work?.commit;
  if (commit?.state === 'committed') {
    const changes = of.specId
      ? commitChangesOf({ specId: of.specId, stepTitle, attempt: of.attempt, commit })
      : undefined;

    return {
      state: 'committed',
      stepTitle,
      ...(branch ? { branch } : {}),
      ...committedFacts(commit),
      ...(changes ? { changes } : {}),
    };
  }

  if (commit?.state === 'pending') {
    return { state: 'pending', stepTitle };
  }

  if (commit?.state !== 'failed' && of.code === undefined) {
    return undefined;
  }

  const paths = work ? [...new Set([...work.documents, ...work.mixed, ...work.declared])] : [];

  return {
    state: 'failed',
    step: of.step,
    attempt: of.attempt,
    stepTitle,
    ...(of.nextTitle ? { nextTitle: of.nextTitle } : {}),
    ...(of.waits ? { waits: of.waits } : {}),
    code: commit?.code ?? of.code ?? 'COMMIT_FAILED',
    ...(commit?.gitMessage !== undefined ? { gitMessage: commit.gitMessage } : {}),
    ...(branch ? { branch } : {}),
    paths,
  };
}

/**
 * The attempt commit of the agent's result that waits for the owner's confirmation (the commit ran
 * when the agent finished): committed, still running (Retry commit once it stays so), or failed with
 * Retry commit. The projection's `actions.confirm.unavailable` (the same as `actions.reject`'s) says
 * whether Confirm and Reject wait for it; the history read adds the commit and the files it holds.
 * The projection is polled while the commit runs (`needsPolling`).
 */
export function useConfirmationAttemptCommit(
  subject: WorkflowSubjectRef,
  projection: WorkflowActionProjection,
): AttemptCommitView | undefined {
  const { workflowExecutionApi, specificationApi } = useAppServices();
  const { position, actions } = projection;
  const confirmation = position.kind === 'awaiting-confirmation' ? position : undefined;
  const history = useQuery({
    queryKey: workflowHistoryKey(subject.specId, subject.taskId),
    queryFn: ({ signal }) => workflowExecutionApi.history(subject, signal),
    enabled: confirmation?.attempt.actor.class === 'agent',
    retry: false,
  });
  const branch = useSpecificationWorkspace(subject.specId, specificationApi).data?.repoContext
    ?.branch;
  if (!confirmation) {
    return undefined;
  }

  const step = confirmation.step.id;
  const attempt = confirmation.attempt.number;
  const stepTitle = confirmation.step.title || step;
  const item = history.data?.items.find(
    (candidate) =>
      candidate.kind === 'attempt' && candidate.step === step && candidate.attempt === attempt,
  );
  const work = item?.kind === 'attempt' ? item.agent?.work : undefined;
  const unavailable = actions.confirm?.unavailable;
  // The projection decides whether Confirm and Reject wait; the history read may lag behind it.
  if (unavailable?.reason === 'attempt-commit-pending') {
    return { state: 'pending', stepTitle };
  }

  const of = { specId: subject.specId, step, attempt, stepTitle, ...(branch ? { branch } : {}) };
  if (unavailable?.reason === 'attempt-commit-failed') {
    return commitViewOf(work?.commit.state === 'failed' ? work : undefined, {
      ...of,
      waits: 'confirm',
      code: unavailable.code ?? 'COMMIT_FAILED',
    });
  }

  const view = commitViewOf(work, of);

  return view?.state === 'committed' ? view : undefined;
}

/** The attempt whose commit holds the specification's workflow (`projection.attemptCommit`). */
export type AttemptCommitHold = NonNullable<WorkflowActionProjection['attemptCommit']>;

/**
 * The one notice of a subject's workflow block while an agent attempt of its specification waits
 * for its own commit (the projection's `attemptCommit`): nothing of the workflow can change until it
 * ran. Pending: SpecFlow is committing (Retry commit once it stalls); failed: why, the files it holds
 * (from the history of the attempt's subject) and Retry commit. `undefined` when none waits.
 */
export function useHeldAttemptCommit(
  projection: WorkflowActionProjection,
  stepTitle: (hold: AttemptCommitHold) => string,
): { readonly hold: AttemptCommitHold; readonly view: AttemptCommitView } | undefined {
  const { workflowExecutionApi, specificationApi } = useAppServices();
  const hold = projection.attemptCommit;
  const of: WorkflowSubjectRef = hold
    ? {
        specId: hold.subject.specId,
        ...(hold.subject.taskId !== undefined ? { taskId: hold.subject.taskId } : {}),
      }
    : { specId: projection.subject.specId };
  const history = useQuery({
    queryKey: workflowHistoryKey(of.specId, of.taskId),
    queryFn: ({ signal }) => workflowExecutionApi.history(of, signal),
    enabled: hold?.reason === 'attempt-commit-failed',
    retry: false,
  });
  const branch = useSpecificationWorkspace(of.specId, specificationApi).data?.repoContext?.branch;
  if (!hold) {
    return undefined;
  }

  const title = stepTitle(hold);
  // A set-aside's or discard's snapshot waits (ADR 0037): its retry secures again, so the note
  // says so.
  const disposition =
    hold.action === 'work-set-aside'
      ? ('set-aside' as const)
      : hold.action === 'work-discard'
        ? ('discard' as const)
        : undefined;
  const secure = disposition !== undefined ? { secure: disposition } : {};
  if (hold.reason === 'attempt-commit-pending') {
    return { hold, view: { state: 'pending', stepTitle: title, waits: 'workflow', ...secure } };
  }

  const item = history.data?.items.find(
    (candidate) =>
      candidate.kind === 'attempt' &&
      candidate.step === hold.step &&
      candidate.attempt === hold.attempt,
  );
  const work = item?.kind === 'attempt' ? item.agent?.work : undefined;
  const view = commitViewOf(work?.commit.state === 'failed' ? work : undefined, {
    step: hold.step,
    attempt: hold.attempt,
    stepTitle: title,
    waits: 'workflow',
    code: hold.code ?? 'COMMIT_FAILED',
    ...(branch ? { branch } : {}),
  });

  if (view?.state === 'failed' && disposition !== undefined) {
    // A set-aside or discard sets back the agent's own files only (its declared work, as the Switch
    // and Confirm dialogs count them); SpecFlow's documents and records are always committed.
    const records = work ? new Set([...work.documents, ...work.mixed]).size : 0;

    return {
      hold,
      view: {
        ...view,
        secure: disposition,
        paths: work?.declared ?? [],
        ...(records > 0 ? { records } : {}),
      },
    };
  }

  return view ? { hold, view } : undefined;
}
