import { useMemo } from 'react';
import { ofBranch, type BranchRef } from '../../read-model';
import type { BranchCheckout } from '../model/model';
import { inTreeOrder, useSourceFiles } from './sourceFiles';

/**
 * The files of a checkout that are not committed, for every page that counts them. Where its state
 * could not name them all, the list of the Changes viewer does.
 */
export function useCheckoutFiles(
  ref: BranchRef,
  git: {
    readonly state: BranchCheckout | undefined;
    readonly isFetched: boolean;
    readonly isFailed: boolean;
  },
) {
  const checkout = git.state;
  // The list that names every file also says what they hold: it takes the right to read them.
  const isListRead =
    checkout?.canViewWorktree === true &&
    (checkout.incompleteCause !== undefined || (checkout.unnamedFiles ?? 0) > 0);
  const list = useSourceFiles(ref, isListRead ? { kind: 'worktree', ...ofBranch(ref) } : undefined);
  const named = list.files ?? checkout?.files;
  const files = useMemo(() => named && inTreeOrder(named), [named]);

  return {
    /** In the order of every page and dialog that lists them. */
    files,
    /** They are of the list, in place of the ones that the state names. */
    isOfList: list.files !== undefined,
    /** Reads the list again, where there is one. */
    readListAgain: isListRead ? list.readAgain : undefined,
    /** The first read is not there yet. */
    isUnread: !git.isFetched || (isListRead && !list.files && !list.isFailed),
    isFailed:
      git.isFailed ||
      // Git named none of them, and could not say that there are none.
      (checkout?.incompleteCause !== undefined && !list.files && checkout.files.length === 0),
  };
}
