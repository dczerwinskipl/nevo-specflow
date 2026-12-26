import { Type, type Static } from 'typebox';

import { BranchCommitSchema } from './branch-update';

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
      /** The local integration branch against the remote's; absent when the remote has none. */
      integration: Type.Optional(
        Type.Object(
          {
            branch: Type.String(),
            /** `origin/main`. */
            ref: Type.String(),
            /** Absent: there is no local branch of this name. */
            local: Type.Optional(Type.Object({ ahead: Count, behind: Count }, closed)),
          },
          closed,
        ),
      ),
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
             * Commits no branch of the remote has: `records` change only SpecFlow's records. Both are
             * 0 with `to-push` when the branch only moved to commits of another remote branch (after a
             * fast-forward to `origin/main`): a push then sends no commit, it moves the remote's branch.
             */
            outgoing: Type.Object({ code: Count, records: Count, commits: Commits }, closed),
            incoming: Type.Object({ total: Count, commits: Commits }, closed),
          },
          closed,
        ),
      ),
      /** What the caller may do: `fetch` needs `repository.fetch` at the project. */
      can: Type.Object({ fetch: Type.Boolean() }, closed),
    },
    closed,
  ),
]);
export type BranchRemoteState = Static<typeof BranchRemoteStateSchema>;
