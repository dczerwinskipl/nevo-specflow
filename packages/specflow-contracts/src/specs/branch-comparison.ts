import { Type, type Static, type TSchema } from 'typebox';

import {
  COMMIT_PATCHES_BATCH_MAX,
  CommitFilePatchSchema,
  CommitPathSchema,
  CommitShaSchema,
} from '../documents/commit-changes';

/**
 * What a Specification's branch has that its integration branch does not (ADR 0048, decisions 21
 * and 22). The history and the content are two answers: after a squash merge Git still counts the
 * commits of the branch although the integration branch has their work.
 */

const closed = { additionalProperties: false } as const;
const Count = Type.Integer({ minimum: 0 });

/** Most paths one list names; its `total` is always whole. */
export const BRANCH_COMPARISON_PATHS_MAX = 10_000;
const Paths = Type.Array(CommitPathSchema, { maxItems: BRANCH_COMPARISON_PATHS_MAX });

const state = <S extends string, P extends Record<string, TSchema>>(name: S, properties: P) =>
  Type.Object({ state: Type.Literal(name), ...properties }, closed);

/**
 * What Update branch would stop at now, from a simulated merge.
 * - `exact`: Git's own conflicts, sorted.
 * - `unknown`: `git-too-old` (before 2.38), `merge-program` (the Git configuration has a merge
 *   driver, a program that a read does not start) or `failed`.
 */
export const PredictedConflictsSchema = Type.Union([
  state('none', {}),
  state('exact', { paths: Paths, total: Count }),
  state('unknown', {
    reason: Type.Union([
      Type.Literal('git-too-old'),
      Type.Literal('merge-program'),
      Type.Literal('failed'),
    ]),
  }),
]);
export type PredictedConflicts = Static<typeof PredictedConflictsSchema>;

/**
 * The commits the integration branch does not have in its history. Only a fact about history: none
 * of the numbers says that a commit waits for something.
 */
export const BranchHistoryCountsSchema = Type.Object(
  {
    total: Count,
    /** How many of them a merged change request (`#82`) brought, oldest first. */
    merged: Type.Array(Type.Object({ reference: Type.String(), count: Count }, closed)),
    /** The others: no merged change request is known to have brought them. */
    rest: Count,
  },
  closed,
);
export type BranchHistoryCounts = Static<typeof BranchHistoryCountsSchema>;

/**
 * Whether the integration branch has the work of the branch, decided by content. SpecFlow's own
 * records of the Specification do not count.
 * - `integrated`: a merge of the branch would bring nothing, and in no file is its merged work
 *   completely gone.
 * - `changes`: the files a merge of the branch would change or conflict in, whose diff is
 *   `base`..`head`, and the ones of `takenBack`.
 * - `unknown`: it cannot be told. `host-unread`: the Git host never said what was merged, or it is one
 *   that SpecFlow does not read; `merged-without-request`: the integration branch lacks work of the branch
 *   in files that no known merge brought, although a merge would bring nothing, so somebody can have merged
 *   it and taken it back;
 *   `merged-commits-missing`: the last commit of a merged change request is not in this repository;
 *   `history-rewritten`: the commits a change request brought were replaced on the branch;
 *   `git-too-old`: Git before 2.43; `merge-program`: as for the conflicts, or an attribute that is in no
 *   commit merges a file otherwise than by its lines; `failed`: Git could not say.
 */
export const BranchIntegrationSchema = Type.Union([
  state('integrated', {}),
  state('changes', {
    base: CommitShaSchema,
    paths: Paths,
    total: Count,
    /**
     * The ones of `paths` whose work was merged and is completely gone from the integration branch
     * since, such as after a revert. That work is older than `base`: its diff is
     * `takenBack.base`..`head`.
     */
    takenBack: Type.Optional(
      Type.Object(
        {
          /** The change requests that brought it; empty when only Git knows of the merge. */
          references: Type.Array(Type.String()),
          base: CommitShaSchema,
          paths: Paths,
          total: Count,
        },
        closed,
      ),
    ),
  }),
  state('unknown', {
    reason: Type.Union([
      Type.Literal('host-unread'),
      Type.Literal('merged-without-request'),
      Type.Literal('merged-commits-missing'),
      Type.Literal('history-rewritten'),
      Type.Literal('git-too-old'),
      Type.Literal('merge-program'),
      Type.Literal('failed'),
    ]),
  }),
]);
export type BranchIntegration = Static<typeof BranchIntegrationSchema>;

/**
 * Merged work of the branch that the integration branch changed or removed in part later. That is what
 * happens to code: it says nothing about the branch, and it is never a revert.
 */
export const LaterChangesSchema = Type.Object(
  {
    /** The change request that brought the work; absent when only Git knows of the merge. */
    reference: Type.Optional(Type.String()),
    /** In how many of its files. */
    files: Type.Integer({ minimum: 1 }),
  },
  closed,
);
export type LaterChanges = Static<typeof LaterChangesSchema>;

/**
 * `GET /api/specs/:specId/branch/comparison`. A client ignores an answer whose `head` or `tip` is not
 * the one it shows.
 */
export const BranchComparisonSchema = Type.Object(
  {
    /** The last commit of the branch, also while a rebase of it stops at another one. */
    head: CommitShaSchema,
    /** The integration branch it is compared with, on the remote as of the last fetch. */
    tip: CommitShaSchema,
    conflicts: PredictedConflictsSchema,
    commits: BranchHistoryCountsSchema,
    integration: BranchIntegrationSchema,
    /** One for each merge concerned, oldest first; absent when there is none, or it is not known. */
    changedLater: Type.Optional(Type.Array(LaterChangesSchema, { minItems: 1 })),
  },
  closed,
);
export type BranchComparison = Static<typeof BranchComparisonSchema>;

/**
 * `POST /api/specs/:specId/branch/comparison/conflict-patches` (reads; never writes): `head` and `tip`
 * are the ones of the comparison, `paths` some of its conflicts. `full` reads one file past the
 * 256 KiB threshold.
 */
export const ConflictPatchesRequestSchema = Type.Object(
  {
    head: CommitShaSchema,
    tip: CommitShaSchema,
    paths: Type.Array(CommitPathSchema, {
      minItems: 1,
      maxItems: COMMIT_PATCHES_BATCH_MAX,
      uniqueItems: true,
    }),
    full: Type.Optional(Type.Literal(true)),
  },
  closed,
);
export type ConflictPatchesRequest = Static<typeof ConflictPatchesRequestSchema>;

/**
 * In the request's order: each file of `head` against what the merge would leave in the checkout, with
 * its conflict markers. Answered as the files of a commit ({@link CommitFilePatchSchema}); `missing`
 * also for a file that is the same or hidden.
 */
export const ConflictPatchesSchema = Type.Object(
  {
    head: CommitShaSchema,
    tip: CommitShaSchema,
    files: Type.Array(CommitFilePatchSchema, { maxItems: COMMIT_PATCHES_BATCH_MAX }),
  },
  closed,
);
export type ConflictPatches = Static<typeof ConflictPatchesSchema>;
