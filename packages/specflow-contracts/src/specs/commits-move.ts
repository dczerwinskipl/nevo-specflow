import { Type, type Static } from 'typebox';

import { closedUnion } from '../documents/vocabulary';
import { ProjectCommitSchema } from './project-repository';

/**
 * The commits that only the local integration branch has, moved to a new branch: it gets the commit the
 * integration branch is at, and the integration branch goes back to the one of the remote.
 */

const closed = { additionalProperties: false } as const;
const Count = Type.Integer({ minimum: 0 });
const CommitId = Type.String({ pattern: '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' });
const BranchName = Type.String({ minLength: 1, maxLength: 1024 });

/** Why the commits stay where they are. No branch, commit or file has changed. */
export const CommitsMoveObstacleSchema = Type.Union([
  Type.Object(
    {
      reason: closedUnion([
        /** The project has no remote, or it has no such branch as of the last fetch. */
        'not-on-remote',
        'no-local-branch',
        /** The remote has every commit of the branch. */
        'nothing-to-move',
        /** SpecFlow or Git does not accept the name. */
        'name-refused',
        /** An agent, another SpecFlow operation or another Git process uses the branch or its checkout. */
        'busy',
        /** A merge, a rebase, a bisect or the like is not finished in the checkout. */
        'unfinished-operation',
        /**
         * The branch, or the one of the remote, is not at the commit the caller saw: read it again. In a
         * preview with `interrupted`: the settings name another integration branch than this move, whose
         * files or branch have moved already.
         */
        'changed-meanwhile',
        /**
         * The remote's commit has no usable `.nevo/config.yaml`, or one with Git off or with another
         * integration branch, or the commits install the definitions (`.nevo/definitions`) and it has none.
         * The main folder needs them.
         */
        'no-configuration-there',
      ] as const),
    },
    closed,
  ),
  Type.Object(
    {
      reason: Type.Literal('name-taken'),
      /**
       * Also by a branch Git or a file system cannot keep beside it: `fix` and `fix/a`, or another letter
       * case of the name or of a folder in it. `remote`: as of the last fetch.
       */
      where: closedUnion(['local', 'remote'] as const),
    },
    closed,
  ),
  Type.Object(
    {
      /**
       * A lock file of Git has been there for a while, as after a loss of power, and the move waits for
       * it. SpecFlow never deletes one: a person does, when no Git command runs in the repository.
       */
      reason: Type.Literal('git-lock'),
      /** Relative to the Git folder: `index.lock`, `packed-refs.lock`, `worktrees/a/index.lock`. */
      file: Type.String(),
    },
    closed,
  ),
  Type.Object(
    {
      /** SpecFlow does not touch the worktree that has the branch. */
      reason: Type.Literal('checkout-unavailable'),
      /**
       * `missing`: its folder is gone; `locked`: gone too, and kept with `git worktree lock`; `several`
       * have the branch.
       */
      cause: closedUnion(['missing', 'locked', 'several'] as const),
    },
    closed,
  ),
  Type.Object(
    {
      /**
       * `dirty`: files of the checkout are not committed. In a preview with `interrupted` they can be
       * among files that the move has half moved, which are not in `paths`: a commit would take those
       * along. `ignored-file-in-the-way`: the remote's commit
       * has files whose place ignored ones take.
       */
      reason: closedUnion(['dirty', 'ignored-file-in-the-way'] as const),
      /** Relative to the checkout, the first ones of `count`. */
      paths: Type.Array(Type.String(), { maxItems: 50 }),
      count: Count,
    },
    closed,
  ),
  Type.Object(
    {
      /**
       * The commits have files of this many active Specifications that are worked on in the checkout of
       * the branch, and would go back or leave it. One with a worktree of its own does not count.
       */
      reason: Type.Literal('active-specifications'),
      count: Count,
    },
    closed,
  ),
  Type.Object(
    {
      /**
       * This many closed Specifications of the checkout are only in these commits: the remote's commit
       * has them neither as active nor as archived, and SpecFlow does not work without their files.
       */
      reason: Type.Literal('archived-specifications'),
      count: Count,
    },
    closed,
  ),
]);
export type CommitsMoveObstacle = Static<typeof CommitsMoveObstacleSchema>;

export const CommitsMovePreviewSchema = Type.Object(
  {
    /** The project's integration branch. */
    branch: Type.String(),
    /** Absent: there is no local branch of this name. */
    head: Type.Optional(CommitId),
    /** Where the branch goes back to: `origin/main`. Absent: the remote has no such branch. */
    target: Type.Optional(Type.Object({ ref: Type.String(), head: CommitId }, closed)),
    /** The commits that move, and the ones of the remote that the branch gets. */
    ahead: Count,
    behind: Count,
    /** The newest of the `ahead` commits. */
    commits: Type.Array(ProjectCommitSchema, { maxItems: 20 }),
    /** A free name for the new branch. Absent: nothing to move, or none was found: the caller asks. */
    name: Type.Optional(Type.String()),
    /**
     * A move to `name` stopped before its end. Its commits are on that branch or still on this one, and
     * the same request finishes it.
     */
    interrupted: Type.Optional(Type.Literal(true)),
    /**
     * How many Specifications these commits archive that the remote's commit still has as active: in
     * the checkout they are active again until the new branch is merged and pulled. Absent: none, or
     * not known because of `obstacle`, or because an interrupted move has moved some files.
     */
    activeAgain: Type.Optional(Type.Integer({ minimum: 1 })),
    /** What stops the move now; the name and ignored files in the way are checked with the request. */
    obstacle: Type.Optional(CommitsMoveObstacleSchema),
  },
  closed,
);
export type CommitsMovePreview = Static<typeof CommitsMovePreviewSchema>;

/** `branch`, `head` and `target.head` of the preview, and the name of the new branch. */
export const CommitsMoveRequestSchema = Type.Object(
  { branch: BranchName, head: CommitId, target: CommitId, name: BranchName },
  closed,
);
export type CommitsMoveRequest = Static<typeof CommitsMoveRequestSchema>;

export const CommitsMoveResultSchema = Type.Union([
  Type.Object(
    {
      moved: Type.Literal(true),
      branch: Type.String(),
      /** The new branch, at `from`. */
      name: Type.String(),
      from: CommitId,
      /** Where `branch` is now. */
      to: CommitId,
    },
    closed,
  ),
  Type.Object({ moved: Type.Literal(false), obstacle: CommitsMoveObstacleSchema }, closed),
]);
export type CommitsMoveResult = Static<typeof CommitsMoveResultSchema>;
