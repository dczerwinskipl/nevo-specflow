import { useEffect, useState } from 'react';
import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { useBranchUpdateStatus } from '../branch-update/queries';
import type { RepositoryWorkingTree } from './RepositoryView';

/**
 * The working tree from the checkout's Git state, where no open branch update is known
 * (`useMergeWorkingTree`). A merge there was started in Git only when the status says that SpecFlow
 * has no update open. That is read again once the merge appears: a status read before it does not
 * know an update started in another tab or the CLI.
 */
export function useCheckoutWorkingTree(
  specId: string,
  git: Extract<CheckoutGitState, { git: 'on' }> | undefined,
  status: Pick<ReturnType<typeof useBranchUpdateStatus>, 'data' | 'isSuccess' | 'refetch'>,
): RepositoryWorkingTree | undefined {
  const merging = git?.merging === true;
  const { refetch } = status;
  const [readSinceMerge, setReadSinceMerge] = useState(false);
  useEffect(() => {
    if (!merging) {
      return undefined;
    }

    let current = true;
    void refetch().then(() => {
      if (current) {
        setReadSinceMerge(true);
      }
    });

    return () => {
      current = false;
      setReadSinceMerge(false);
    };
  }, [merging, refetch, specId]);

  if (git === undefined) {
    return undefined;
  }

  const startedInGit =
    merging && readSinceMerge && status.isSuccess && status.data?.kind === 'preview';

  return {
    state: merging ? 'merge' : git.files.length > 0 || git.incomplete ? 'dirty' : 'clean',
    count: git.files.length,
    ...(startedInGit ? { startedInGit: true } : {}),
    ...(git.incomplete ? { incomplete: true } : {}),
  };
}
