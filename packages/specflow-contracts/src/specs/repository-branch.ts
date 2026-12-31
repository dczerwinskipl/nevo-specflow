import { Type, type Static } from 'typebox';

import { WorkspaceIdSchema } from '../identifiers';
import {
  BranchCommitSchema,
  BranchCommitsQuerySchema,
  BranchUpdatePreviewSchema,
  BranchUpdateStatusQuerySchema,
} from './branch-update';

/**
 * The reads of one branch of the repository, whoever made it, under `/api/repository/branch`. They answer
 * as those of a Specification's branch do; here is only what differs. The name is in the query: it can
 * hold slashes and is longer than a path parameter may be.
 */

const closed = { additionalProperties: false } as const;
const Yes = Type.Optional(Type.Literal(true));

/** The raw name of a local branch, without `refs/heads/`. */
const branch = Type.String({ minLength: 1, maxLength: 1024 });

export const RepositoryBranchQuerySchema = Type.Object({ branch }, closed);
export type RepositoryBranchQuery = Static<typeof RepositoryBranchQuerySchema>;

export const RepositoryBranchUpdateQuerySchema = Type.Object(
  { branch, ...BranchUpdateStatusQuerySchema.properties },
  closed,
);

export const RepositoryBranchCommitsQuerySchema = Type.Object(
  { branch, ...BranchCommitsQuerySchema.properties },
  closed,
);

const { integration, relation, merged, mergedUnknown, replacedHere, blockers } =
  BranchUpdatePreviewSchema.properties;

/**
 * As the preview of `BranchUpdateStatusSchema`, without what only an update of a Specification's branch
 * has: its checkout, the start point, the consequences and the fingerprint.
 */
export const RepositoryBranchUpdateSchema = Type.Object(
  {
    kind: Type.Literal('preview'),
    preview: Type.Object(
      {
        branch: Type.String(),
        head: BranchCommitSchema.properties.sha,
        integration,
        relation,
        merged,
        mergedUnknown,
        replacedHere,
        blockers,
      },
      closed,
    ),
    /** `false`: SpecFlow does not update such a branch. */
    canUpdate: Type.Boolean(),
    /** As in `BranchUpdateStatusSchema`. */
    canCompare: Type.Boolean(),
  },
  closed,
);
export type RepositoryBranchUpdate = Static<typeof RepositoryBranchUpdateSchema>;

/** A checkout, by the name of its folder and never its path. */
const Worktree = Type.Object(
  {
    name: Type.String(),
    /** `home`: the main folder of the project. */
    kind: Type.Union([Type.Literal('home'), Type.Literal('linked')]),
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

/** Where a branch is checked out, and how many files are not committed there. */
export const RepositoryBranchWorktreeSchema = Type.Union([
  Type.Object({ state: Type.Literal('none') }, closed),
  /** Git lists the folder and it is gone. */
  Type.Object({ state: Type.Literal('missing'), worktree: Worktree }, closed),
  Type.Object(
    {
      state: Type.Literal('present'),
      worktree: Worktree,
      uncommittedFiles: Type.Integer({ minimum: 0 }),
      /** Whether the caller may read which files they are and what they hold. */
      canViewWorktree: Type.Boolean(),
    },
    closed,
  ),
]);
export type RepositoryBranchWorktree = Static<typeof RepositoryBranchWorktreeSchema>;
