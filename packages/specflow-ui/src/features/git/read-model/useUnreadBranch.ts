import type { BranchRef } from './branchRef';
import { branchUpdateKeys, changeRequestKeys } from './keys';
import { useAwaitedRead } from './ownOperation';

/**
 * A read of the branch, its remote or its pull requests after an operation of this page failed: what
 * waits for it goes on waiting, so the page says so once, whichever read it was.
 */
export function useUnreadBranch(ref: BranchRef): boolean {
  const reads = [
    useAwaitedRead(ref, branchUpdateKeys.status(ref)),
    useAwaitedRead(ref, branchUpdateKeys.remote(ref)),
    useAwaitedRead(ref, changeRequestKeys.list(ref)),
  ];

  return reads.some((read) => read?.state === 'failed');
}
