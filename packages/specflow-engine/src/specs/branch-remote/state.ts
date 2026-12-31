import type { SpecFlowEngine } from '../../application';
import { runReadRequest } from '../../project/request-verification-memo';
import { remoteBranchRef } from '../../version-control/git/refs';
import {
  aheadBehind,
  attachedBranch,
  attachedBranchOf,
  gitRead,
  listCommits,
  OUTSIDE_RECORDS,
  outgoingRevisions,
  resolveBranchUpdateTarget,
  resolveCommit,
  type BranchCommit,
  type BranchRef,
  type BranchTarget,
  type BranchUpdateBlocker,
  type MergedChange,
} from '../branch-update';
import { closeIntegration } from '../lifecycle/close-integration';
import { isPushing } from './activity';
import { pushBlockers } from './blockers';
import { projectRemote, remoteStateOf, type RepositoryRemoteState } from './fetch';
import { readRemoteFetchRecord } from './store';

/** Most commits listed on each side; the counts cover all of them. */
export const REMOTE_COMMITS_MAX = 20;

export type BranchRemoteRelation = 'unpublished' | 'in-sync' | 'to-push' | 'to-pull' | 'diverged';

/** A branch against the branch of the same name on the remote. */
export interface PublishedBranch {
  readonly name: string;
  readonly head: string;
  readonly state: BranchRemoteRelation;
  /** The commit of its counterpart on the remote; absent when there is none. */
  readonly remoteHead?: string;
  /** Commits its counterpart does not have, also when another branch of the remote does. */
  readonly ahead?: number;
  /**
   * Commits of the branch that neither a branch of the remote nor a merged change request has: what
   * a push brings that is new.
   */
  readonly outgoing: {
    /** Commits that change files outside the Specification folder, merges and empty commits. */
    readonly code: number;
    /** The rest: commits that change only SpecFlow's records. */
    readonly records: number;
    readonly commits?: readonly BranchCommit[];
  };
  /**
   * Commits that its counterpart does not have and the remote's integration branch neither: what an
   * open change request leaves out. Never less than `outgoing`; absent without a counterpart.
   */
  readonly missing?: { readonly code: number; readonly records: number };
  /** Commits the remote's branch has and this one does not. */
  readonly incoming: { readonly total: number; readonly commits?: readonly BranchCommit[] };
}

/** The Specification's integration branch: the local one against the one of the remote. */
export interface IntegrationAgainstRemote {
  readonly branch: string;
  /** Not the project's integration branch but one of this Specification: no pull moves it. */
  readonly pinned?: true;
  /** How the remote's branch is shown: `origin/main`. */
  readonly ref: string;
  /** Absent: there is no local branch of this name. */
  readonly local?: { readonly ahead: number; readonly behind: number };
}

export interface BranchAgainstRemote {
  /** Absent: no integration branch is set, or the remote has none of its name. */
  readonly integration?: IntegrationAgainstRemote;
  /** Absent: HEAD is detached, or the branch has no commit. */
  readonly branch?: PublishedBranch;
}

export type BranchRemoteState =
  | { readonly remote: null }
  | (Exclude<RepositoryRemoteState, { readonly remote: null }> &
      BranchAgainstRemote & {
        /** A Close integrates the branch here, not through a change request. */
        readonly closesLocally?: true;
        /** Why the branch cannot be pushed now, whatever its relation to the remote. */
        readonly blockers: readonly BranchUpdateBlocker[];
        /** This process is pushing the branch. */
        readonly activity?: 'pushing';
      });

export interface BranchRemoteReadOptions {
  /** List the commits of both sides too, not only their counts. */
  readonly commits: boolean;
  /**
   * The merged change requests of the branch, as the host process read them (ADR 0048): the host may
   * have deleted the branch, and their commits are still not to be sent again.
   */
  readonly merged?: readonly MergedChange[] | undefined;
}

/** What the Git part of the state is read for. */
interface BranchAgainstRemoteInput extends BranchRemoteReadOptions {
  readonly integration?: string;
  readonly occupants: readonly string[];
  /** Absent: the branch checked out at the root. */
  readonly branch?: { readonly name: string; readonly head: string };
}

/**
 * How a branch and its integration branch stand against the project's remote, as of
 * the last fetch. A pure read without network: everything but the time of that fetch comes from the
 * refs, so it is never out of date with them.
 */
export function readBranchRemoteState(
  engine: SpecFlowEngine,
  ref: BranchRef,
  options: BranchRemoteReadOptions,
): Promise<BranchRemoteState> {
  return runReadRequest(async () => {
    const target = await resolveBranchUpdateTarget(engine, ref);
    const state = await readTargetRemoteState(engine, target, options);

    // Only the branch of a checkout SpecFlow knows is ever pushed.
    const pushed = target.named ? target.named.checkout?.workspace : target;

    return state.remote !== null && pushed !== undefined && isPushing(pushed)
      ? { ...state, activity: 'pushing' }
      : state;
  });
}

/** {@link readBranchRemoteState} of a resolved checkout, without what is running on it. */
export async function readTargetRemoteState(
  engine: SpecFlowEngine,
  target: BranchTarget,
  options: BranchRemoteReadOptions = { commits: false },
): Promise<BranchRemoteState> {
  const remote = await projectRemote(engine, target.policy);
  if (remote === undefined) {
    return { remote: null };
  }

  const [record, { integration, branch }, blockers] = await Promise.all([
    readRemoteFetchRecord(engine.context, remote.name),
    readBranchAgainstRemote(target.root, remote.name, {
      ...('branch' in target.integration ? { integration: target.integration.branch } : {}),
      occupants: target.occupants.map((entry) => entry.specId),
      commits: options.commits,
      merged: options.merged ?? [],
      ...(target.named ? { branch: target.named } : {}),
    }),
    attachedBranchOf(target).then((branch) => pushBlockers(engine, target, remote, branch)),
  ]);

  const pinned = integration?.branch !== target.policy.integrationTargetBranch;
  // Of a branch by its name nothing is closed.
  const closesLocally =
    !target.named && closeIntegration(target.policy, target.workspace, true) === 'local';

  return {
    ...remoteStateOf(remote, record),
    ...(integration ? { integration: { ...integration, ...(pinned ? { pinned } : {}) } } : {}),
    ...(closesLocally ? { closesLocally } : {}),
    ...(branch ? { branch } : {}),
    blockers,
  };
}

/** The Git part of {@link readBranchRemoteState}, for the checkout at `root`. */
export async function readBranchAgainstRemote(
  root: string,
  remote: string,
  input: BranchAgainstRemoteInput,
): Promise<BranchAgainstRemote> {
  const [integration, branch] = await Promise.all([
    input.integration === undefined
      ? undefined
      : integrationAgainstRemote(root, remote, input.integration),
    publishedBranch(root, remote, input),
  ]);

  return {
    ...(integration !== undefined ? { integration } : {}),
    ...(branch !== undefined ? { branch } : {}),
  };
}

async function integrationAgainstRemote(
  root: string,
  remote: string,
  branch: string,
): Promise<IntegrationAgainstRemote | undefined> {
  const [local, published] = await Promise.all([
    resolveCommit(root, 'refs/heads/' + branch),
    resolveCommit(root, remoteBranchRef(remote, branch)),
  ]);
  if (published === undefined) {
    return undefined;
  }

  return {
    branch,
    ref: `${remote}/${branch}`,
    ...(local !== undefined ? { local: await aheadBehind(root, local, published) } : {}),
  };
}

async function publishedBranch(
  root: string,
  remote: string,
  input: BranchAgainstRemoteInput,
): Promise<PublishedBranch | undefined> {
  const { name, head } = input.branch ?? (await checkedOut(root));
  if (name === undefined || head === undefined) {
    return undefined;
  }

  const published = await resolveCommit(root, remoteBranchRef(remote, name));
  const sides = published === undefined ? undefined : await aheadBehind(root, head, published);
  const behind = sides?.behind ?? 0;
  // The remote's branch then holds every commit of this one.
  const nothingOutgoing = sides?.ahead === 0;
  const outgoing = nothingOutgoing
    ? []
    : await outgoingRevisions(root, remote, head, input.merged ?? []);
  const list = (revisions: readonly string[]) =>
    listCommits(root, revisions, { limit: REMOTE_COMMITS_MAX, occupants: input.occupants });
  const [counts, outgoingCommits, incomingCommits] = await Promise.all([
    nothingOutgoing ? NO_COMMITS : countByKind(root, outgoing),
    !input.commits ? undefined : nothingOutgoing ? [] : list(outgoing),
    !input.commits ? undefined : behind > 0 ? list([`${head}..${published!}`]) : [],
  ]);
  const missing =
    published === undefined || sides === undefined
      ? undefined
      : counts.code + counts.records === sides.ahead
        ? counts
        : await countByKind(root, [
            head,
            '--not',
            published,
            ...(await integrationCommit(root, remote, input.integration)),
          ]);

  return {
    name,
    head,
    state: relationOf(sides),
    ...(published !== undefined ? { remoteHead: published } : {}),
    ...(sides !== undefined ? { ahead: sides.ahead } : {}),
    outgoing: { ...counts, ...(outgoingCommits ? { commits: outgoingCommits } : {}) },
    ...(missing !== undefined ? { missing } : {}),
    incoming: { total: behind, ...(incomingCommits ? { commits: incomingCommits } : {}) },
  };
}

async function checkedOut(
  root: string,
): Promise<{ readonly name?: string; readonly head?: string }> {
  const [name, head] = await Promise.all([attachedBranch(root), resolveCommit(root, 'HEAD')]);

  return { ...(name !== undefined ? { name } : {}), ...(head !== undefined ? { head } : {}) };
}

function relationOf(
  sides: { readonly ahead: number; readonly behind: number } | undefined,
): BranchRemoteRelation {
  if (sides === undefined) {
    return 'unpublished';
  }

  if (sides.ahead > 0) {
    return sides.behind > 0 ? 'diverged' : 'to-push';
  }

  return sides.behind > 0 ? 'to-pull' : 'in-sync';
}

const NO_COMMITS = { code: 0, records: 0 } as const;

/** The remote's integration branch as `git rev-list` takes it; empty when the remote has none. */
async function integrationCommit(
  root: string,
  remote: string,
  integration: string | undefined,
): Promise<readonly string[]> {
  const commit =
    integration === undefined
      ? undefined
      : await resolveCommit(root, remoteBranchRef(remote, integration));

  return commit === undefined ? [] : [commit];
}

/** Of these commits, how many change only SpecFlow's records, and how many are the rest. */
async function countByKind(
  root: string,
  revisions: readonly string[],
): Promise<{ readonly code: number; readonly records: number }> {
  const count = async (options: readonly string[], paths: readonly string[] = []) =>
    Number(
      (await gitRead(root, ['rev-list', '--count', ...options, ...revisions, ...paths])).trim(),
    );
  const changing = (paths: readonly string[]) =>
    count(['--no-merges', '--full-history'], ['--', ...paths]);
  // A commit that changes no file is in neither of the last two.
  const [total, any, others] = await Promise.all([
    count([]),
    changing(['.']),
    changing(OUTSIDE_RECORDS),
  ]);
  const records = any - others;

  return { code: total - records, records };
}
