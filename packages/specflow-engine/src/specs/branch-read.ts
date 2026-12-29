import { askGitOnce } from '../git/ask-once';
import { runReadRequest } from '../project/request-verification-memo';

/**
 * One read of a Specification's branch for the screen, also when it is put together from several (the
 * status and the merged change requests): the checkout is verified from disk, as for every read, and
 * Git is asked each question once. The next read starts anew. Never for an operation: it proves the
 * checkout with Git and reads what it decides by itself.
 */
export function runBranchRead<T>(work: () => Promise<T>): Promise<T> {
  return runReadRequest(() => askGitOnce(work));
}
