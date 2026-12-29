import { branchUpdateKeys, changeRequestKeys } from './keys';
import { useAwaitedRead } from './ownOperation';

/**
 * A read of the branch, its remote or its pull requests after an operation of this page failed: what
 * waits for it goes on waiting, so the page says so once, whichever read it was.
 */
export function useUnreadBranch(specId: string): boolean {
  const reads = [
    useAwaitedRead(specId, branchUpdateKeys.status(specId)),
    useAwaitedRead(specId, branchUpdateKeys.remote(specId)),
    useAwaitedRead(specId, changeRequestKeys.list(specId)),
  ];

  return reads.some((read) => read?.state === 'failed');
}
