import {
  OWNER_COMMIT_WAIT_REASONS,
  type CheckoutGitState,
  type CheckoutWaitReason,
} from '@nevo/specflow-contracts/documents';

type On = Extract<CheckoutGitState, { git: 'on' }>;

/**
 * The one reason the screens speak about, as the Engine names it: what keeps the owner's commit
 * waiting first, because nothing is asked of the owner meanwhile. `undefined`: nothing waits.
 */
export const checkoutWaitOf = ({ waits }: Pick<On, 'waits'>): CheckoutWaitReason | undefined =>
  waits.commit ?? waits.confirm ?? waits.runWithAgent ?? waits.close;

/** Whether the owner is asked to commit: something waits that only their commit ends. */
export function isCommitAsked(state: Pick<On, 'waits'>): boolean {
  const wait = checkoutWaitOf(state);

  return OWNER_COMMIT_WAIT_REASONS.some((reason) => reason === wait);
}

/** An agent can still change the files, and commits them itself. */
export const isAgentWorking = (state: Partial<Pick<On, 'holder' | 'waits'>> | undefined): boolean =>
  state?.waits?.commit === 'agent-working' || state?.holder === 'agent';
