import { Type, type Static } from 'typebox';

import { closedUnion } from './vocabulary';

/**
 * A full commit id: 40 (SHA-1) or 64 (SHA-256) lowercase hex characters. A ref name (`HEAD`, a
 * branch) or an abbreviated id is never accepted: a commit's changes are read by its exact id.
 */
export const CommitShaSchema = Type.String({ pattern: '^(?:[0-9a-f]{40}|[0-9a-f]{64})$' });

/** Most files one patches request names. */
export const COMMIT_PATCHES_BATCH_MAX = 15;
/** A patch over this many bytes is `too-large` (`threshold`) unless the request asks for it in full. */
export const COMMIT_PATCH_THRESHOLD_BYTES = 256 * 1024;
/** A patch read in full over this many bytes is `too-large` (`hard`): it is never sent. */
export const COMMIT_PATCH_HARD_BYTES = 16 * 1024 * 1024;
/**
 * A file whose manifest `additions + deletions` exceed this is large: a client asks for its patch
 * only on an explicit Load diff (`full`).
 */
export const COMMIT_PATCH_LARGE_LINES = 2000;

/** Git has no path with a NUL character, and no process takes one in an argument. */
export const CommitPathSchema = Type.String({
  minLength: 1,
  maxLength: 4096,
  pattern: '^[^\\u0000]*$',
});

/**
 * A digest of the local settings a commit's read depends on beyond the commit (the repository's
 * `$GIT_DIR/info/attributes` and diff driver settings, which Git cannot be told to ignore).
 */
const ReadKeySchema = Type.String({ pattern: '^[0-9a-f]{32}$' });
const ModeSchema = Type.String({ pattern: '^[0-7]{6}$' });
const ObjectIdSchema = Type.String({ pattern: '^(?:[0-9a-f]{40}|[0-9a-f]{64})$' });

/** `A` added, `M` modified, `D` deleted, `R` renamed, `C` copied, `T` type changed. */
export const COMMIT_CHANGE_STATUSES = ['A', 'M', 'D', 'R', 'C', 'T'] as const;
export type CommitChangeStatus = (typeof COMMIT_CHANGE_STATUSES)[number];

/** What the path holds (on its new side; the old side for a deletion). */
export const COMMIT_CHANGE_OBJECTS = ['file', 'symlink', 'submodule'] as const;

/**
 * `specflow-record`: SpecFlow's own record of the Specification (its manifest, its execution
 * state, the Task index, a Task's `task.yaml`); `code`: every other file.
 */
export const COMMIT_CHANGE_KINDS = ['code', 'specflow-record'] as const;

/** One file of a commit compared with its first parent. */
export const CommitChangedFileSchema = Type.Object(
  {
    /** Repository-relative path on the new side; the old path for a deletion. */
    path: CommitPathSchema,
    /** The source path of a rename or copy (`R`, `C` only). */
    previousPath: Type.Optional(CommitPathSchema),
    status: closedUnion(COMMIT_CHANGE_STATUSES),
    /** Lines added; 0 for a binary file. */
    additions: Type.Integer({ minimum: 0 }),
    deletions: Type.Integer({ minimum: 0 }),
    /** Git found no text diff (no line counts). */
    binary: Type.Boolean(),
    /** Git file modes (`100644`, `100755`, `120000`, `160000`); absent on a missing side. */
    oldMode: Type.Optional(ModeSchema),
    newMode: Type.Optional(ModeSchema),
    object: closedUnion(COMMIT_CHANGE_OBJECTS),
    /** Blob sizes in bytes, binary files only; absent on a missing side. */
    oldSize: Type.Optional(Type.Integer({ minimum: 0 })),
    newSize: Type.Optional(Type.Integer({ minimum: 0 })),
    /** The gitlink commit ids of a submodule, on the sides that have one. */
    submodule: Type.Optional(
      Type.Object(
        { old: Type.Optional(ObjectIdSchema), new: Type.Optional(ObjectIdSchema) },
        { additionalProperties: false },
      ),
    ),
    /**
     * The targets of a symbolic link, on the sides that are one: at most 4096 characters each
     * (`truncated` when a target is longer); a target that is not UTF-8 carries replacement
     * characters.
     */
    symlink: Type.Optional(
      Type.Object(
        {
          oldTarget: Type.Optional(Type.String({ maxLength: 4096 })),
          newTarget: Type.Optional(Type.String({ maxLength: 4096 })),
          truncated: Type.Optional(Type.Literal(true)),
        },
        { additionalProperties: false },
      ),
    ),
    kind: closedUnion(COMMIT_CHANGE_KINDS),
    /**
     * The file is hidden: its path or its previous path is excluded from reading (the Runtime's
     * sensitive file rules and the checkout's `.nevoignore`, as for the Session file viewer). Only
     * its paths, status, object and kind are given: line counts are 0 and `binary` false (not
     * reported), and it has no modes, sizes, symbolic link targets or submodule ids. A patches
     * request naming it, or a renamed file's other path, is answered `missing`.
     */
    hidden: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false },
);
export type CommitChangedFile = Static<typeof CommitChangedFileSchema>;

/**
 * `GET /api/specs/:specId/git/commits/:sha/changes`: the manifest of an agent attempt commit of the
 * Specification compared with its first parent, without patch content.
 * - `repository`: an opaque, stable identity of the Git repository the commit was read in; a
 *   client keys its caches by it together with `sha` and path.
 * - `readKey`: the read key of the repository when the manifest was read. A patches request sends
 *   it; when the repository's settings have changed since, the request is refused
 *   (`COMMIT_READ_STALE`) and the client reads the manifest again. A client keys its patches by it.
 * - `parent`: the first parent; `null` for a root commit, compared with the empty tree.
 * - `totals` count every file, SpecFlow records and hidden files included (a hidden file's lines
 *   are not counted).
 * - `files` are ordered by path.
 */
export const CommitChangesSchema = Type.Object(
  {
    repository: Type.String({ minLength: 1, maxLength: 128 }),
    readKey: ReadKeySchema,
    sha: CommitShaSchema,
    parent: Type.Union([CommitShaSchema, Type.Null()]),
    totals: Type.Object(
      {
        files: Type.Integer({ minimum: 0 }),
        additions: Type.Integer({ minimum: 0 }),
        deletions: Type.Integer({ minimum: 0 }),
      },
      { additionalProperties: false },
    ),
    files: Type.Array(CommitChangedFileSchema),
  },
  { additionalProperties: false },
);
export type CommitChanges = Static<typeof CommitChangesSchema>;

/**
 * `POST /api/specs/:specId/git/commits/:sha/patches` (reads; never writes): the unified patches of
 * 1 to 15 files of the commit, each named as its manifest names it (`previousPath` for a rename or
 * copy). `full` reads one file's patch past the 256 KiB threshold (Load diff); it needs exactly one
 * file. Paths are unique. A file is read exactly as named: a renamed file named without its
 * `previousPath` reads as created; a `previousPath` the commit does not pair with `path` reads as
 * `missing`. `readKey` is the manifest's: a request whose key is no longer the repository's is
 * refused with `COMMIT_READ_STALE`.
 */
export const CommitPatchesRequestSchema = Type.Object(
  {
    readKey: ReadKeySchema,
    files: Type.Array(
      Type.Object(
        { path: CommitPathSchema, previousPath: Type.Optional(CommitPathSchema) },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: COMMIT_PATCHES_BATCH_MAX },
    ),
    full: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false },
);
export type CommitPatchesRequest = Static<typeof CommitPatchesRequestSchema>;

/**
 * One requested file:
 * - `patch`: Git's unified patch text of the file (its `diff --git` header included, 3 context
 *   lines) and its size in bytes;
 * - `too-large`: the patch exceeds `limitBytes`, the 256 KiB `threshold` (ask again with `full`)
 *   or the 16 MiB `hard` cap of a full read (never sent). The patch's own size is not known: the
 *   read stops at the limit, so a client says "more than <limitBytes>", never a size;
 * - `missing`: the commit changes no such file (with that `previousPath`), or the file is hidden
 *   (`CommitChangedFile.hidden`): a hidden file is answered exactly as an unknown one;
 * - `unavailable`: this file's patch could not be read; the other files of the batch are not
 *   affected. `cause`: `git-timeout`, `output-limit`, `git-output-unexpected`,
 *   `repository-unavailable`, `git-unavailable` or `git-failed` (open: a client shows one generic
 *   message for a cause it does not know). Asking again may help.
 *
 * Hiding is decided for the whole request, not per file: when the exclusion rules (a `.nevoignore`
 * that exists but cannot be read) or the commit's renames and copies that pair a path with a hidden
 * one cannot be read, the whole request fails closed; no file is answered.
 *
 * A type change (a file that became a symbolic link, for example) is Git's deletion and creation of
 * the path, both in one `patch`. A file is read exactly as named: a renamed file named without its
 * `previousPath` reads as created; a `previousPath` the commit does not pair with `path` reads as
 * `missing`.
 *
 * Known limits: the caps count Git's whole output for the file's paths, including parts then left
 * out (a copy's modified source, the files of a directory that replaced the file), so a small patch
 * can rarely be `too-large`. A path containing `\` from a commit made outside Windows reads as
 * `missing` on Git for Windows; a path that is not UTF-8 (replacement characters in the manifest)
 * cannot be requested back.
 */
export const CommitFilePatchSchema = Type.Union([
  Type.Object(
    {
      path: CommitPathSchema,
      state: Type.Literal('patch'),
      patch: Type.String(),
      bytes: Type.Integer({ minimum: 0 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      path: CommitPathSchema,
      state: Type.Literal('too-large'),
      limit: closedUnion(['threshold', 'hard'] as const),
      limitBytes: Type.Integer({ minimum: 0 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { path: CommitPathSchema, state: Type.Literal('missing') },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      path: CommitPathSchema,
      state: Type.Literal('unavailable'),
      cause: Type.String({ minLength: 1, maxLength: 100 }),
    },
    { additionalProperties: false },
  ),
]);
export type CommitFilePatch = Static<typeof CommitFilePatchSchema>;

/** The patches of a request, in the request's order. */
export const CommitPatchesSchema = Type.Object(
  {
    sha: CommitShaSchema,
    files: Type.Array(CommitFilePatchSchema, { maxItems: COMMIT_PATCHES_BATCH_MAX }),
  },
  { additionalProperties: false },
);
export type CommitPatches = Static<typeof CommitPatchesSchema>;

/**
 * `GET /api/specs/:specId/git/compare/:base/:head/changes` (#428 B4): the manifest of a range of
 * the Specification's branch, the tree of `head` compared with the tree of `base`, without patch
 * content. A client pins both commits when the owner chooses the comparison (the merge base of the
 * branch and its integration branch, and the head of one of them) and sends the same two with every
 * later read, so a branch that moves meanwhile never changes what the viewer shows. The fields are
 * {@link CommitChangesSchema}'s, with `base` and `head` in place of `parent` and `sha`.
 */
export const RangeChangesSchema = Type.Object(
  {
    repository: Type.String({ minLength: 1, maxLength: 128 }),
    readKey: ReadKeySchema,
    base: CommitShaSchema,
    head: CommitShaSchema,
    totals: Type.Object(
      {
        files: Type.Integer({ minimum: 0 }),
        additions: Type.Integer({ minimum: 0 }),
        deletions: Type.Integer({ minimum: 0 }),
      },
      { additionalProperties: false },
    ),
    files: Type.Array(CommitChangedFileSchema),
  },
  { additionalProperties: false },
);
export type RangeChanges = Static<typeof RangeChangesSchema>;

/**
 * `POST /api/specs/:specId/git/compare/:base/:head/patches` (reads; never writes): the patches of
 * 1 to 15 files of the range, asked for with {@link CommitPatchesRequestSchema} and answered as a
 * commit's ({@link CommitFilePatchSchema}), in the request's order.
 */
export const RangePatchesSchema = Type.Object(
  {
    base: CommitShaSchema,
    head: CommitShaSchema,
    files: Type.Array(CommitFilePatchSchema, { maxItems: COMMIT_PATCHES_BATCH_MAX }),
  },
  { additionalProperties: false },
);
export type RangePatches = Static<typeof RangePatchesSchema>;
