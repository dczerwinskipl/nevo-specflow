import { Type, type Static } from 'typebox';

import {
  BranchCommitSchema,
  BranchCommitsQuerySchema,
  BranchUpdatePreviewSchema,
  BranchUpdateStatusQuerySchema,
} from './branch-update';
import { RepositoryWorktreeSchema } from './project-repository';

/**
 * One branch of the repository, whoever made it, under `/api/repository/branch`. Its routes take and
 * answer the same as those of a Specification's branch; here is only what differs. The name is in the query: it can
 * hold slashes and is longer than a path parameter may be.
 */

const closed = { additionalProperties: false } as const;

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

/** Where a branch is checked out, and how many files are not committed there. */
export const RepositoryBranchWorktreeSchema = Type.Union([
  Type.Object({ state: Type.Literal('none') }, closed),
  /** Git lists the folder and it is gone. */
  Type.Object({ state: Type.Literal('missing'), worktree: RepositoryWorktreeSchema }, closed),
  Type.Object(
    {
      state: Type.Literal('present'),
      worktree: RepositoryWorktreeSchema,
      /**
       * The commit the folder is on, so that a commit made there is seen also when it leaves the number
       * of files the same. Absent while HEAD is not the branch: during a rebase or a bisect.
       */
      head: Type.Optional(Type.String()),
      uncommittedFiles: Type.Integer({ minimum: 0 }),
      /** Whether the caller may read which files they are and what they hold. */
      canViewWorktree: Type.Boolean(),
    },
    closed,
  ),
]);
export type RepositoryBranchWorktree = Static<typeof RepositoryBranchWorktreeSchema>;
