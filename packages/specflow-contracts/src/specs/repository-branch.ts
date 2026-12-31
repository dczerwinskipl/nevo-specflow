import { Type, type Static } from 'typebox';

import { closedUnion } from '../documents/vocabulary';
import { BRANCH_COMPARISON_PATHS_MAX } from './branch-comparison';
import {
  BranchCommitSchema,
  BranchCommitsQuerySchema,
  BranchUpdatePreviewSchema,
  BranchUpdateRequestSchema,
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

const { integration, relation, merged, mergedUnknown, replacedHere, blockers, fingerprint } =
  BranchUpdatePreviewSchema.properties;
const { previewFingerprint, takenBack } = BranchUpdateRequestSchema.properties;
const { sha } = BranchCommitSchema.properties;

/**
 * As the preview of `BranchUpdateStatusSchema`, without what only an update of a Specification's branch
 * has: its checkout, the start point and the consequences. The conflicts the update would stop at are in
 * the comparison of the branch.
 */
export const RepositoryBranchUpdateSchema = Type.Object(
  {
    kind: Type.Literal('preview'),
    preview: Type.Object(
      {
        branch: Type.String(),
        head: sha,
        integration,
        relation,
        merged,
        mergedUnknown,
        replacedHere,
        blockers,
        /** Send it back with the update. Absent with `from: upstream`, which is only shown. */
        fingerprint: Type.Optional(fingerprint),
      },
      closed,
    ),
    /**
     * Whether the caller may update a branch by its name (`spec.update-branch` at the project). `false`
     * also with `from: upstream`. What stands in the way of this branch is in `blockers`.
     */
    canUpdate: Type.Boolean(),
    /** As in `BranchUpdateStatusSchema`. */
    canCompare: Type.Boolean(),
  },
  closed,
);
export type RepositoryBranchUpdate = Static<typeof RepositoryBranchUpdateSchema>;

/** An update from the integration branch. `takenBack`: as for a Specification's branch. */
export const RepositoryBranchUpdateRequestSchema = Type.Object(
  { previewFingerprint, takenBack },
  closed,
);
export type RepositoryBranchUpdateRequest = Static<typeof RepositoryBranchUpdateRequestSchema>;

/** With `updated: false` no branch, file or commit has changed, and there is nothing to undo. */
export const RepositoryBranchUpdateResultSchema = Type.Union([
  /** The branch went from one commit to the other, the merge commit. */
  Type.Object({ updated: Type.Literal(true), from: sha, to: sha }, closed),
  Type.Object(
    {
      updated: Type.Literal(false),
      reason: closedUnion([
        /** The branch has everything of the integration branch. */
        'up-to-date',
        /** An agent, another SpecFlow operation or another Git process uses the branch or its checkout. */
        'busy',
        /** A merge, a rebase, a bisect or the like is not finished in the checkout. */
        'unfinished-operation',
        /** Files of the checkout are not committed. */
        'dirty',
        /** The branch or its checkout changed during the update. */
        'changed-meanwhile',
      ] as const),
    },
    closed,
  ),
  Type.Object(
    {
      updated: Type.Literal(false),
      /** The two branches changed the same places. Somebody has to merge them with Git. */
      reason: Type.Literal('conflicts'),
      /** The first ones of `total`, sorted. */
      paths: Type.Array(Type.String(), { maxItems: BRANCH_COMPARISON_PATHS_MAX }),
      total: Type.Integer({ minimum: 1 }),
    },
    closed,
  ),
  Type.Object(
    {
      updated: Type.Literal(false),
      /** The merge brings files whose place ignored ones of the checkout take. */
      reason: Type.Literal('ignored-file-in-the-way'),
      /** Relative to the checkout, the first ones of `count`. */
      paths: Type.Array(Type.String(), { maxItems: 50 }),
      count: Type.Integer({ minimum: 0 }),
    },
    closed,
  ),
]);
export type RepositoryBranchUpdateResult = Static<typeof RepositoryBranchUpdateResultSchema>;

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
