import type { CheckoutGitState, CheckoutWaitReason } from '@nevo/specflow-contracts/documents';
import type { TFunction } from 'i18next';
import { checkoutWaitOf } from '../read-model';
import { commitReason } from './AttemptCommit';

/** The code of a commit that left files out because they hold other uncommitted changes too. */
const HELD = 'COMMIT_HELD';

/**
 * What waits while a decision is said. With automatic commits its files stay SpecFlow's to commit although
 * Git refuses it, alone or beside those of another Specification.
 */
const SAID_DURING: ReadonlySet<CheckoutWaitReason> = new Set([
  'uncommitted-files',
  'document-save-pending',
  'other-specification',
]);

/**
 * The owner's own Confirm or Reject is not committed, also after SpecFlow tried it: what is said instead
 * of the general request to commit, and why behind an (i). `undefined` while there is none, or while
 * something else keeps its commit waiting.
 */
export function uncommittedDecision(
  t: TFunction,
  state: Extract<CheckoutGitState, { git: 'on' }>,
): { readonly text: string; readonly hint: string } | undefined {
  const [decided, ...others] = state.uncommittedDecisions ?? [];
  const wait = checkoutWaitOf(state);
  if (decided === undefined || wait === undefined || !SAID_DURING.has(wait)) {
    return undefined;
  }

  // Only the owner ends a held one, so it is the one explained.
  const { code } = others.find((other) => other.code === HELD) ?? decided;
  const about = others.length > 0 ? 'several' : decided.decision;
  if (code === HELD) {
    return {
      text: t(`git.repository.decisionHeld.${about}`),
      hint: t('git.repository.decisionHeld.hint'),
    };
  }

  const text = t(`git.repository.decisionFailed.${about}`);
  if (code === 'COMMIT_BLOCKED') {
    return { text, hint: t('git.repository.decisionFailed.blockedHint') };
  }

  // The reason for a changed file speaks of the agent's files, and these are the decision's.
  const reason = commitReason(t, code === 'MANUAL_COMMIT_CONFLICT' ? '' : code);

  return {
    text,
    hint: `${t('workflowExecution.attemptCommit.cause', { reason })}. ${t('git.repository.decisionFailed.hint')}`,
  };
}
