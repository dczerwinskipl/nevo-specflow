import { useEffect, useEffectEvent, useState } from 'react';
import type { ResolverSessionOption } from '../../branch-update/ResolveWithAgentDialog';
import { useBranchUpdate } from '../../branch-update/useBranchUpdate';
import { useCreatePullRequest } from '../../change-requests/create/useCreatePullRequest';
import { useIsWorkFinished, useNextOfPage } from '../../next-action/useNextAction';
import { useRemoteActions } from '../../remote/useRemoteActions';
import { useUpstreamMerge } from '../../remote/useUpstreamMerge';
import type { Selection } from '../address';
import { useMergeDiff } from '../merge/useMergeDiff';
import { pageActions, withClosing } from '../model/actions';
import { modelOf, type RepositoryModel } from '../model/model';
import { firstOfMerge, reviewFiles } from '../model/review';
import { useComparisonWithHost } from '../reads/useComparisonWithHost';
import { useRepositoryReads, type PageReads } from '../reads/useRepositoryReads';
import type {
  BranchCommands,
  RepositoryLinks,
  ShownBranch,
  SpecificationCommands,
} from './branchPageState';
import { usePageNews } from './usePageNews';
import { usePullTotals } from './usePullTotals';

/** An operation another page asked for; answered once, whether or not it could start. */
export interface AskedOperation {
  readonly operation: 'update' | 'create' | undefined;
  readonly onAnswered: () => void;
}

/** Of a Specification: its branch, and everything that can be done with it. */
export interface RepositoryPageState
  extends PageReads, Omit<ShownBranch, 'reads'>, BranchCommands, SpecificationCommands {
  readonly specId: string;
  readonly model: RepositoryModel;
}

/** One owner of everything the Repository page reads and does. */
export function useRepositoryPage(
  specId: string,
  {
    sessions,
    links,
    asked,
    onShow,
  }: {
    readonly sessions: readonly ResolverSessionOption[];
    readonly links: RepositoryLinks;
    readonly asked: AskedOperation;
    readonly onShow: (selection: Selection) => void;
  },
): RepositoryPageState {
  const read = useRepositoryReads(specId);
  useComparisonWithHost(read.reads);
  const model = modelOf(read.reads);
  const [isUpdateAsked, setUpdateAsked] = useState(false);
  const [isCommitting, setCommitting] = useState(false);
  const upstream = useUpstreamMerge(specId);
  const remote = useRemoteActions(specId, { isPaused: isUpdateAsked || upstream.isOpen });
  const update = useBranchUpdate(specId, {
    sessions,
    links: { ...links, onViewChanges: () => onShow({ show: 'uncommitted' }) },
    canStillFindMore: read.reads.remote === undefined || remote?.fetch.isRefreshing === true,
    onAsk: () => remote?.fetch.run?.(),
    onDialogChange: setUpdateAsked,
    updateRequested: asked.operation === 'update',
    onUpdateAnswered: asked.onAnswered,
  });
  const { status } = read.reads;
  const ofStatus = model.merge && status?.kind === 'operation' ? status.readiness : undefined;
  const mergeDiff = useMergeDiff(
    specId,
    ofStatus && { ofStatus, confirmed: update.confirmed ?? ofStatus },
    {
      canRead: read.unread.has('files') ? undefined : model.canViewWorktree,
      readMerge: update.actions.onReadAgain,
    },
  );
  const creation = useCreatePullRequest(specId, { onOpenPullRequest: links.onOpenPullRequest });
  const isCreateAsked = asked.operation === 'create';
  const create = useEffectEvent(() => {
    creation.open();
    asked.onAnswered();
  });
  useEffect(() => {
    if (isCreateAsked) {
      create();
    }
  }, [isCreateAsked]);

  const actions = pageActions(
    model,
    read.reads,
    {
      running:
        remote?.running ??
        (upstream.isRunning
          ? 'pull'
          : update.isRunning || update.view?.kind === 'working'
            ? 'update'
            : undefined),
      waiting: read.waiting,
      isOld: read.isOld,
    },
    upstream,
  );
  const { next, isHeld: isNextHeld } = useNextOfPage(specId, read, {
    model,
    states: actions.states,
  });
  const isWorkFinished = useIsWorkFinished(specId);

  return {
    ...read,
    specId,
    model,
    actions: withClosing(actions, next),
    next,
    isNextHeld,
    isWorkFinished,
    after: usePageNews(model, read, remote, update),
    pullTotals: usePullTotals(model),
    remote,
    upstream,
    update,
    mergeDiff,
    firstOfMerge:
      model.merge && update.view?.kind === 'merge'
        ? firstOfMerge(reviewFiles(model.merge, update.view))
        : undefined,
    creation,
    links,
    isCommitting,
    setCommitting,
    run: {
      commit: () => setCommitting(true),
      push: () => remote?.push(),
      pull: () => {
        if (upstream.isDiverged) {
          remote?.fetch.run?.();
          upstream.ask();
        } else {
          remote?.pull();
        }
      },
      update: update.onUpdate,
      create: creation.open,
    },
  };
}
