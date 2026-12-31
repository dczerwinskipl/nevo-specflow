import { Type, type Static } from 'typebox';

import { BranchCommitSchema, BranchUpdateBlockerSchema } from './branch-update';
import { RepositoryBlockerSchema } from './close';

/**
 * The project's Git remote (ADR 0044): its last fetch, and how a Specification's branch and the
 * integration branch stand against it. Counts and commits are read from the refs as of that fetch.
 */

const closed = { additionalProperties: false } as const;
const Count = Type.Integer({ minimum: 0 });

/** The remote's name and host, never its URL: a URL may hold credentials. */
export const GitRemoteSchema = Type.Object(
  { name: Type.String(), host: Type.Optional(Type.String()) },
  closed,
);

/**
 * Why the last fetch failed. `detail`: what Git printed, bounded, without credentials; it can name
 * paths of the workstation, so it is absent for a caller without `repository.fetch` at the project.
 */
export const RemoteFailureSchema = Type.Object(
  {
    kind: Type.Union([
      Type.Literal('unreachable'),
      Type.Literal('auth'),
      Type.Literal('timeout'),
      Type.Literal('other'),
    ]),
    detail: Type.Optional(Type.String()),
  },
  closed,
);

/** Absent: never fetched by SpecFlow. `at`: when a fetch last succeeded, also after a failed one. */
const Fetch = Type.Optional(
  Type.Object(
    { at: Type.Optional(Type.String()), failure: Type.Optional(RemoteFailureSchema) },
    closed,
  ),
);

const NoRemoteSchema = Type.Object({ remote: Type.Null() }, closed);

export const RepositoryFetchRequestSchema = Type.Object(
  {
    /** Answer with the last attempt, failed or not, when it is more recent. Absent: always fetch. */
    ifOlderThanSeconds: Type.Optional(Type.Integer({ minimum: 0, maximum: 3600 })),
  },
  closed,
);
export type RepositoryFetchRequest = Static<typeof RepositoryFetchRequestSchema>;

export const RepositoryRemoteStateSchema = Type.Union([
  NoRemoteSchema,
  Type.Object({ remote: GitRemoteSchema, fetch: Fetch }, closed),
]);
export type RepositoryRemoteState = Static<typeof RepositoryRemoteStateSchema>;

/** At most 20 commits; absent for a caller without `repository.view` at the project. */
const Commits = Type.Optional(Type.Array(BranchCommitSchema, { maxItems: 20 }));

export const BranchRemoteStateSchema = Type.Union([
  NoRemoteSchema,
  Type.Object(
    {
      remote: GitRemoteSchema,
      fetch: Fetch,
      /**
       * The Specification's integration branch, the local one against the remote's; absent when the
       * remote has none.
       */
      integration: Type.Optional(
        Type.Object(
          {
            branch: Type.String(),
            /**
             * The Specification is pinned to this branch, and the project has another integration
             * branch. No pull moves it: it may belong to another Specification.
             */
            pinned: Type.Optional(Type.Literal(true)),
            /** `origin/main`. */
            ref: Type.String(),
            /** Absent: there is no local branch of this name. */
            local: Type.Optional(Type.Object({ ahead: Count, behind: Count }, closed)),
          },
          closed,
        ),
      ),
      /**
       * A Close brings the branch into the integration branch here, without a pull request: the
       * project says so (`git.integration`), the Specification is in the main folder, or it is
       * pinned to another branch. Without a remote it always does.
       */
      closesLocally: Type.Optional(Type.Literal(true)),
      /** The checkout's branch against the same name on the remote; absent on a detached HEAD. */
      branch: Type.Optional(
        Type.Object(
          {
            name: Type.String(),
            head: Type.String(),
            state: Type.Union([
              Type.Literal('unpublished'),
              Type.Literal('in-sync'),
              Type.Literal('to-push'),
              Type.Literal('to-pull'),
              Type.Literal('diverged'),
            ]),
            /**
             * The commit of the branch of the same name on the remote, as of the last fetch or push;
             * absent when the remote has no such branch. A change request about another commit says
             * nothing of what was pushed.
             */
            remoteHead: Type.Optional(Type.String()),
            /**
             * Commits the branch of the same name on the remote does not have, the counterpart of
             * `incoming.total`; absent when the remote has no such branch.
             */
            ahead: Type.Optional(Count),
            /**
             * What a push sends: commits that no branch of the remote and no merged change request
             * has. `records` change only SpecFlow's records; `code` is the rest, merges and empty commits too. It is not `ahead`: a commit that is on
             * another branch of the remote counts there and not here. So both are 0 with `to-push` when the branch only moved to commits of
             * another remote branch (after a fast-forward to `origin/main`): a push then sends no
             * commit, it moves the remote's branch.
             */
            outgoing: Type.Object({ code: Count, records: Count, commits: Commits }, closed),
            /**
             * What an open change request of the branch leaves out: commits that neither the branch of
             * the same name on the remote nor the remote's integration branch has. All of `outgoing`,
             * and the ones that only another branch of the remote has; absent like `ahead`, which
             * counts the commits of the integration branch as well.
             */
            missing: Type.Optional(Type.Object({ code: Count, records: Count }, closed)),
            incoming: Type.Object({ total: Count, commits: Commits }, closed),
          },
          closed,
        ),
      ),
      /** Why the branch cannot be pushed now; `state` alone says whether there is something to push. */
      blockers: Type.Array(BranchUpdateBlockerSchema),
      /** This Runtime is pushing the branch. */
      activity: Type.Optional(Type.Literal('pushing')),
      /**
       * What the caller may do, whatever the state: `fetch` needs `repository.fetch` and
       * `pullIntegration` `project-git.integrate` at the project; `push` needs `spec.push-branch` and
       * `pull` `spec.update-branch` on this Specification (the action checks every Specification of
       * the checkout), or at the project for a branch by its name. `pullIntegration` is `false` for everyone when `integration` is `pinned`.
       */
      can: Type.Object(
        {
          fetch: Type.Boolean(),
          push: Type.Boolean(),
          pull: Type.Boolean(),
          pullIntegration: Type.Boolean(),
        },
        closed,
      ),
    },
    closed,
  ),
]);
export type BranchRemoteState = Static<typeof BranchRemoteStateSchema>;

const CommitId = Type.String({ pattern: '^[a-f0-9]{40}([a-f0-9]{24})?$' });
const BranchName = Type.String({ minLength: 1, maxLength: 1024 });

export const BranchPushRequestSchema = Type.Object(
  {
    /**
     * The branch the caller saw (`branch.name`) and its commit (`branch.head`). Another branch or
     * commit now is `PUSH_STALE`: two branches can be at the same commit.
     */
    branch: BranchName,
    head: CommitId,
    /** Confirms that a branch the remote does not have yet is created there. */
    publish: Type.Optional(Type.Literal(true)),
  },
  closed,
);
export type BranchPushRequest = Static<typeof BranchPushRequestSchema>;

export const BranchPushResultSchema = Type.Object(
  {
    /** `false`: the remote's branch already had the commit. */
    pushed: Type.Boolean(),
    commit: Type.String(),
    state: BranchRemoteStateSchema,
  },
  closed,
);
export type BranchPushResult = Static<typeof BranchPushResultSchema>;

export const BranchPullRequestSchema = Type.Object(
  {
    /** As in a push (`branch.name`, `branch.head`); another branch or commit is `PULL_STALE`. */
    branch: BranchName,
    head: CommitId,
  },
  closed,
);
export type BranchPullRequest = Static<typeof BranchPullRequestSchema>;

/** What a pull did. `moved: false` is an answer, not an error: the branch is as it was. */
export const FastForwardSchema = Type.Union([
  Type.Object({ moved: Type.Literal(true), from: Type.String(), to: Type.String() }, closed),
  Type.Object(
    {
      moved: Type.Literal(false),
      reason: Type.Union([
        Type.Literal('up-to-date'),
        /** The remote has no branch of this name, or the project has no remote. */
        Type.Literal('not-on-remote'),
        Type.Literal('no-local-branch'),
        /** The Specification is on the integration branch, which is pulled for the project. */
        Type.Literal('on-integration-branch'),
        /** The branch has commits the remote's does not: only a merge brings both together. */
        Type.Literal('own-commits'),
        /** The checkout has uncommitted files or an unfinished Git operation. */
        Type.Literal('dirty'),
        /** An agent or another SpecFlow operation holds the branch or its checkout. */
        Type.Literal('busy'),
      ]),
    },
    closed,
  ),
  Type.Object(
    {
      moved: Type.Literal(false),
      /**
       * The remote's branch has files whose place other files of the checkout take: ones Git ignores,
       * or was told not to compare. A pull never overwrites them.
       */
      reason: Type.Literal('ignored-file-in-the-way'),
      /** At most 50 of `count`. */
      paths: Type.Array(Type.String(), { maxItems: 50 }),
      count: Type.Integer({ minimum: 1 }),
    },
    closed,
  ),
]);
export type FastForward = Static<typeof FastForwardSchema>;

/** A `fetch.failure` in `state`: the pull used the last fetched state. */
export const BranchPullResultSchema = Type.Object(
  { result: FastForwardSchema, state: BranchRemoteStateSchema },
  closed,
);
export type BranchPullResult = Static<typeof BranchPullResultSchema>;

export const IntegrationPullRequestSchema = Type.Object(
  {
    /** The project's integration branch the caller saw; another one now is `PULL_STALE`. */
    branch: BranchName,
  },
  closed,
);
export type IntegrationPullRequest = Static<typeof IntegrationPullRequestSchema>;

export const IntegrationPullResultSchema = Type.Object(
  { branch: Type.String(), result: FastForwardSchema, state: RepositoryRemoteStateSchema },
  closed,
);
export type IntegrationPullResult = Static<typeof IntegrationPullResultSchema>;

/**
 * A refused or failed push or pull. `code`: `PUSH_NO_REMOTE`, `PUSH_BLOCKED` (`blockers`),
 * `PUSH_BUSY`, `PUSH_STALE`, `PUSH_CONFIRMATION_REQUIRED`, `PUSH_REJECTED` (the remote has commits
 * the branch does not), `PUSH_REFUSED` (`refusedBy`, `detail`), `PUSH_FAILED` (`failure`),
 * `PULL_STALE`, or a code of the branch update (`BRANCH_UPDATE_*`). For a branch by its name also
 * `BRANCH_BLOCKED` (`blockers`): SpecFlow does not write to it, or not now.
 */
export const BranchRemoteErrorSchema = Type.Object(
  {
    error: Type.String(),
    code: Type.String(),
    message: Type.Optional(Type.String()),
    /**
     * With `CHANGE_REQUEST_BUSY`: `closing` while the Specification is being closed; absent while another
     * request writes. With `CHANGE_REQUEST_UNAVAILABLE`: why none can be created.
     */
    reason: Type.Optional(Type.String()),
    blocker: Type.Optional(RepositoryBlockerSchema),
    blockers: Type.Optional(Type.Array(BranchUpdateBlockerSchema)),
    /** How the branch stands now. */
    state: Type.Optional(BranchRemoteStateSchema),
    refusedBy: Type.Optional(Type.Union([Type.Literal('pre-push-hook'), Type.Literal('remote')])),
    /** The end of what the hook or the remote printed. */
    detail: Type.Optional(Type.String()),
    failure: Type.Optional(RemoteFailureSchema),
    /**
     * Only of creating a change request: its push went through, whatever `code` says, and the commits
     * stay on the remote. Absent: nothing was sent, or after `PUSH_FAILED` it is not known.
     */
    pushed: Type.Optional(Type.Literal(true)),
  },
  { $id: 'BranchRemoteError', additionalProperties: false },
);
export type BranchRemoteErrorBody = Static<typeof BranchRemoteErrorSchema>;
