import type { CheckoutFile, CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type {
  BranchComparison,
  BranchRemoteState,
  BranchUpdatePreview,
  BranchUpdateStatusView,
  ChangeRequest,
  ContinueReadiness,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { ofBranch, type BranchRef } from '../../read-model';
import type { ChangedFile } from '../../changes/api';
import type { RowFile } from '../../changes/list/listModel';
import type { BranchCommit, BranchCommitPage, BranchCommitRange } from '../../branch-update/api';
import type { BranchStatus } from '../../branch-update/queries';
import { conflictFiles } from '../../branch-update/branchUpdateView';
import { sourceName, targetName } from '../../branch-update/source';
import type { ConflictFile } from '../../branch-update/statusView';
import type { RemoteState } from '../../remote/remoteView';
import type { Selection } from '../address';

export type GitOn = Extract<CheckoutGitState, { git: 'on' }>;
/**
 * What the page reads of the folder that a branch is checked out in. A branch by its name has no
 * `waits`, `canCommit` and `holder`: nothing is committed or closed from its page.
 */
export type BranchCheckout = Pick<GitOn, 'files'> &
  Partial<Pick<GitOn, 'branch' | 'head' | 'operation' | 'canViewWorktree' | 'incompleteCause'>> &
  Partial<Pick<GitOn, 'waits' | 'canCommit' | 'holder'>> & {
    /** How many files are not committed there, where `files` does not name them. */
    readonly unnamedFiles?: number | undefined;
    /** A worktree that SpecFlow does not know: it changes no files there. */
    readonly isForeign?: boolean | undefined;
  };

/** What the project's list of branches says of one, which its own reads do not. */
export interface ListedBranch {
  /** The one that the others are merged into: there is nothing to compare it with. */
  readonly isIntegration: boolean;
}

export type PullRequestList = Extract<SpecChangeRequests, { status: 'available' }>;

/** What an update would bring; of a branch by its name without what an update of it needs. */
export type BranchPreview = Extract<BranchStatus, { kind: 'preview' }>['preview'];

/** A list of commits: how many there are, and the first of them. */
export interface Commits {
  readonly range: BranchCommitRange;
  readonly total: number;
  readonly first: readonly BranchCommit[];
}

/** A changed file of any list; `status` as the checkout or a comparison says it. */
export interface PageFile extends RowFile {
  readonly kind?: CheckoutFile['kind'] | ChangedFile['kind'];
}

/**
 * What the page reads of a branch; `undefined`: not read, or there is nothing to read it from. Of a
 * branch by its name too.
 */
export interface BranchReads {
  readonly ref: BranchRef;
  readonly git: BranchCheckout | undefined;
  /** Why there is no folder with files of the branch; absent: there is one. */
  readonly noFolder?: 'not-checked-out' | 'missing' | undefined;
  /** Only of a branch by its name. */
  readonly listed?: ListedBranch | undefined;
  /** The last read of the checkout names its files, or says that there is no Git to name them. */
  readonly areFilesRead: boolean;
  /** Every uncommitted file, where the state of the checkout does not name them all. */
  readonly worktree: readonly PageFile[] | undefined;
  readonly status: BranchStatus | undefined;
  readonly remote: BranchRemoteState | undefined;
  /** The last read of the branch against its remote answered. */
  readonly isRemoteRead: boolean;
  readonly comparison: BranchComparison | undefined;
  /** The comparison is being read for the first time, or again for other commits. */
  readonly isComparing: boolean;
  readonly requests: SpecChangeRequests | undefined;
  /** The last read of them answered, also that there is nobody to ask. */
  readonly arePullsRead: boolean;
  /** The commits an update brings in; read only when there are some. */
  readonly incoming: BranchCommitPage | undefined;
  /** The commits of the branch, where no other read has them: without a remote, and during a merge. */
  readonly own: BranchCommitPage | undefined;
}

/** What the page reads of a Specification: its branch, and how it is closed. */
export interface RepositoryReads extends BranchReads {
  /** The id of the Specification. */
  readonly ref: string;
  readonly git: GitOn | undefined;
  readonly status: BranchUpdateStatusView | undefined;
  /**
   * The Specification is being closed, or is closed: its branch is only shown. `stopped`: it waits
   * for somebody.
   */
  readonly close?: 'going-on' | 'stopped' | 'done' | undefined;
}

/** What the actions of a page follow from, whoever made the branch. */
export type ActionReads = BranchReads & Pick<RepositoryReads, 'close'>;

/**
 * A branch, its target, its lists and its pull requests, in one shape for every state of the reads.
 * It belongs to no Specification: the parts of the page that show it do not ask for one.
 */
export interface BranchModel {
  /** Whose branch it is: what its reads and the changes of it are named by. */
  readonly ref: BranchRef;
  /** Whether this person may open changes. Without it the files and commits are names. */
  readonly canView: boolean;
  /** Whether they may also read what the uncommitted files hold, which is a right of its own. */
  readonly canViewWorktree: boolean;
  readonly branch: string | undefined;
  readonly head: string | undefined;
  /** It is the integration branch, read by its name: it has no target. */
  readonly isIntegration: boolean;
  /** There is a folder where its files can be changed. */
  readonly hasFolder: boolean;
  /** The integration branch: `main`, and as it was read: `origin/main`. */
  readonly target: string | undefined;
  readonly targetRef: string | undefined;
  readonly tip: string | undefined;
  readonly mergeBase: string | undefined;
  /** The name of the remote. */
  readonly remote: string | undefined;
  /**
   * The commit the remote has the branch at, as of the last fetch or push; `undefined` when the
   * remote does not have the branch, or nobody could say.
   */
  readonly published: string | undefined;
  /** Every commit of the branch is on its own branch of the remote. Unknown is not pushed. */
  readonly isPushed: boolean;
  /** Without it `files` can be of before, or empty although there are some. */
  readonly areFilesKnown: boolean;
  /** Without it nobody knows what is pushed. */
  readonly isRemoteKnown: boolean;
  /** The uncommitted files that wait for a commit of their own. */
  readonly files: readonly PageFile[];
  /** How many they are, also where `files` cannot name them. */
  readonly fileCount: number;
  /** The ones an open update holds: what it merged, and what was changed since. */
  readonly held: readonly PageFile[];
  /**
   * An unfinished Git operation, of whoever started it. `lost`: SpecFlow does not know how its update
   * ended, so the files it holds are uncommitted ones like any other.
   */
  readonly operation: 'open' | 'lost' | undefined;
  readonly unpushed: Commits;
  readonly origin: Commits;
  readonly incoming: Commits;
  /** The branch against its own one on the remote, as it was read: what a pull request leaves out. */
  readonly remoteBranch: RemoteState['branch'];
  /** The commits the integration branch does not have in its history, and how many there are. */
  readonly history: Commits;
  readonly ahead: number;
  readonly preview: BranchPreview | undefined;
  readonly merge: OpenMerge | undefined;
  /** Files an update would stop at, as Git found them out. */
  readonly willConflict: readonly string[];
  /** Files changed on both sides, where Git does not say which of them conflict. */
  readonly bothSides: { readonly count: number; readonly paths: readonly string[] };
  readonly comparison: BranchComparison | undefined;
  readonly pulls: readonly ChangeRequest[];
  /** Whether somebody could say what of the branch was merged; without it `pulls` is empty. */
  readonly arePullsKnown: boolean;
  readonly arePullsRead: boolean;
  /** Where SpecFlow asks for no pull requests: `none`, there is no remote; `other`, not GitHub. */
  readonly pullHost: 'none' | 'other' | undefined;
}

/** The branch of a Specification, whose reads and addresses are named by its id. */
export interface RepositoryModel extends BranchModel {
  readonly ref: string;
  readonly preview: BranchUpdatePreview | undefined;
}

/** Whether what stands in the page opens; otherwise its row only names it. */
export function canOpen(
  { canView, canViewWorktree, merge }: BranchModel,
  { show }: Pick<Selection, 'show'>,
): boolean {
  switch (show) {
    case 'history':
      return true;
    case 'uncommitted':
    case 'outside':
      return canViewWorktree;
    // Before the update it is a comparison of commits, and after it the files on the disk.
    case 'conflict':
      return merge ? canViewWorktree : canView;
    default:
      return canView;
  }
}

/** An update that stopped on conflicts. */
export interface OpenMerge {
  readonly operationId: string;
  /** What is merged, as the page calls it: "main", and a branch of the remote by its whole name. */
  readonly target: string;
  /** What needs the owner first. */
  readonly conflicts: readonly ConflictFile[];
  readonly outside: readonly OutsideFile[];
  /** Whether this person may answer for it. */
  readonly canAnswer: boolean;
}

/** Changed outside the conflicts since the merge stopped. */
export type OutsideFile = ContinueReadiness['outsideChanges'][number];

const NO_COMMITS = { total: 0, first: [] } as const;

const isShort = ({ total }: Commits, commits: readonly BranchCommit[]) => commits.length >= total;

/** Whether `first` is the whole list. */
export const isWhole = (commits: Commits): boolean => isShort(commits, commits.first);

function mergeOf(status: BranchStatus | undefined): OpenMerge | undefined {
  if (status?.kind !== 'operation' || status.operation.stage !== 'conflicts' || status.observed) {
    return undefined;
  }

  const { operation, readiness } = status;

  return {
    operationId: operation.operationId,
    target: targetName(operation.integration),
    conflicts: conflictFiles(operation, readiness),
    outside: readiness?.outsideChanges ?? [],
    canAnswer: status.canUpdate !== false,
  };
}

const isLost = (status: BranchStatus | undefined): boolean =>
  status?.kind === 'operation' &&
  (status.operation.stage === 'recovery-required' ||
    (status.operation.stage === 'conflicts' && status.observed !== undefined));

/** The commits that an open merge brings, or that an update would. */
function incomingOf(
  { status, incoming }: BranchReads,
  relation: BranchPreview['relation'],
): Commits {
  const merged = status?.kind === 'operation' ? status.operation.integration.commit : undefined;
  if (merged !== undefined) {
    // The target can have moved since: other commits than the ones being merged are not named.
    return mergeOf(status) && incoming?.integration?.commit === merged
      ? { range: 'incoming', total: incoming.total, first: incoming.commits }
      : { range: 'incoming', ...NO_COMMITS };
  }

  return relation && relation.behind > 0
    ? { range: 'incoming', total: relation.behind, first: incoming?.commits ?? [] }
    : { range: 'incoming', ...NO_COMMITS };
}

/**
 * The page's model of what was read. A comparison counts only while its commits are the ones shown:
 * after a push, a pull or a fetch the one from before would speak about another branch.
 */
export function modelOf(reads: RepositoryReads): RepositoryModel;
export function modelOf(reads: BranchReads): BranchModel;
export function modelOf(reads: BranchReads): BranchModel {
  const { git, status, remote, requests, own, listed: ofList } = reads;
  const isIntegration = ofList?.isIntegration === true;
  const preview = status?.kind === 'preview' ? status.preview : undefined;
  const operation = status?.kind === 'operation' ? status.operation : undefined;
  const branch = remote?.remote ? remote.branch : undefined;
  const integration =
    preview?.integration ??
    (operation?.integration.source === 'upstream' ? undefined : operation?.integration);
  const head = preview?.head ?? branch?.head ?? git?.head;
  const tip = preview?.integration?.commit;
  const comparison =
    !isIntegration &&
    reads.comparison &&
    (head === undefined || reads.comparison.head === head) &&
    (tip === undefined || reads.comparison.tip === tip)
      ? reads.comparison
      : undefined;
  const relation = preview?.relation;
  // The commits of the integration branch itself are the ones that are not pushed, or all of them.
  const ahead = isIntegration
    ? 0
    : (relation?.ahead ?? comparison?.commits.total ?? own?.total ?? 0);
  const outgoing = branch?.outgoing;
  const listed = reads.worktree ?? git?.files ?? [];
  // The checkout's own state can say it before the read of the update does, and after it.
  const isHeld = operation !== undefined || git?.operation?.startedBy === 'specflow';
  const isRemoteKnown = reads.isRemoteRead && remote !== undefined;
  const isPublished = branch?.state === 'in-sync' || branch?.state === 'to-pull';

  return {
    ref: reads.ref,
    canView: status?.canCompare !== false,
    canViewWorktree: status?.canCompare !== false && git?.canViewWorktree !== false,
    branch:
      git?.branch ??
      preview?.branch ??
      operation?.branch ??
      branch?.name ??
      ofBranch(reads.ref).branch,
    head,
    isIntegration,
    hasFolder: reads.noFolder === undefined,
    target: integration?.branch ?? (remote?.remote ? remote.integration?.branch : undefined),
    targetRef: integration ? sourceName(integration) : undefined,
    tip,
    mergeBase: relation?.mergeBase,
    remote: remote?.remote?.name,
    published: isRemoteKnown ? branch?.remoteHead : undefined,
    isPushed: isRemoteKnown && isPublished && (git?.head === undefined || git.head === branch.head),
    areFilesKnown: reads.areFilesRead,
    isRemoteKnown,
    files: isHeld ? [] : listed,
    fileCount: isHeld ? 0 : listed.length || (git?.unnamedFiles ?? 0),
    held: isHeld ? listed : [],
    operation: isLost(status)
      ? 'lost'
      : isHeld || git?.operation !== undefined
        ? 'open'
        : undefined,
    unpushed: remote?.remote
      ? {
          range: 'outgoing',
          total: outgoing ? outgoing.code + outgoing.records : 0,
          first: outgoing?.commits ?? [],
        }
      : // Not read, nobody knows which commits the remote has.
        remote === undefined
        ? { range: 'outgoing', ...NO_COMMITS }
        : { range: 'branch', total: own?.total ?? ahead, first: own?.commits ?? [] },
    origin: branch
      ? { range: 'origin', total: branch.incoming.total, first: branch.incoming.commits ?? [] }
      : { range: 'origin', ...NO_COMMITS },
    incoming: isIntegration ? { range: 'incoming', ...NO_COMMITS } : incomingOf(reads, relation),
    remoteBranch: branch,
    history: { range: 'branch', total: ahead, first: own?.commits ?? [] },
    ahead,
    preview,
    merge: mergeOf(status),
    willConflict: comparison?.conflicts.state === 'exact' ? comparison.conflicts.paths : [],
    bothSides:
      relation && (comparison ? comparison.conflicts.state === 'unknown' : !reads.isComparing)
        ? relation.bothSides
        : { count: 0, paths: [] },
    comparison,
    pulls: requests?.status === 'available' ? requests.changeRequests : [],
    arePullsKnown: requests?.status === 'available',
    arePullsRead: reads.arePullsRead,
    pullHost:
      requests?.status !== 'unavailable'
        ? undefined
        : requests.reason === 'no-remote'
          ? 'none'
          : requests.reason === 'unknown-host' || requests.reason === 'unsupported'
            ? 'other'
            : undefined,
  };
}

/** The pull request of the branch that is open; there can be one for each base, the newest counts. */
export const openPullOf = ({ pulls }: Pick<BranchModel, 'pulls'>): ChangeRequest | undefined =>
  pulls.find(({ state }) => state === 'open');

/** The one the page speaks about: the open one, or how the last one ended. */
export const currentPullOf = (model: Pick<BranchModel, 'pulls'>): ChangeRequest | undefined =>
  openPullOf(model) ?? model.pulls[0];

export const earlierPullsOf = (model: Pick<BranchModel, 'pulls'>): readonly ChangeRequest[] => {
  const current = currentPullOf(model);

  return model.pulls.filter((pull) => pull !== current);
};

/**
 * All that the branch did is in the target, by its content or, after a merge commit, with the commits
 * themselves; then only a merged pull request tells it from a branch without any. An open one whose work
 * is confirmed to be there only waits to be closed.
 */
export const isMerged = (model: BranchModel): boolean =>
  !model.isIntegration &&
  (openPullOf(model) === undefined || openPullOf(model)?.integrated !== undefined) &&
  (model.ahead > 0
    ? model.comparison?.integration.state === 'integrated'
    : model.preview?.relation?.ahead === 0 && model.pulls.some(({ state }) => state === 'merged'));

/** Nothing was changed on the branch, and nothing was merged from it. */
export const isUntouched = (model: BranchModel): boolean =>
  !model.isIntegration &&
  model.areFilesKnown &&
  model.fileCount === 0 &&
  model.ahead === 0 &&
  model.unpushed.total === 0 &&
  model.origin.total === 0 &&
  model.incoming.total === 0 &&
  model.pulls.length === 0 &&
  model.merge === undefined;
