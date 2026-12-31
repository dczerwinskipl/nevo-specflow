import type { BranchUpdate } from '../../branch-update/useBranchUpdate';
import type { CreatePullRequest } from '../../change-requests/create/useCreatePullRequest';
import type { NextAction } from '../../next-action/action';
import type { RemoteActions } from '../../remote/useRemoteActions';
import type { UpstreamMerge } from '../../remote/useUpstreamMerge';
import type { useMergeDiff } from '../merge/useMergeDiff';
import type { ActionId, PageActions } from '../model/actions';
import type { BranchModel, BranchReads, RepositoryReads } from '../model/model';
import type { MergeFile } from '../model/review';
import type { useSourceFiles } from '../reads/sourceFiles';
import type { PageReads } from '../reads/useRepositoryReads';
import type { AfterOperation } from './usePageNews';

/** Where the page leads to. */
export interface RepositoryLinks {
  readonly onOpenSession: (sessionId: string) => void;
  readonly onOpenDocuments: () => void;
  /** The Overview, where the Specification is closed. */
  readonly onOpenOverview: () => void;
  readonly onOpenPullRequest: (number: number) => void;
}

export type PullTotals = NonNullable<ReturnType<typeof useSourceFiles>['totals']>;

/** What the page of a branch shows, whoever made the branch. */
export interface ShownBranch extends Omit<PageReads<BranchReads>, 'reads'> {
  readonly reads: Omit<BranchReads, 'ref'> & Pick<RepositoryReads, 'close'>;
  readonly model: BranchModel;
  readonly actions: PageActions;
  readonly after: AfterOperation;
  /** Of what the open pull request changes; `undefined`: it cannot be read here. */
  readonly pullTotals: PullTotals | 'reading' | undefined;
  readonly remote:
    (Pick<RemoteActions, 'state' | 'fetch' | 'local'> & Partial<RemoteActions>) | undefined;
}

/** What can be done with the branch, and what follows from it. */
export interface BranchCommands {
  /** The same as in Now (`nextAction`); `isHeld`: of before a read that is on its way. */
  readonly next: NextAction;
  readonly isNextHeld: boolean;
  /** Now offers the Close: before that the work goes on, even with all of it integrated. */
  readonly isWorkFinished: boolean;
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

/** What the parts of the page get. Without the commands a part only shows what there is. */
export type BranchPageState = ShownBranch & Partial<Omit<BranchCommands, 'remote'>>;
