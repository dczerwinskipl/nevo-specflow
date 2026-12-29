import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { TFunction } from 'i18next';
import { checkoutWaitOf } from '../read-model';
import { commitReason } from './AttemptCommit';

/**
 * The commit of the owner's own Confirm or Reject failed, also when SpecFlow tried it again: what is
 * said instead of the general request to commit, and why behind an (i). `undefined` while there is none,
 * or while something else keeps the owner's commit waiting.
 */
export function failedDecisionCommit(
  t: TFunction,
  state: Extract<CheckoutGitState, { git: 'on' }>,
): { readonly text: string; readonly hint: string } | undefined {
  const [decided, ...others] = state.uncommittedDecisions ?? [];
  if (decided === undefined || checkoutWaitOf(state) !== 'uncommitted-files') {
    return undefined;
  }

  // The reason for a changed file speaks of the agent's files, and these are the decision's.
  const reason = commitReason(t, decided.code === 'MANUAL_COMMIT_CONFLICT' ? '' : decided.code);

  return {
    text: t(`git.repository.decisionFailed.${others.length > 0 ? 'several' : decided.decision}`),
    hint: `${t('workflowExecution.attemptCommit.cause', { reason })}. ${t('git.repository.decisionFailed.hint')}`,
  };
}
