import { useEffect, useEffectEvent, useState } from 'react';
import type { ResolverSessionOption } from '../../branch-update/ResolveWithAgentDialog';
import { useBranchUpdate, type BranchUpdate } from '../../branch-update/useBranchUpdate';
import {
  useCreatePullRequest,
  type CreatePullRequest,
} from '../../change-requests/create/useCreatePullRequest';
import type { NextAction } from '../../next-action/action';
import { useIsWorkFinished, useNextOfPage } from '../../next-action/useNextAction';
import { useRemoteActions, type RemoteActions } from '../../remote/useRemoteActions';
import { useUpstreamMerge, type UpstreamMerge } from '../../remote/useUpstreamMerge';
import type { Selection } from '../address';
import { useMergeDiff } from '../merge/useMergeDiff';
import { pageActions, type ActionId, type PageActions } from '../model/actions';
import {
  modelOf,
  openPullOf,
  type BranchModel,
  type RepositoryModel,
  type RepositoryReads,
} from '../model/model';
import { firstOfMerge, reviewFiles, type MergeFile } from '../model/review';
import { useComparisonWithHost } from '../reads/useComparisonWithHost';
import { useSourceFiles } from '../reads/sourceFiles';
import { useRepositoryReads, type PageReads } from '../reads/useRepositoryReads';
import { usePageNews, type AfterOperation } from './usePageNews';

/** Where the page leads to. */
export interface RepositoryLinks {
  readonly onOpenSession: (sessionId: string) => void;
  readonly onOpenDocuments: () => void;
  /** The Overview, where the Specification is closed. */
  readonly onOpenOverview: () => void;
  readonly onOpenPullRequest: (number: number) => void;
}

export type PullTotals = NonNullable<ReturnType<typeof useSourceFiles>['totals']>;

/** An operation another page asked for; answered once, whether or not it could start. */
export interface AskedOperation {
  readonly operation: 'update' | 'create' | undefined;
  readonly onAnswered: () => void;
}

export interface RepositoryPageState extends PageReads {
  readonly specId: string;
  readonly model: RepositoryModel;
  readonly actions: PageActions;
  /** The same as in Now (`nextAction`); `isHeld`: of before a read that is on its way. */
  readonly next: NextAction;
  readonly isNextHeld: boolean;
  /** Now offers the Close: before that the work goes on, even with all of it integrated. */
  readonly isWorkFinished: boolean;
  readonly after: AfterOperation;
  /** Of what the open pull request changes; `undefined`: it cannot be read here. */
  readonly pullTotals: PullTotals | 'reading' | undefined;
  readonly remote: RemoteActions | undefined;
  readonly upstream: UpstreamMerge;
  readonly update: BranchUpdate;
  /** Of a merge that waits: whether the changes beside the page are the files as they are now. */
  readonly mergeDiff: ReturnType<typeof useMergeDiff>;
  /** Of an open merge, the file that needs somebody first. */
  readonly firstOfMerge: MergeFile | undefined;
  readonly creation: CreatePullRequest;
  readonly links: RepositoryLinks;
  readonly isCommitting: boolean;
  readonly setCommitting: (isCommitting: boolean) => void;
  /** What the button of each section or row does. */
  readonly run: Readonly<Record<ActionId, () => void>>;
}

/** What the parts of the page need: a branch and what can be done with it, of no Specification. */
export type BranchPageState = Omit<RepositoryPageState, 'specId' | 'model' | 'reads'> & {
  readonly model: BranchModel;
  readonly reads: Omit<RepositoryReads, 'specId'>;
};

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
  const range = model.canView ? openPullOf(model)?.range : undefined;
  // The changes beside the page read the same, so both show the same numbers.
  const pullFiles = useSourceFiles(
    specId,
    range && { kind: 'range', specId, base: range.base, head: range.head },
  );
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
    actions,
    next,
    isNextHeld,
    isWorkFinished,
    after: usePageNews(specId, model, read, remote, update),
    pullTotals: pullFiles.totals ?? (range && !pullFiles.isFailed ? 'reading' : undefined),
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
