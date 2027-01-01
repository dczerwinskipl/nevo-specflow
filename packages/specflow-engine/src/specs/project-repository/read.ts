import type { SpecFlowEngine } from '../../application';
import { runReadRequest } from '../../project/request-verification-memo';
import { isAcceptedBranchName, remoteBranchRef } from '../../version-control/git/refs';
import {
  enabledGitPolicy,
  projectRemote,
  remoteStateOf,
  type RepositoryRemoteState,
} from '../branch-remote/fetch';
import { REMOTE_COMMITS_MAX } from '../branch-remote/state';
import { readRemoteFetchRecord } from '../branch-remote/store';
import { aheadBehind, listCommits, type BranchCommit } from '../branch-update';
import { verifyWorkspacesForRead } from '../workspaces/inspection';
import { countFrom, readCommitGraph, type CommitCount, type CommitGraph } from './commit-graph';
import { isUpstreamGone, readRepositoryRefs, shortRef, type RepositoryRefs } from './refs';
import { readRepositorySpecifications, type BranchSpecification } from './specifications';
import {
  onListedBranches,
  readRepositoryWorktrees,
  worktreeOf,
  type CheckedOut,
  type RepositoryWorktree,
} from './worktrees';

/** Most branches listed, the ones with the newest commits; `total` counts all of them. */
export const REPOSITORY_BRANCHES_MAX = 1000;

/** The project's integration branch: the local one against the one of the remote. */
export interface ProjectIntegrationBranch {
  readonly branch: string;
  /** Absent: there is no local branch of this name. */
  readonly head?: string;
  /** Where it is checked out; absent: nowhere. */
  readonly worktree?: RepositoryWorktree;
  /** Absent: no remote, or it has no branch of this name. */
  readonly remote?: { /** `origin/main` */ readonly ref: string; readonly head: string };
  /** Present when both branches are. */
  readonly comparison?: {
    readonly behind: number;
    readonly ahead: number;
    /** The newest of the `ahead` commits, at most {@link REMOTE_COMMITS_MAX}. */
    readonly commits: readonly BranchCommit[];
  };
}

export interface ProjectBranch {
  readonly name: string;
  /** SpecFlow writes to no branch of this name (`validateBranchName`); reading it works. */
  readonly nameRefused?: true;
  readonly head: string;
  /** Committer time of the last commit, ISO 8601. */
  readonly committedAt: string;
  readonly subject: string;
  /**
   * Its commits that no branch of the project's remote has, as of the last fetch. A squash or a rebase
   * merge leaves them here, so it does not mean that the work is lost. Absent without a remote.
   */
  readonly notOnRemote?: CommitCount;
  /** The commit of the branch of the same name on the project's remote; absent: there is none. */
  readonly remoteHead?: string;
  /** What Git is set to pull from, `origin/feature`. `gone`: it was there and is not any more. */
  readonly upstream?: { readonly ref: string; readonly gone?: true };
  readonly worktree?: RepositoryWorktree;
  /** Several when they share a checkout. See `specificationsUnknown` before relying on none. */
  readonly specifications: readonly BranchSpecification[];
}

/**
 * A worktree on no branch, also one in the middle of a rebase, whose commits are on no branch
 * either, here or on a remote.
 */
export interface DetachedWork {
  readonly worktree: RepositoryWorktree;
  readonly head: string;
  readonly committedAt: string;
  readonly subject: string;
  readonly commits: CommitCount;
  readonly specifications: readonly BranchSpecification[];
}

export type ProjectRepository = RepositoryRemoteState & {
  /** Absent: the project names no integration branch. */
  readonly integration?: ProjectIntegrationBranch;
  /** Every local branch, the integration branch too, the newest commit first. */
  readonly branches: { readonly total: number; readonly entries: readonly ProjectBranch[] };
  readonly detached: readonly DetachedWork[];
  /**
   * A Specification or the record of a Close cannot be read, so a branch may have Specifications that
   * are not listed. A write that depends on a branch having none must be refused while this is set.
   * Absent, a Specification of the main folder can still be missing from the list: its manifest is not
   * on the branch the folder is on.
   */
  readonly specificationsUnknown?: true;
};

/**
 * The branches of the project as Git has them now and as the last fetch left the remote: facts, and no
 * verdict on whether work is lost or merged. A read without network. The number of Git processes does
 * not depend on the number of branches. Refused with Git off.
 */
export function readProjectRepository(engine: SpecFlowEngine): Promise<ProjectRepository> {
  return runReadRequest(async () => {
    const root = engine.context.project.homeRoot;
    const policy = await enabledGitPolicy(engine);
    const registry = await engine.readRegistry();
    const { unusable } = await verifyWorkspacesForRead(engine, registry);
    const [remote, refs, checkouts] = await Promise.all([
      projectRemote(engine, policy, { coalesce: true }),
      readRepositoryRefs(root),
      readRepositoryWorktrees(engine, registry, unusable),
    ]);
    const worktrees = await onListedBranches(
      root,
      checkouts,
      refs.branches.map(({ name }) => name),
    );
    const integrationBranch = policy.integrationTargetBranch;
    const [record, specifications, integration, notOnRemote, detached] = await Promise.all([
      remote && readRemoteFetchRecord(engine.context, remote.name),
      readRepositorySpecifications(engine, registry, {
        unusable,
        worktrees,
        branches: refs.branches,
        integrationBranch,
      }),
      integrationBranch === undefined
        ? undefined
        : integrationFacts(root, {
            branch: integrationBranch,
            remote: remote?.name,
            refs,
            worktrees,
          }),
      remote && commitsNotOnRemote(root, remote.name, refs),
      detachedWork(root, refs, worktrees),
    ]);

    return {
      ...(remote ? remoteStateOf(remote, record) : { remote: null }),
      ...(integration ? { integration } : {}),
      branches: {
        total: refs.branches.length,
        entries: refs.branches.slice(0, REPOSITORY_BRANCHES_MAX).map((branch): ProjectBranch => {
          const { name, head, committedAt, subject, upstream } = branch;
          const remoteHead = remote && refs.published.get(remoteBranchRef(remote.name, name));
          const worktree = worktreeOf(worktrees, name)?.worktree;

          return {
            name,
            ...(isAcceptedBranchName(name) ? {} : { nameRefused: true }),
            head,
            committedAt,
            subject,
            ...(notOnRemote ? { notOnRemote: countFrom(notOnRemote, head) } : {}),
            ...(remoteHead !== undefined ? { remoteHead } : {}),
            ...(upstream !== undefined
              ? {
                  upstream: {
                    ref: shortRef(upstream),
                    ...(isUpstreamGone(upstream, refs) ? { gone: true } : {}),
                  },
                }
              : {}),
            ...(worktree ? { worktree } : {}),
            specifications: specifications.onBranch.get(name) ?? [],
          };
        }),
      },
      detached: detached.map((work) => ({
        ...work,
        specifications: specifications.inWorkspace.get(work.worktree.workspaceId ?? '') ?? [],
      })),
      ...(specifications.incomplete ? { specificationsUnknown: true } : {}),
    };
  });
}

async function integrationFacts(
  root: string,
  {
    branch,
    remote,
    refs,
    worktrees,
  }: {
    readonly branch: string;
    readonly remote: string | undefined;
    readonly refs: RepositoryRefs;
    readonly worktrees: readonly CheckedOut[];
  },
): Promise<ProjectIntegrationBranch> {
  const head = refs.branches.find(({ name }) => name === branch)?.head;
  const ref = remote === undefined ? undefined : remoteBranchRef(remote, branch);
  const remoteHead = ref === undefined ? undefined : refs.published.get(ref);
  const worktree = worktreeOf(worktrees, branch)?.worktree;

  return {
    branch,
    ...(head !== undefined ? { head } : {}),
    ...(worktree ? { worktree } : {}),
    ...(ref !== undefined && remoteHead !== undefined
      ? { remote: { ref: shortRef(ref), head: remoteHead } }
      : {}),
    ...(head !== undefined && remoteHead !== undefined
      ? { comparison: await compare(root, head, remoteHead) }
      : {}),
  };
}

async function compare(
  root: string,
  head: string,
  remoteHead: string,
): Promise<NonNullable<ProjectIntegrationBranch['comparison']>> {
  const { ahead, behind } = await aheadBehind(root, head, remoteHead);
  const commits =
    ahead === 0
      ? []
      : await listCommits(root, [`${remoteHead}..${head}`], {
          limit: REMOTE_COMMITS_MAX,
          occupants: [],
        });

  return { behind, ahead, commits };
}

/** The same commits as `outgoingRevisions` names for one branch, for all of them at once. */
function commitsNotOnRemote(
  root: string,
  remote: string,
  { branches, published }: RepositoryRefs,
): Promise<CommitGraph> {
  const prefix = remoteBranchRef(remote, '');
  const onRemote = [...published].filter(([ref]) => ref.startsWith(prefix));

  return readCommitGraph(
    root,
    branches.map(({ head }) => head),
    onRemote.map(([, head]) => head),
  );
}

async function detachedWork(
  root: string,
  { branches, published }: RepositoryRefs,
  worktrees: readonly CheckedOut[],
): Promise<readonly Omit<DetachedWork, 'specifications'>[]> {
  // One that rebases or bisects a branch is in use for it, and shown there.
  const names = new Set(branches.map(({ name }) => name));
  const detached = worktrees.filter(
    (entry) => entry.detached && !(entry.branch !== undefined && names.has(entry.branch)),
  );
  const graph = await readCommitGraph(
    root,
    detached.map(({ head }) => head),
    [...branches.map(({ head }) => head), ...published.values()],
  );

  return detached.flatMap(({ worktree, head }) => {
    const tip = graph.commits.get(head);

    return tip
      ? [
          {
            worktree,
            head,
            committedAt: tip.committedAt,
            subject: tip.subject,
            commits: countFrom(graph, head),
          },
        ]
      : [];
  });
}
