import { Type, type Static } from 'typebox';

import {
  COMMIT_PATCHES_BATCH_MAX,
  CommitChangedFileSchema,
  CommitChangesSchema,
  CommitFilePatchSchema,
  CommitPatchesRequestSchema,
} from './commit-changes';

/**
 * What a path of the checkout holds: a digest of a regular file's bytes (their SHA-256, the hash the
 * readiness of a branch update names too) or of a symbolic link's own target. Opaque to a client.
 */
export const WorktreeContentSchema = Type.String({ pattern: '^[0-9a-f]{64}$' });

/** One uncommitted file: the last commit compared with the file in the checkout. */
export const WorktreeChangedFileSchema = Type.Object(
  {
    ...CommitChangedFileSchema.properties,
    /**
     * What the path held when the list was read, the bytes only: a change of the mode alone keeps it.
     * Absent when the path holds no file (a deletion, a submodule, a repository inside the checkout,
     * whose path ends with `/`), for a hidden file and for one in a linked folder, whose lines are not
     * counted either. A deletion never has it, also when the file was taken out of the index alone and is
     * still on disk. A patches request sends it back.
     */
    content: Type.Optional(WorktreeContentSchema),
    /**
     * Git does not know the file: it is neither in the last commit nor in the index. A file that a merge
     * brought and that was taken out of the index alone is one too: the merge deletes it, and the file on
     * disk is no part of it.
     */
    untracked: Type.Optional(Type.Literal(true)),
    /**
     * Git has the path in conflict. It is then listed also when it is the same as in the last commit
     * (0 lines, no patch), and its text can have conflict markers.
     */
    unmerged: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false },
);
export type WorktreeChangedFile = Static<typeof WorktreeChangedFileSchema>;

/**
 * `GET /api/specs/:specId/git/worktree/changes`: the manifest of the uncommitted files of the
 * Specification's checkout, staged or not and untracked ones too, compared with its last commit. The
 * fields are a commit's manifest ({@link CommitChangesSchema}) without a commit, plus:
 * - `readAt`: when the files were read (ISO 8601);
 * - `readKey`: as for a commit, and it also names the last commit, so a patches request after another
 *   commit is refused (`COMMIT_READ_STALE`).
 *
 * Every file is listed, whatever their number. A file whose staged change was undone in the checkout
 * is the same as in the last commit and is not listed. The commit id of a submodule is absent on the
 * new side unless it is staged.
 */
export const WorktreeChangesSchema = Type.Object(
  {
    repository: CommitChangesSchema.properties.repository,
    readKey: CommitChangesSchema.properties.readKey,
    readAt: Type.String({ minLength: 1 }),
    totals: CommitChangesSchema.properties.totals,
    files: Type.Array(WorktreeChangedFileSchema),
  },
  { additionalProperties: false },
);
export type WorktreeChanges = Static<typeof WorktreeChangesSchema>;

/**
 * `POST /api/specs/:specId/git/worktree/patches` (reads; never writes): the patches of 1 to 15
 * uncommitted files, each with the `content` its manifest gave (absent as it was there). `full` as
 * for a commit's patches.
 */
export const WorktreePatchesRequestSchema = Type.Object(
  {
    readKey: CommitPatchesRequestSchema.properties.readKey,
    files: Type.Array(
      Type.Object(
        {
          ...CommitPatchesRequestSchema.properties.files.items.properties,
          content: Type.Optional(WorktreeContentSchema),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: COMMIT_PATCHES_BATCH_MAX },
    ),
    full: CommitPatchesRequestSchema.properties.full,
  },
  { additionalProperties: false },
);
export type WorktreePatchesRequest = Static<typeof WorktreePatchesRequestSchema>;

/**
 * One requested file: the answers of a commit's patch ({@link CommitFilePatchSchema}), or `stale`:
 * the file is no longer uncommitted, or no longer holds the `content` of the request before or after
 * its patch was read. The other files are answered as usual; the client reads the manifest again for
 * this one. `missing`: a hidden file, one in conflict that is the same as in the last commit, or a
 * repository inside the checkout.
 */
export const WorktreeFilePatchSchema = Type.Union([
  ...CommitFilePatchSchema.anyOf,
  Type.Object(
    {
      path: CommitChangedFileSchema.properties.path,
      state: Type.Literal('stale'),
    },
    { additionalProperties: false },
  ),
]);
export type WorktreeFilePatch = Static<typeof WorktreeFilePatchSchema>;

/** The patches of a request, in the request's order. */
export const WorktreePatchesSchema = Type.Object(
  { files: Type.Array(WorktreeFilePatchSchema, { maxItems: COMMIT_PATCHES_BATCH_MAX }) },
  { additionalProperties: false },
);
export type WorktreePatches = Static<typeof WorktreePatchesSchema>;
