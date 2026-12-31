import { message } from '../../../../i18n/message';
import type { RepositoryBranchWorktree } from '@nevo/specflow-contracts/specs';
import { gitOperationKey, type NamedBranch } from '../../read-model';
import { useBranchFetch } from '../../remote/useBranchFetch';
import type { PageCause } from '../model/actions';
import { modelOf, type BranchReads, type ListedBranch } from '../model/model';
import { useComparisonWithHost } from '../reads/useComparisonWithHost';
import { useNamedBranchReads } from '../reads/useRepositoryReads';
import type { BranchPageState } from './branchPageState';
import type { AfterOperation } from './usePageNews';
import { usePullTotals } from './usePullTotals';

const NOTHING_DONE: AfterOperation = {
  news: undefined,
  outdated: new Set(),
  pushed: undefined,
};

/** An unfinished operation of Git in the folder of the branch: until it ends, HEAD is not the branch. */
function causeOf({ git, status }: BranchReads): PageCause | undefined {
  const isHeld =
    status?.kind === 'preview' &&
    status.preview.blockers.some(({ kind }) => kind === 'git-operation-in-progress');

  return git?.operation || isHeld
    ? {
        kind: 'operation',
        text: message('git.page.cause.operation-alone', {
          operation: message(gitOperationKey(git?.operation)),
        }),
      }
    : undefined;
}

export interface NamedBranchPageState extends BranchPageState {
  readonly checkout: RepositoryBranchWorktree | undefined;
  /** The repository has no branch of this name. */
  readonly isUnknown: boolean;
}

/** One owner of everything the page of a branch by its name reads. */
export function useNamedBranchPage(ref: NamedBranch, listed: ListedBranch): NamedBranchPageState {
  const read = useNamedBranchReads(ref, listed);
  useComparisonWithHost(read.reads);
  const model = modelOf(read.reads);

  return {
    ...read,
    model,
    actions: { cause: causeOf(read.reads), states: {}, mayMerge: false },
    after: NOTHING_DONE,
    pullTotals: usePullTotals(model),
    remote: useBranchFetch(ref),
  };
}
