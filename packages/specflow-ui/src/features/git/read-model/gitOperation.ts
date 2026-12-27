import type {
  CheckoutGitState,
  GitOperation,
  GitOperationKind,
} from '@nevo/specflow-contracts/documents';
import { useCheckoutGitState } from './useCheckoutGitState';

type On = Extract<CheckoutGitState, { git: 'on' }>;

/** What waits in a checkout, as the Git state names it (`waits`). */
export type CheckoutAction = keyof On['waits'];

/** The one text of an unfinished Git operation ("Rebase in progress"), wherever it holds something. */
export const gitOperationKey = (operation: Partial<GitOperation> | undefined) =>
  `git.operation.${operation?.kind ?? 'other'}` as const;

/**
 * The Git operation `action` waits for, as the Engine decided it: `waits` is the only rule, and no
 * component derives it from the kind of the operation.
 */
export function gitOperationHolding(
  state: Pick<On, 'waits' | 'operation'> | undefined,
  action: CheckoutAction,
): { readonly kind: GitOperationKind } | undefined {
  return state?.waits[action] === 'git-operation-in-progress'
    ? (state.operation ?? { kind: 'other' })
    : undefined;
}

/**
 * {@link gitOperationHolding} of the Specification's checkout; undefined while it is not known. It
 * reads on an interval only while an operation is unfinished, and nothing when not `enabled`.
 */
export function useGitOperationHolding(
  specId: string,
  action: CheckoutAction,
  { enabled = true }: { readonly enabled?: boolean } = {},
) {
  const { state } = useCheckoutGitState(specId, { onlyDuringOperation: true, enabled });

  return enabled ? gitOperationHolding(state, action) : undefined;
}
