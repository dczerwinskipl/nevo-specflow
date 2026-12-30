import type { CheckoutFile, CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type {
  BranchComparison,
  BranchRemoteState,
  BranchUpdatePreview,
  BranchUpdateStatusView,
  ChangeRequest,
  SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import type { ChangedFile } from '../../changes/api';
import type { BranchCommit, BranchCommitPage, BranchCommitRange } from '../../branch-update/api';
import { sourceName } from '../../branch-update/source';

export type GitOn = Extract<CheckoutGitState, { git: 'on' }>;
export type PullRequestList = Extract<SpecChangeRequests, { status: 'available' }>;

/** A list of commits: how many there are, and the first of them. */
export interface Commits {
  readonly range: BranchCommitRange;
  readonly total: number;
  readonly first: readonly BranchCommit[];
}

export interface PageFile {
  readonly path: string;
  readonly status: CheckoutFile['status'] | ChangedFile['status'];
  readonly kind?: CheckoutFile['kind'] | ChangedFile['kind'];
}

/** What the page reads; `undefined`: not read, or there is nothing to read it from. */
export interface RepositoryReads {
  readonly specId: string;
  readonly git: GitOn | undefined;
  /** Every uncommitted file, where the state of the checkout does not name them all. */
  readonly worktree: readonly PageFile[] | undefined;
  readonly status: BranchUpdateStatusView | undefined;
  readonly remote: BranchRemoteState | undefined;
  readonly comparison: BranchComparison | undefined;
  /** The comparison is being read for the first time, or again for other commits. */
  readonly isComparing: boolean;
  readonly requests: SpecChangeRequests | undefined;
  /** The commits an update brings in; read only when there are some. */
  readonly incoming: BranchCommitPage | undefined;
  /** The commits of the branch, where there is no remote to push them to. */
  readonly own: BranchCommitPage | undefined;
}

/** What the Repository page shows and decides from, in one shape for every state of the reads. */
export interface RepositoryModel {
  readonly specId: string;
  readonly branch: string | undefined;
  readonly head: string | undefined;
  /** The integration branch: `main`, and as it was read: `origin/main`. */
  readonly target: string | undefined;
  readonly targetRef: string | undefined;
  readonly tip: string | undefined;
  readonly mergeBase: string | undefined;
  /** The name of the remote. */
  readonly remote: string | undefined;
  readonly files: readonly PageFile[];
  readonly unpushed: Commits;
  readonly origin: Commits;
  readonly incoming: Commits;
  /** The commits the integration branch does not have in its history. */
  readonly ahead: number;
  readonly preview: BranchUpdatePreview | undefined;
  readonly merge: OpenMerge | undefined;
  /** Files an update would stop at, as Git found them out. */
  readonly willConflict: readonly string[];
  /** Files changed on both sides, where Git does not say which of them conflict. */
  readonly bothSides: { readonly count: number; readonly paths: readonly string[] };
  readonly comparison: BranchComparison | undefined;
  readonly pulls: readonly ChangeRequest[];
  /** Whether somebody could say what of the branch was merged; without it `pulls` is empty. */
  readonly arePullsKnown: boolean;
}

/** An update that stopped on conflicts. */
export interface OpenMerge {
  readonly target: string;
  readonly conflicts: readonly {
    readonly path: string;
    readonly state: 'markers' | 'choice' | 'resolved';
  }[];
  readonly outside: readonly string[];
}

const NO_COMMITS = { total: 0, first: [] } as const;

const isShort = ({ total }: Commits, commits: readonly BranchCommit[]) => commits.length >= total;

/** Whether `first` is the whole list. */
export const isWhole = (commits: Commits): boolean => isShort(commits, commits.first);

function mergeOf(status: BranchUpdateStatusView | undefined): OpenMerge | undefined {
  if (status?.kind !== 'operation' || status.operation.stage !== 'conflicts' || status.observed) {
    return undefined;
  }

  const read = new Map(status.readiness?.conflicts.map((one) => [one.path, one.resolution]));

  return {
    target: sourceName(status.operation.integration),
    conflicts: status.operation.conflicts.map(({ path, kind }) => {
      const resolution = read.get(path) ?? (kind === 'content' ? 'open' : 'choice-required');

      return {
        path,
        state:
          resolution === 'open'
            ? 'markers'
            : resolution === 'choice-required'
              ? 'choice'
              : 'resolved',
      };
    }),
    outside: (status.readiness?.outsideChanges ?? []).map(({ path }) => path),
  };
}

/**
 * The page's model of what was read. A comparison counts only while its commits are the ones shown:
 * after a push, a pull or a fetch the one from before would speak about another branch.
 */
export function modelOf(reads: RepositoryReads): RepositoryModel {
  const { git, status, remote, requests, incoming, own } = reads;
  const preview = status?.kind === 'preview' ? status.preview : undefined;
  const operation = status?.kind === 'operation' ? status.operation : undefined;
  const branch = remote?.remote ? remote.branch : undefined;
  const integration =
    preview?.integration ??
    (operation?.integration.source === 'upstream' ? undefined : operation?.integration);
  const head = preview?.head ?? branch?.head ?? git?.head;
  const tip = preview?.integration?.commit;
  const comparison =
    reads.comparison &&
    (head === undefined || reads.comparison.head === head) &&
    (tip === undefined || reads.comparison.tip === tip)
      ? reads.comparison
      : undefined;
  const relation = preview?.relation;
  const ahead = relation?.ahead ?? comparison?.commits.total ?? 0;
  const outgoing = branch?.outgoing;

  return {
    specId: reads.specId,
    branch: git?.branch ?? preview?.branch ?? branch?.name,
    head,
    target: integration?.branch ?? (remote?.remote ? remote.integration?.branch : undefined),
    targetRef: integration ? sourceName(integration) : undefined,
    tip,
    mergeBase: relation?.mergeBase,
    remote: remote?.remote?.name,
    files: operation ? [] : (reads.worktree ?? git?.files ?? []),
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
    incoming:
      relation && relation.behind > 0
        ? { range: 'incoming', total: relation.behind, first: incoming?.commits ?? [] }
        : { range: 'incoming', ...NO_COMMITS },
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
  };
}

/** The pull request of the branch that is open; there can be one for each base, the newest counts. */
export const openPullOf = ({ pulls }: Pick<RepositoryModel, 'pulls'>): ChangeRequest | undefined =>
  pulls.find(({ state }) => state === 'open');

/** Nothing was changed on the branch, and nothing was merged from it. */
export const isUntouched = (model: RepositoryModel): boolean =>
  model.files.length === 0 &&
  model.ahead === 0 &&
  model.unpushed.total === 0 &&
  model.origin.total === 0 &&
  model.incoming.total === 0 &&
  model.pulls.length === 0 &&
  model.merge === undefined;
