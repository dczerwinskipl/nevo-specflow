import { useMutationState } from '@tanstack/react-query';
import type { FinishWorkflowResult } from '@nevo/specflow-contracts/workflow';
import type { WorkflowSubjectRef } from './api';

/** A workflow change whose answer reports what its commit did (`postActions`). */
export type CommitResultAction = 'finish' | 'return' | 'confirm' | 'reject' | 'retry';

export type PostAction = NonNullable<FinishWorkflowResult['postActions']>[number];

/** What the subject's latest such change reported, for its commit note. */
export interface CommitResult {
  readonly action: CommitResultAction;
  readonly postActions: readonly PostAction[];
}

const PREFIX = 'commit-result';

/**
 * The mutation key of a change of `subject` whose answer carries `postActions`: Finish and Return
 * (`useWorkflowCommands`), Confirm, Reject and Retry commit (`useAgentAttemptCommands`). One
 * subject-scoped family, so the Now block reads the latest result whichever control sent it.
 */
export const commitResultKey = (subject: WorkflowSubjectRef, action: CommitResultAction) =>
  ['workflow', PREFIX, subject.specId, subject.taskId ?? null, action] as const;

/** The latest successful change of `subject` that reported its commit; `undefined` when none. */
export function useLatestCommitResult(subject: WorkflowSubjectRef): CommitResult | undefined {
  const results = useMutationState({
    filters: {
      mutationKey: ['workflow', PREFIX, subject.specId, subject.taskId ?? null],
      status: 'success',
    },
    select: (mutation) => ({
      action: mutation.options.mutationKey?.[4] as CommitResultAction,
      postActions:
        (mutation.state.data as { readonly postActions?: readonly PostAction[] } | undefined)
          ?.postActions ?? [],
      at: mutation.state.submittedAt,
    }),
  });
  const latest = results.reduce<(typeof results)[number] | undefined>(
    (found, result) => (found === undefined || result.at >= found.at ? result : found),
    undefined,
  );

  return latest && { action: latest.action, postActions: latest.postActions };
}
