import type { SpecFlowEngine } from '../../application';
import { GitCapabilityError } from '../../git/errors';
import { executeGitMutation } from '../../git/mutation';
import type { GitCommandResult } from '../../git/process';
import { FilesInTheWayError } from '../../version-control/git/checked-out-branch';
import { CHECKOUT_CHANGED } from '../../version-control/git/integration';
import {
  isGitLockFileHeld,
  REF_LOCK_CONTENDED,
  retryOnGitLockContention,
} from '../../version-control/git/ref-locks';
import { statusEntries } from '../branch-update';
import type { ClaimSelf } from '../durable';
import { gitWorkIn, isHeld, type Checkout } from './checkout';

/** Why a branch is not moved with the files of its checkout. Nothing was lost. */
export type CheckoutObstacle =
  /** An agent, another SpecFlow operation or another Git process uses the checkout or the branch. */
  | { readonly reason: 'busy' }
  /** A merge, a rebase or the like is not finished there. */
  | { readonly reason: 'unfinished-operation' }
  | { readonly reason: 'dirty'; readonly paths: readonly string[] }
  /** See `FastForward`. */
  | {
      readonly reason: 'ignored-file-in-the-way';
      readonly paths: readonly string[];
      readonly count: number;
    }
  /** The branch or the checkout changed during the call. */
  | { readonly reason: 'changed-meanwhile' };

/** Who or what works in the checkout; `undefined`: nobody and nothing. `self`: whose claim is no use. */
export async function useOf(
  engine: SpecFlowEngine,
  { root, resources }: Checkout,
  self?: ClaimSelf,
): Promise<CheckoutObstacle | undefined> {
  if (await isHeld(engine, resources, self)) {
    return { reason: 'busy' };
  }

  const { isUnfinished, isIndexLocked } = await gitWorkIn(root);
  if (isUnfinished) {
    return { reason: 'unfinished-operation' };
  }

  return isIndexLocked ? { reason: 'busy' } : undefined;
}

export async function uncommittedIn(
  root: string,
): Promise<Extract<CheckoutObstacle, { readonly reason: 'dirty' }> | undefined> {
  const changed = await statusEntries(root);

  return changed.length === 0
    ? undefined
    : { reason: 'dirty', paths: changed.map(({ path }) => path) };
}

/** What stopped `move`: a refusal of Git that changed nothing, or `false` from it. `undefined`: done. */
export async function obstacleTo(
  move: () => Promise<boolean>,
): Promise<CheckoutObstacle | undefined> {
  try {
    return (await move()) ? undefined : { reason: 'changed-meanwhile' };
  } catch (error) {
    if (error instanceof FilesInTheWayError) {
      const { paths, count } = error;

      return { reason: 'ignored-file-in-the-way', paths, count };
    }

    const reason = error instanceof GitCapabilityError ? error.reason : undefined;
    if (reason === REF_LOCK_CONTENDED) {
      return { reason: 'busy' };
    }

    if (reason === CHECKOUT_CHANGED) {
      return { reason: 'changed-meanwhile' };
    }

    throw error;
  }
}

/** Moves a branch that is checked out nowhere, when it is still at `from`. */
export const moveBranchRef = (
  home: string,
  { branch, from, to }: { readonly branch: string; readonly from: string; readonly to: string },
  reflog: string,
): Promise<GitCommandResult> =>
  retryOnGitLockContention(
    () =>
      executeGitMutation(home, ['update-ref', '-m', reflog, 'refs/heads/' + branch, to, from], {
        outlivesSpecFlow: true,
      }),
    { isContention: isGitLockFileHeld },
  );
