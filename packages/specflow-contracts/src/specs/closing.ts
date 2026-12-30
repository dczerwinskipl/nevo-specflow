import { Type, type Static } from 'typebox';

import { closedUnion } from '../documents/vocabulary';
import { OperationIdSchema } from '../operations/progress';

/** A Specification Close whose archive gets into the integration branch through a pull request. */

const closed = { additionalProperties: false } as const;
export const ChangeRequestLink = Type.Object(
  { number: Type.Integer({ minimum: 1 }), url: Type.String() },
  closed,
);

/**
 * The pull request of the branch itself, when it is still open although all of its work is in the
 * integration branch. SpecFlow closes it without a comment once the archive is merged, only at the
 * commit it compared, and the closing goes on whatever comes of it.
 */
export const BranchChangeRequestSchema = Type.Object(
  {
    number: Type.Integer({ minimum: 1 }),
    url: Type.String(),
    /**
     * Absent: not settled yet. `closed`: it is not open any more. `new-commits`: left open, because it
     * got commits after the comparison. `not-closed`: not known to be closed, after a refusal, without
     * the right or without an answer. Somebody can have closed it since.
     */
    outcome: Type.Optional(closedUnion(['closed', 'new-commits', 'not-closed'] as const)),
  },
  closed,
);
export type BranchChangeRequest = Static<typeof BranchChangeRequestSchema>;

/**
 * Its parts, in their order: SpecFlow opens a pull request with nothing but the archive, waits for the
 * checks and rules of the repository, merges it, brings the merge into the local integration branch,
 * and removes the worktree.
 */
export const CLOSING_STEPS = ['request', 'waiting', 'merge', 'local-branch', 'worktree'] as const;
export type ClosingStep = (typeof CLOSING_STEPS)[number];

/** What a closing waits for. All but `ci-running` and `host-silent` last until somebody does something. */
export const CLOSING_STANDINGS = [
  /** The remote cannot be read: `auth`, `no-remote` or `no-integration-branch`. */
  'not-fetched',
  /** The archive could not be pushed; `reason` says who refused it. */
  'push-refused',
  /** The host did not open the pull request, for `reason`. */
  'request-refused',
  /** Also for 3 minutes without any check. Then an archive that surely needs none is merged. */
  'ci-running',
  /**
   * The pull request has no CI results yet, for about 3 minutes: a check waits for a person, a required
   * one has not started, an external CI reports only "pending", which it does also while it builds, or
   * the host does not say that it needs none. It goes on by itself when the results come, or when
   * somebody merges.
   */
  'ci-silent',
  'ci-failed',
  /** The account of the host may not read the checks, and without them nothing is merged. */
  'ci-unknown',
  'review',
  'host-rules',
  /** SpecFlow cannot read the host: somebody merges the pull request there. */
  'merge-by-hand',
  /** The host refused the merge for `reason`. It is asked for again after 10 minutes, or on resume. */
  'merge-refused',
  'host-silent',
  'signed-out',
  'no-access',
  'git-failed',
  /** The integration branch got another version of the Specification. */
  'specification-changed-in-main',
  /** The pull request has more than the archive. */
  'other-changes',
  'other-base',
  /** Somebody closed the pull request. */
  'request-closed',
  /** The host says merged, and the integration branch does not have it. */
  'merge-not-in-main',
  /** The files of the Specification in the worktree are not the archived ones any more. */
  'files-changed',
  /** The person who closes has no right to it any more; somebody who has it can resume. */
  'not-allowed',
  /** Closed: the local integration branch does not have the archive yet, for `reason`. */
  'main-not-level',
] as const;
export type ClosingStandingKind = (typeof CLOSING_STANDINGS)[number];

export const CLOSING_STANDING_REASONS = [
  // `not-fetched`
  'auth',
  'no-remote',
  'no-integration-branch',
  // `push-refused`
  'pre-push-hook',
  'remote',
  /** Git would push to another repository than it fetches from. */
  'other-repository',
  // `request-refused`
  'nothing-new',
  'base-not-found',
  'branch-not-found',
  // `merge-refused`
  'new-commits',
  'changed',
  'blocked',
  'not-open',
  /** It was asked for, and nothing at the host says that it runs or happened. */
  'not-confirmed',
  /** `request-refused` and `merge-refused`: the reason is a text at the host. */
  'refused',
  // `main-not-level`
  'not-fetched',
  'not-on-remote',
  'main-folder-elsewhere',
  'busy',
  'unfinished-operation',
  'dirty',
  'host-silent',
  'own-commits',
  'ignored-file-in-the-way',
  'changed-meanwhile',
  'git-failed',
  'archive-missing',
  'specification-unreadable',
  'binding-changed',
] as const;
export type ClosingStandingReason = (typeof CLOSING_STANDING_REASONS)[number];

/** How a Specification is being closed, for everybody who may see it: no path and no file name. */
export const SpecificationClosingSchema = Type.Object(
  {
    operationId: OperationIdSchema,
    step: closedUnion(CLOSING_STEPS),
    /** SpecFlow closes the pull request and ends the closing; the merge can still win. */
    cancelling: Type.Optional(Type.Literal(true)),
    startedAt: Type.String(),
    /**
     * Since when the integration branch has the archive. The Specification is closed from then on, also
     * while the last two steps go on and its files are still found in the worktree.
     */
    closedAt: Type.Optional(Type.String()),
    /** Only for a person with `repository.view`. */
    changeRequest: Type.Optional(ChangeRequestLink),
    /** Only for a person with `repository.view`. */
    branchChangeRequest: Type.Optional(BranchChangeRequestSchema),
    standing: Type.Optional(
      Type.Object(
        {
          kind: closedUnion(CLOSING_STANDINGS),
          /** Since when. */
          at: Type.String(),
          reason: Type.Optional(closedUnion(CLOSING_STANDING_REASONS)),
          /** With `main-not-level`: how many files or own commits there are. */
          count: Type.Optional(Type.Integer({ minimum: 0 })),
          /** The host is not asked again before. */
          retryAt: Type.Optional(Type.String()),
          /** Looks in a row without an answer, counted to three. `kind` is what was known before. */
          failedLooks: Type.Optional(Type.Integer({ minimum: 1 })),
        },
        closed,
      ),
    ),
    /**
     * With the standing `ci-running`, while the pull request has no check: how long SpecFlow waits for
     * the first one. Then it goes on without, so the time can be a little in the past.
     */
    firstCheckUntil: Type.Optional(Type.String()),
    /** With the step `worktree`: why the worktree is still on disk, as in `CloseCleanup`. */
    cleanup: Type.Optional(
      closedUnion([
        'files-in-use',
        'files-need-decision',
        'worktree-changed',
        'interrupted',
      ] as const),
    ),
    /** The last looks in the background ended in an error. It is in the log, and SpecFlow looks again. */
    failedAt: Type.Optional(Type.String()),
  },
  closed,
);
export type SpecificationClosing = Static<typeof SpecificationClosingSchema>;

/** What of `standing` only a person who may close is told. */
export const ClosingObstacleSchema = Type.Object(
  {
    /** With `main-not-level`: the first files in the way, relative to the project folder. */
    paths: Type.Optional(Type.Array(Type.String(), { maxItems: 10 })),
    /** With `push-refused`: what the hook or the remote printed. */
    output: Type.Optional(Type.String()),
  },
  closed,
);

/** `closing` is absent when the Specification is not being closed through a pull request. */
export const SpecificationClosingReadSchema = Type.Object(
  { closing: Type.Optional(SpecificationClosingSchema) },
  closed,
);
export type SpecificationClosingRead = Static<typeof SpecificationClosingReadSchema>;

/**
 * Why a Close through a pull request does not start: the branch is not proved to be in the integration
 * branch of the remote. Each one is one thing to do first.
 */
export const NOT_INTEGRATED_REASONS = [
  'no-remote',
  'not-fetched',
  'no-integration-branch',
  'signed-out',
  'no-access',
  'host-silent',
  /** `changeRequest` has to be merged. */
  'request-open',
  'push-first',
  /** Nothing can be pushed now, for the reason of `blocker`. */
  'push-blocked',
  'pull-first',
  'update-first',
  'agent-working',
  'request-missing',
  /** SpecFlow cannot read the host: somebody merges the branch there. */
  'merge-by-hand',
  /** It cannot be told; an update of the branch shows it. */
  'unknown',
  /** It was merged and taken back. */
  'taken-back',
  /** Only `paths` in the folder of the Specifications are missing. */
  'records-missing',
  'specification-changed-in-main',
  'other-archive-in-main',
] as const;
export type NotIntegratedReason = (typeof NOT_INTEGRATED_REASONS)[number];

export const NotIntegratedSchema = Type.Object(
  {
    reason: closedUnion(NOT_INTEGRATED_REASONS),
    /** The integration branch. */
    branch: Type.String(),
    /** Only for a person with `repository.view`. */
    changeRequest: Type.Optional(ChangeRequestLink),
    /** With `not-fetched`. */
    failure: Type.Optional(closedUnion(['unreachable', 'auth', 'timeout', 'other'] as const)),
    retryAt: Type.Optional(Type.String()),
    /** With `push-blocked`. */
    blocker: Type.Optional(
      Type.Object({ kind: Type.String(), summary: Type.String(), remedy: Type.String() }, closed),
    ),
    /** With `records-missing`: the first of `count`. */
    paths: Type.Optional(Type.Array(Type.String(), { maxItems: 10 })),
    count: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  closed,
);
export type NotIntegrated = Static<typeof NotIntegratedSchema>;
