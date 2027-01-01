import type { RepositoryBranchWorktree } from '@nevo/specflow-contracts/specs';
import { useNamedUpdate, type NamedUpdate } from '../../branch-update/useNamedUpdate';
import {
  useClosePullRequest,
  type ClosePullRequest,
} from '../../change-requests/useClosePullRequest';
import { useCreatePullRequest } from '../../change-requests/create/useCreatePullRequest';
import { useNextOfNamedPage } from '../../next-action/useNextAction';
import type { NamedBranch } from '../../read-model';
import { useRemoteActions, type RemoteActions } from '../../remote/useRemoteActions';
import { pageActions } from '../model/actions';
import { modelOf, openPullOf, type ListedBranch } from '../model/model';
import { useComparisonWithHost } from '../reads/useComparisonWithHost';
import { useNamedBranchReads } from '../reads/useRepositoryReads';
import type { BranchPageState } from './branchPageState';
import { usePageNews } from './usePageNews';
import { usePullTotals } from './usePullTotals';

export interface NamedBranchPageState extends BranchPageState {
  readonly checkout: RepositoryBranchWorktree | undefined;
  /** The repository has no branch of this name. */
  readonly isUnknown: boolean;
  readonly namedUpdate: NamedUpdate;
  readonly closePull: ClosePullRequest;
}

/**
 * On the page of the integration branch the pull of the project's local one is the pull of the branch:
 * its row has the button and says what came of it, and the details do not repeat it.
 */
function pulledHere(remote: RemoteActions): RemoteActions {
  const { local } = remote;

  return {
    ...remote,
    pull: () => local?.onPull?.(),
    pullNotice: local?.notice,
    running: remote.running ?? (local?.isPulling ? 'pull' : undefined),
    local: local && { ...local, onPull: undefined, notice: undefined, isPulling: false },
  };
}

/** One owner of everything the page of a branch by its name reads and does. */
export function useNamedBranchPage(
  ref: NamedBranch,
  listed: ListedBranch,
  { onOpenPullRequest }: { readonly onOpenPullRequest: (number: number) => void },
): NamedBranchPageState {
  const read = useNamedBranchReads(ref, listed);
  useComparisonWithHost(read.reads);
  const model = modelOf(read.reads);
  const namedUpdate = useNamedUpdate(ref);
  const own = useRemoteActions(ref, { isPaused: namedUpdate.dialog.isOpen });
  const remote = own && model.isIntegration ? pulledHere(own) : own;
  const creation = useCreatePullRequest(ref, { onOpenPullRequest });
  const closePull = useClosePullRequest(ref, {
    pull: openPullOf(model),
    provider: read.reads.requests?.provider,
    target: model.target ?? '',
  });
  const actions = pageActions(model, read.reads, {
    running: remote?.running ?? (namedUpdate.isRunning ? 'update' : undefined),
    waiting: read.waiting,
    isOld: read.isOld,
  });
  const { next, isHeld } = useNextOfNamedPage(ref, read, { model, states: actions.states });

  return {
    ...read,
    model,
    actions,
    next,
    isNextHeld: isHeld,
    after: usePageNews(model, read, remote),
    pullTotals: usePullTotals(model),
    remote,
    creation,
    namedUpdate,
    closePull,
    run: {
      push: () => remote?.push(),
      pull: () => remote?.pull(),
      update: () => {
        // What it would merge is fetched first.
        remote?.fetch.run?.();
        namedUpdate.dialog.open();
      },
      create: creation.open,
    },
  };
}
