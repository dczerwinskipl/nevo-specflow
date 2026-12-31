import { Type, type Static } from 'typebox';

import { closedUnion } from '../documents/vocabulary';
import { SpecIdSchema, WorkspaceIdSchema } from '../identifiers';
import { GitRemoteSchema, RemoteFailureSchema } from './branch-remote';
import { BranchCommitSchema } from './branch-update';
import {
  ChangeRequestReferenceSchema,
  CiSummarySchema,
  HostingFailureSchema,
  HostingProviderSchema,
  HostingUnavailableSchema,
} from './change-requests';

/**
 * The Repository of the project: all its branches, whoever made them. What Git knows here and what the
 * Git host knows are two reads, so a slow host never holds back the branches. They are joined by the
 * raw name of a local branch and the commit it is at.
 */

const closed = { additionalProperties: false } as const;
const Count = Type.Integer({ minimum: 0 });
const CommitId = Type.String({ pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' });
const Yes = Type.Optional(Type.Literal(true));

export const CommitCountSchema = Type.Union([
  /** `partial`: not every commit was read, so it is "at least" this many. */
  Type.Object({ count: Count, partial: Yes }, closed),
  /** Not every commit was read, and none of this branch: it may have any number, or none. */
  Type.Object({ unknown: Type.Literal(true) }, closed),
]);
export type CommitCount = Static<typeof CommitCountSchema>;

/** A checkout of the repository, by the name of its folder and never its path. */
export const RepositoryWorktreeSchema = Type.Object(
  {
    name: Type.String(),
    /** `home`: the main folder of the project. */
    kind: closedUnion(['home', 'linked'] as const),
    /** SpecFlow made it, and removes it with a Close. */
    managed: Type.Boolean(),
    /** Absent: SpecFlow does not know this checkout. */
    workspaceId: Type.Optional(WorkspaceIdSchema),
    /** Git still lists it, and its folder is gone. */
    missing: Yes,
    /** A rebase in it is not finished: the branch is in use, though HEAD is on none. */
    rebasing: Yes,
  },
  closed,
);
export type RepositoryWorktree = Static<typeof RepositoryWorktreeSchema>;

export const BranchSpecificationSchema = Type.Object(
  {
    specId: SpecIdSchema,
    /** Absent: its files are not there to read, or could not be read. */
    record: Type.Optional(
      Type.Object(
        {
          slug: Type.String(),
          title: Type.String(),
          location: closedUnion(['active', 'archive'] as const),
        },
        closed,
      ),
    ),
  },
  closed,
);
export type BranchSpecification = Static<typeof BranchSpecificationSchema>;

const Specifications = {
  /** Several when they share a checkout. */
  specifications: Type.Array(BranchSpecificationSchema),
  /** There are others, which the caller may not view. */
  specificationsHidden: Yes,
};

const LastCommit = {
  head: CommitId,
  /** Committer time, ISO 8601. */
  committedAt: Type.String(),
  subject: Type.String(),
};

export const ProjectBranchSchema = Type.Object(
  {
    name: Type.String(),
    /** SpecFlow writes to no branch of this name; reading it works. */
    nameRefused: Yes,
    ...LastCommit,
    /**
     * Commits that no branch of the project's remote has, as of the last fetch. A squash or a rebase
     * merge leaves them here, so alone it does not mean that the work is nowhere else: see `merges` of
     * the change requests. Absent without a remote.
     */
    notOnRemote: Type.Optional(CommitCountSchema),
    /** The commit of the branch of the same name on the remote; absent: there is none. */
    remoteHead: Type.Optional(CommitId),
    /** What Git is set to pull from. `gone`: it was there and is not any more. */
    upstream: Type.Optional(Type.Object({ ref: Type.String(), gone: Yes }, closed)),
    /** Where it is checked out; absent: nowhere. */
    worktree: Type.Optional(RepositoryWorktreeSchema),
    ...Specifications,
  },
  closed,
);
export type ProjectBranch = Static<typeof ProjectBranchSchema>;

/** A worktree on no branch whose commits are on no branch either, here or on a remote. */
export const DetachedWorkSchema = Type.Object(
  {
    worktree: RepositoryWorktreeSchema,
    ...LastCommit,
    commits: CommitCountSchema,
    ...Specifications,
  },
  closed,
);
export type DetachedWork = Static<typeof DetachedWorkSchema>;

/** Without its SpecFlow record: that names Specifications the caller may not view. */
export const ProjectCommitSchema = Type.Omit(BranchCommitSchema, ['specflow'], closed);
export type ProjectCommit = Static<typeof ProjectCommitSchema>;

export const ProjectRepositorySchema = Type.Object(
  {
    remote: Type.Union([GitRemoteSchema, Type.Null()]),
    /** Absent: never fetched by SpecFlow. `at`: when a fetch last succeeded. */
    fetch: Type.Optional(
      Type.Object(
        {
          at: Type.Optional(Type.String()),
          failure: Type.Optional(
            Type.Object({ kind: RemoteFailureSchema.properties.kind }, closed),
          ),
        },
        closed,
      ),
    ),
    /** Absent: the project names no integration branch. */
    integration: Type.Optional(
      Type.Object(
        {
          branch: Type.String(),
          /** Absent: there is no local branch of this name. */
          head: Type.Optional(CommitId),
          worktree: Type.Optional(RepositoryWorktreeSchema),
          /** Absent: no remote, or it has no branch of this name. `ref`: `origin/main`. */
          remote: Type.Optional(Type.Object({ ref: Type.String(), head: CommitId }, closed)),
          /** The local branch against the remote's, when both are there. */
          comparison: Type.Optional(
            Type.Object(
              {
                behind: Count,
                ahead: Count,
                /** The newest of the `ahead` commits. */
                commits: Type.Array(ProjectCommitSchema, { maxItems: 20 }),
              },
              closed,
            ),
          ),
        },
        closed,
      ),
    ),
    /** The local branches, the integration branch too, the newest commit first. */
    branches: Type.Object(
      { total: Count, entries: Type.Array(ProjectBranchSchema, { maxItems: 1000 }) },
      closed,
    ),
    detached: Type.Array(DetachedWorkSchema),
    /** Some could not be read, so a branch may have Specifications that are not listed. */
    specificationsUnknown: Yes,
    /** `repository.fetch` and `project-git.integrate` of the caller, whatever the state. */
    can: Type.Object({ fetch: Type.Boolean(), pullIntegration: Type.Boolean() }, closed),
  },
  closed,
);
export type ProjectRepository = Static<typeof ProjectRepositorySchema>;

/** When an answer of the host was read, and why the newest read failed; neither: never read. */
const HostRead = {
  readAt: Type.Optional(Type.String()),
  failure: Type.Optional(HostingFailureSchema),
};

/** An open change request, enough for a row and not for a decision to merge it. */
export const ProjectChangeRequestSchema = Type.Object(
  {
    ...ChangeRequestReferenceSchema.properties,
    draft: Type.Boolean(),
    /** Only to show. With `fork` it is a branch of another repository. */
    branch: Type.String(),
    fork: Yes,
    /** The local branch it is of, as `ProjectBranch.name` has it; its commits can differ. */
    localBranch: Type.Optional(Type.String()),
    /** The branch it is merged into, only to show. */
    base: Type.String(),
    /** That is the project's integration branch. */
    intoIntegration: Yes,
    headCommit: CommitId,
    /** The login at the host; absent when the account was deleted. */
    author: Type.Optional(Type.String()),
    openedAt: Type.String(),
    /** Absent: it cannot be read whole here. */
    ci: Type.Optional(CiSummarySchema),
    /** With a `ci` that passed by the required checks: another one failed or has not ended. */
    othersCi: Type.Optional(closedUnion(['failed', 'unfinished'] as const)),
    /** Whether the host would merge it now; `unknown`: it works it out. Absent with a `failure`. */
    merge: Type.Optional(closedUnion(['allowed', 'conflict', 'refused', 'unknown'] as const)),
  },
  closed,
);
export type ProjectChangeRequest = Static<typeof ProjectChangeRequestSchema>;

const LocalBranch = {
  /** As `ProjectBranch.name` has it. */
  name: Type.String(),
  /** The commit this is about: when the branch has another one by now, nothing is known of it. */
  head: CommitId,
};

export const BranchMergeSchema = Type.Union([
  /**
   * Everything up to `head` was merged into the integration branch by this change request, and the merge
   * is in it as of the last fetch. A later commit can have reverted it.
   */
  Type.Object(
    { ...LocalBranch, state: Type.Literal('merged'), changeRequest: ChangeRequestReferenceSchema },
    closed,
  ),
  Type.Object({ ...LocalBranch, state: closedUnion(['not-merged', 'unknown'] as const) }, closed),
]);
export type BranchMerge = Static<typeof BranchMergeSchema>;

export const ProjectChangeRequestsSchema = Type.Union([
  HostingUnavailableSchema,
  Type.Object(
    {
      status: Type.Literal('available'),
      provider: HostingProviderSchema,
      ...HostRead,
      /** The project's repository is a fork: its change requests are in the original one. */
      fork: Yes,
      /** Its newest commit at the host, with the result of every check of it. */
      integration: Type.Optional(
        Type.Object(
          { branch: Type.String(), headCommit: CommitId, ci: Type.Optional(CiSummarySchema) },
          closed,
        ),
      ),
      /** The open ones, newest first. Without `readAt` none were read, so an empty list says nothing. */
      changeRequests: Type.Array(ProjectChangeRequestSchema),
      /** There are other open ones. */
      more: Yes,
      /**
       * Whether the work of each local branch was merged into the integration branch, read on its own:
       * it can fail or be older while the rest is not. Not of the integration branch. Nothing is known
       * of a branch that is not listed.
       */
      merges: Type.Object({ ...HostRead, branches: Type.Array(BranchMergeSchema) }, closed),
    },
    closed,
  ),
]);
export type ProjectChangeRequests = Static<typeof ProjectChangeRequestsSchema>;
