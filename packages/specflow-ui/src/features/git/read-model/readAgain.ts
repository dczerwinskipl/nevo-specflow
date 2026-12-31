import type { QueryClient } from '@tanstack/react-query';
import type { BranchRef } from './branchRef';
import {
  branchUpdateKeys,
  changedFilesKey,
  changeRequestKeys,
  checkoutGitKey,
  UNCOMMITTED,
} from './keys';

/**
 * What follows from the state of the checkout: the branch, and whether a new pull request can be
 * created. Done when the branch was read; nobody waits for the list of pull requests, whose read can
 * wait for the host. The Runtime repeats the host's answer for 15 seconds, also to this read, unless a
 * push, another write to the host or a fetch that moved the integration branch ended it.
 */
export async function readBranchAgain(queryClient: QueryClient, ref: BranchRef): Promise<void> {
  void queryClient.invalidateQueries({ queryKey: changeRequestKeys.list(ref) });
  await queryClient.invalidateQueries({ queryKey: branchUpdateKeys.all(ref) });
}

/** The files on the disk changed: an open diff of them does not stay old. */
export const readUncommittedAgain = (queryClient: QueryClient, ref: BranchRef): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: changedFilesKey(ref, UNCOMMITTED) });

/**
 * After every action that may have changed the branch, its commits, the files of the checkout or what
 * was fetched, whatever its answer.
 */
export async function readCheckoutAgain(queryClient: QueryClient, ref: BranchRef): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: checkoutGitKey(ref) }),
    readUncommittedAgain(queryClient, ref),
    readBranchAgain(queryClient, ref),
  ]);
}

/** All that is read of the branch: for another page of it than the one that changed it. */
export async function readWholeBranchAgain(
  queryClient: QueryClient,
  ref: BranchRef,
): Promise<void> {
  await Promise.all([
    readCheckoutAgain(queryClient, ref),
    queryClient.invalidateQueries({ queryKey: changeRequestKeys.allDetails(ref) }),
  ]);
}

/** Something changed at the host alone: what is on the screen is read again; done when it was. */
export async function readChangeRequestsAgain(
  queryClient: QueryClient,
  ref: BranchRef,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: changeRequestKeys.all(ref) }),
    queryClient.invalidateQueries({ queryKey: changeRequestKeys.listed }),
  ]);
}

/** Both, for what may have changed the host too, or found out that it did. */
export async function readCheckoutAndHostAgain(
  queryClient: QueryClient,
  ref: BranchRef,
): Promise<void> {
  await Promise.all([
    readChangeRequestsAgain(queryClient, ref),
    queryClient.invalidateQueries({ queryKey: checkoutGitKey(ref) }),
    queryClient.invalidateQueries({ queryKey: branchUpdateKeys.all(ref) }),
  ]);
}
