import { Type, type Static } from 'typebox';

import { SpecIdSchema } from '../identifiers';
import { SessionSelectionSchema } from '../workflow/projection';
import { CloseUuidSchema, RepositoryBlockerSchema } from './close';

/**
 * Update a Specification branch from its integration branch (#264): the status (preview or open
 * update), the owner's commands and the commit list. Every refusal is machine-readable: a `code`,
 * a `reason` where one applies, and for preconditions the blockers with what, why and what to do.
 */

const closed = { additionalProperties: false } as const;
const Sha = Type.String({ pattern: '^[0-9a-f]{40}([0-9a-f]{24})?$' });
const Text = Type.String({ maxLength: 4096 });
const Path = Type.String({ minLength: 1, maxLength: 4096 });
const Paths = Type.Array(Path, { maxItems: 1000 });
const Hash = Type.String({ pattern: '^[0-9a-f]{64}$' });

/** Most files of one review: a merge has no limit of conflicts, a request has. */
export const BRANCH_UPDATE_REVIEWED_MAX = 20_000;

export const BranchUpdateSpecParamsSchema = Type.Object({ specId: SpecIdSchema }, closed);
export const BranchUpdateOperationParamsSchema = Type.Object(
  { specId: CloseUuidSchema, operationId: CloseUuidSchema },
  closed,
);

/** As {@link BranchUpdateOperationParamsSchema}, also for the Specifications of the demo. */
export const BranchUpdateStageParamsSchema = Type.Object(
  { specId: SpecIdSchema, operationId: CloseUuidSchema },
  closed,
);

export const BranchUpdateStageSchema = Type.Union([
  Type.Literal('reserved'),
  Type.Literal('merge-initiated'),
  Type.Literal('merged-clean'),
  Type.Literal('conflicts'),
  Type.Literal('staging'),
  Type.Literal('commit-initiated'),
  Type.Literal('abort-initiated'),
  Type.Literal('recovery-required'),
  Type.Literal('completed'),
  Type.Literal('aborted'),
]);
export const BranchUpdateBaseSchema = Type.Union([
  Type.Literal('git'),
  Type.Literal('start-point'),
]);
export const ConflictKindSchema = Type.Union([
  Type.Literal('content'),
  Type.Literal('binary'),
  Type.Literal('delete-modify'),
  Type.Literal('rename'),
]);
export const BranchUpdateConflictSchema = Type.Object(
  {
    path: Path,
    kind: ConflictKindSchema,
    /** The path one side renamed it from, where Git's rename detection names a single source. */
    from: Type.Optional(Path),
  },
  closed,
);

/** What an update merges: the integration branch, or the branch of the same name on the remote. */
export const BranchUpdateFromSchema = Type.Union([
  Type.Literal('integration'),
  Type.Literal('upstream'),
]);
export type BranchUpdateFrom = Static<typeof BranchUpdateFromSchema>;

/** `upstream`: the branch's own counterpart on `remote`; else the integration branch. */
const IntegrationSourceSchema = Type.Union([
  Type.Literal('pinned'),
  Type.Literal('configured'),
  Type.Literal('upstream'),
]);
const IntegrationSchema = Type.Object(
  {
    branch: Type.String(),
    source: IntegrationSourceSchema,
    /** The remote the commit was read from (`origin/main`); absent: the local branch. */
    remote: Type.Optional(Type.String()),
    commit: Sha,
  },
  closed,
);

/** The agent a resolver Session's Turn ran with, recorded when the Turn was admitted. */
export const ResolverAgentSchema = Type.Object(
  { provider: Type.String(), model: Type.Optional(Type.String()) },
  closed,
);
export const ResolverRecordSchema = Type.Object(
  {
    sessionId: Type.String(),
    recordedAt: Type.String(),
    agents: Type.Array(ResolverAgentSchema, { maxItems: 16 }),
    /** The Session's latest Turn admitted on this update: its outcome says why the agent stopped. */
    turnId: Type.Optional(Type.String()),
  },
  closed,
);

/** What holds the checkout: an agent Turn (`external`) or another SpecFlow operation. */
export const BranchUpdateHolderSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Union([
        Type.Literal('create'),
        Type.Literal('close'),
        Type.Literal('document-change'),
        Type.Literal('manual-commit'),
        Type.Literal('branch-update'),
      ]),
      operationId: Type.String(),
    },
    closed,
  ),
  Type.Object(
    {
      kind: Type.Literal('external'),
      operationId: Type.String(),
      /** The Session the Turn runs in. */
      ownerId: Type.String(),
      phase: Type.Union([
        Type.Literal('admitted'),
        Type.Literal('dispatched'),
        Type.Literal('unknown'),
      ]),
    },
    closed,
  ),
]);

/** What the owner decides about merged work the integration branch no longer has. */
export const TakenBackChoiceSchema = Type.Union([Type.Literal('keep'), Type.Literal('remove')]);
export type TakenBackChoice = Static<typeof TakenBackChoiceSchema>;

const OutcomeSchema = Type.Union([
  Type.Literal('merged'),
  Type.Literal('concluded-outside'),
  Type.Literal('aborted'),
  Type.Literal('aborted-outside'),
  Type.Literal('not-started'),
  Type.Literal('released'),
]);

/** Where one update is: what its progress shows while the request that runs it is in flight. */
export const BranchUpdateProgressSchema = Type.Object(
  {
    operationId: CloseUuidSchema,
    /**
     * Absent: the update is not reserved. The Engine still checks the branch, refused the request,
     * found the branch up to date, or never got it; or the update ended more than 7 days ago.
     */
    stage: Type.Optional(BranchUpdateStageSchema),
    /**
     * This Runtime is changing Git for the update now. `false` with a stage that Git is changed in
     * (`reserved`, `merge-initiated`, `merged-clean`, `staging`, `commit-initiated`,
     * `abort-initiated`): the process that ran it stopped, or it is another one.
     */
    running: Type.Boolean(),
    /** How it ended, with `completed` and `aborted`. */
    outcome: Type.Optional(OutcomeSchema),
  },
  closed,
);
export type BranchUpdateProgress = Static<typeof BranchUpdateProgressSchema>;

/** An update as the owner sees it. */
export const BranchUpdateOperationSchema = Type.Object(
  {
    operationId: Type.String(),
    specId: Type.String(),
    /** Every Specification of the checkout (their branch is updated together). */
    occupants: Type.Array(Type.String()),
    stage: BranchUpdateStageSchema,
    branch: Type.String(),
    head: Sha,
    integration: IntegrationSchema,
    base: BranchUpdateBaseSchema,
    bridge: Type.Optional(Type.Object({ commit: Sha, startCommit: Sha }, closed)),
    /** The merged change requests it took into account (ADR 0048), and what the owner decided. */
    merged: Type.Optional(
      Type.Object(
        {
          changes: Type.Array(Type.Object({ headCommit: Sha, mergeCommit: Sha }, closed)),
          takenBack: Type.Optional(TakenBackChoiceSchema),
        },
        closed,
      ),
    ),
    conflicts: Type.Array(BranchUpdateConflictSchema),
    resolvers: Type.Array(ResolverRecordSchema),
    outcome: Type.Optional(OutcomeSchema),
    sha: Type.Optional(Sha),
    /** Open kebab-case: why recovery is required, or why a stage was left. */
    reason: Type.Optional(Type.String()),
    /** `recovery-required`: what Git showed. */
    facts: Type.Optional(
      Type.Object(
        {
          head: Type.Optional(Type.String()),
          branch: Type.Optional(Type.String()),
          mergeHead: Type.Optional(Type.String()),
          unmerged: Type.Integer({ minimum: 0 }),
          indexLocked: Type.Boolean(),
          otherOperation: Type.Optional(Type.String()),
        },
        closed,
      ),
    ),
    createdAt: Type.String(),
    updatedAt: Type.String(),
  },
  closed,
);
export type BranchUpdateOperation = Static<typeof BranchUpdateOperationSchema>;

const OutsideChangeSchema = Type.Object(
  {
    path: Path,
    change: Type.Union([
      Type.Literal('staged'),
      Type.Literal('modified'),
      Type.Literal('untracked'),
    ]),
    /** There is something at the path, a submodule too; `false`: the merge deletes it. */
    present: Type.Boolean(),
    /**
     * As `WorktreeChangedFile.content`: which text of the file the fingerprint covers. Absent without a
     * file, for a hidden file and one in a linked folder, and for a reader who may not read the
     * uncommitted files (`canViewWorktree` of the state of the checkout).
     */
    content: Type.Optional(Hash),
  },
  closed,
);

/**
 * What the Engine checks before Continue: that the merge CAN be concluded, never that it was
 * resolved correctly; the owner confirms that by sending `reviewFingerprint`.
 */
export const ContinueReadinessSchema = Type.Object(
  {
    conflicts: Type.Array(
      Type.Object(
        {
          path: Path,
          kind: ConflictKindSchema,
          /**
           * Where it stands for Continue, the one rule every client renders: `open` (a text file
           * with markers), `resolved` (a text file edited until it has no markers, or a resolution
           * staged in the index), `choice-required` (a conflict without markers as Git left it: binary,
           * delete/modify, rename, or a text file Git does not merge; stage the version to keep or accept it as it is), `accepted` (accepted as it is).
           */
          resolution: Type.Union([
            Type.Literal('open'),
            Type.Literal('resolved'),
            Type.Literal('choice-required'),
            Type.Literal('accepted'),
          ]),
          markers: Type.Boolean(),
          unmerged: Type.Boolean(),
          /**
           * There is something at the path, a submodule too. `false`: the merge deletes it, also when it
           * was only taken out of the index and its file stays on disk.
           */
          present: Type.Boolean(),
          /** Changed since the conflicts were pinned: Abort discards it (needs a confirmation). */
          edited: Type.Boolean(),
          /** As the `content` of an outside change. */
          content: Type.Optional(Hash),
        },
        closed,
      ),
    ),
    markersRemaining: Paths,
    /** Conflicts waiting for a choice (`choice-required`): Continue refuses them. */
    choiceRequired: Paths,
    /** The conflicts accepted as Git left them (`acceptedAsIs`). */
    acceptedAsIs: Paths,
    /** Accepted paths that are no conflict waiting for a choice: the request is invalid. */
    invalidAccept: Paths,
    outsideChanges: Type.Array(OutsideChangeSchema),
    included: Type.Array(OutsideChangeSchema),
    invalidInclude: Paths,
    turnRunning: Type.Boolean(),
    ready: Type.Boolean(),
    reviewFingerprint: Hash,
  },
  closed,
);
export type ContinueReadiness = Static<typeof ContinueReadinessSchema>;

const BothSidesSchema = Type.Object(
  { count: Type.Integer({ minimum: 0 }), paths: Type.Array(Path, { maxItems: 200 }) },
  closed,
);

const WaitingAttemptSchema = Type.Object(
  {
    attemptId: Type.String(),
    specId: Type.String(),
    taskId: Type.Optional(Type.String()),
    step: Type.String(),
    attempt: Type.Integer({ minimum: 0 }),
    stepTitle: Type.String(),
    code: Type.String(),
    paths: Paths,
  },
  closed,
);

/** A precondition that does not hold: what it is (`summary`), why (`reason`), what to do (`remedy`). */
export const BranchUpdateBlockerSchema = Type.Object(
  {
    kind: Type.Union([
      Type.Literal('integration-target-missing'),
      Type.Literal('integration-branch-not-found'),
      /** `from: upstream`: the remote has no branch of this name. */
      Type.Literal('not-on-remote'),
      Type.Literal('on-integration-branch'),
      Type.Literal('branch-detached'),
      Type.Literal('git-operation-in-progress'),
      Type.Literal('uncommitted-changes'),
      Type.Literal('agent-turn'),
      Type.Literal('operation-in-progress'),
      Type.Literal('attempt-waiting'),
      Type.Literal('attempt-records-unreadable'),
      Type.Literal('branch-protected'),
      /** Of a push: the remote's push URL names another repository, or there are several. */
      Type.Literal('push-target-differs'),
      /** Of a branch by its name: SpecFlow writes to no branch of such a name; Git can. */
      Type.Literal('branch-name-refused'),
      /**
       * Of a branch by its name: it belongs to a Specification that is active or whose Close is not
       * finished. That one's page has the actions.
       */
      Type.Literal('specification-branch'),
      /** Of a branch by its name: a file could not be read that would say whether it has one. */
      Type.Literal('specifications-unknown'),
      /** Of a branch by its name: Git lists a worktree of the branch, and its folder is gone. */
      Type.Literal('worktree-missing'),
      /**
       * Of a pull or an update by the name: its files are in a worktree SpecFlow does not know, and it
       * changes none there.
       */
      Type.Literal('worktree-unmanaged'),
      /** Of an update by the name: it merges without a checkout, which needs Git 2.41. */
      Type.Literal('git-too-old'),
      /**
       * Of an update by the name: a merge in a checkout follows `settings` of the Git configuration, such
       * as a merge driver, and one without a checkout does not. The result could be another one.
       */
      Type.Literal('merge-settings'),
      Type.Literal('spec-records-changed'),
      Type.Literal('document-commits-failed'),
    ]),
    summary: Text,
    reason: Text,
    remedy: Text,
    repository: Type.Optional(RepositoryBlockerSchema),
    branch: Type.Optional(Type.String()),
    holder: Type.Optional(BranchUpdateHolderSchema),
    attempts: Type.Optional(Type.Array(WaitingAttemptSchema)),
    paths: Type.Optional(Paths),
    /** `document-commits-failed`: how many document commits failed or need recovery. */
    count: Type.Optional(Type.Integer({ minimum: 0 })),
    /** `merge-settings`: the names, such as `merge.verifysignatures`, and never the values. */
    settings: Type.Optional(Type.Array(Type.String())),
  },
  closed,
);
export type BranchUpdateBlocker = Static<typeof BranchUpdateBlockerSchema>;

/** A consequence the preview names before the update; `requiresConfirmation` ones are confirmed. */
export const BranchUpdateConsequenceSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('shared-checkout'),
      requiresConfirmation: Type.Literal(false),
      summary: Text,
      specIds: Type.Array(Type.String()),
    },
    closed,
  ),
  Type.Object(
    {
      kind: Type.Literal('secured-work-restore'),
      requiresConfirmation: Type.Literal(true),
      summary: Text,
      work: Type.Array(
        Type.Object(
          {
            specId: Type.String(),
            ref: Type.String(),
            attemptId: Type.String(),
            disposition: Type.Union([Type.Literal('set-aside'), Type.Literal('discard')]),
            step: Type.String(),
            stepTitle: Type.String(),
            paths: Paths,
          },
          closed,
        ),
      ),
    },
    closed,
  ),
  Type.Object(
    {
      kind: Type.Literal('project-home'),
      requiresConfirmation: Type.Literal(true),
      summary: Text,
      paths: Paths,
      count: Type.Integer({ minimum: 0 }),
      definitionsChanged: Type.Boolean(),
      /** Open runs that do not carry their workflow definition, which the update changes: they stop. */
      pinnedRuns: Type.Optional(
        Type.Array(
          Type.Object(
            {
              specId: Type.String(),
              taskId: Type.Optional(Type.String()),
              workflowId: Type.String(),
              state: Type.String(),
              step: Type.Optional(Type.String()),
            },
            closed,
          ),
        ),
      ),
    },
    closed,
  ),
  Type.Object(
    {
      /** Saved document changes wait for their commit: the update commits them first. */
      kind: Type.Literal('documents-pending'),
      requiresConfirmation: Type.Literal(false),
      summary: Text,
      count: Type.Integer({ minimum: 1 }),
    },
    closed,
  ),
]);

export type BranchUpdateConsequence = Static<typeof BranchUpdateConsequenceSchema>;

export const BranchUpdateStartPointSchema = Type.Union([
  Type.Object(
    {
      status: Type.Literal('available'),
      startCommit: Sha,
      startedFrom: Type.Optional(Type.String()),
      /** The local integration branch has the start commit, the remote's does not: maybe unpushed work. */
      inLocalIntegration: Type.Optional(Type.Literal(true)),
      bothSides: BothSidesSchema,
      /** Every file whose integration-branch version wins (the full set). */
      skipped: Type.Array(
        Type.Object(
          {
            path: Path,
            change: Type.String(),
            alsoChangedOnBranch: Type.Boolean(),
            integrationUnchanged: Type.Boolean(),
          },
          closed,
        ),
      ),
      specRecordsChanged: Paths,
      consequences: Type.Array(BranchUpdateConsequenceSchema),
    },
    closed,
  ),
  Type.Object(
    { status: Type.Literal('not-applicable'), reason: Type.Literal('start-in-integration') },
    closed,
  ),
  Type.Object(
    {
      status: Type.Literal('unavailable'),
      reason: Type.Union([
        Type.Literal('not-created-checkout'),
        Type.Literal('creation-not-recorded'),
        Type.Literal('no-create-commit'),
        Type.Literal('no-start-commit'),
        Type.Literal('merged-since-start'),
        Type.Literal('no-merge-base'),
      ]),
    },
    closed,
  ),
]);

const Reference = Type.String({ minLength: 1, maxLength: 64 });
/** The merged change requests of the branch that an update takes into account (ADR 0048). */
export const BranchUpdateMergedSchema = Type.Object(
  {
    /** `#82`, oldest first. */
    references: Type.Array(Reference, { minItems: 1 }),
    /**
     * Files in which the integration branch has other text in the place of their work: edited since,
     * or taken back and written anew in one commit, which look the same. Nothing is asked about them.
     */
    rewritten: Type.Optional(
      Type.Object(
        { count: Type.Integer({ minimum: 1 }), paths: Type.Array(Path, { maxItems: 200 }) },
        closed,
      ),
    ),
    /**
     * The integration branch no longer has all of their work, for example after a revert: the update
     * needs `takenBack`. The rest of the preview is the one of `keep`, or of `remove` when the work
     * cannot be kept.
     */
    takenBack: Type.Optional(
      Type.Object(
        {
          references: Type.Array(Reference, { minItems: 1 }),
          count: Type.Integer({ minimum: 1 }),
          paths: Type.Array(Path, { maxItems: 200 }),
          /** `false`: the integration branch changed the same places since. */
          canKeep: Type.Boolean(),
          remove: Type.Object(
            { bothSides: BothSidesSchema, consequences: Type.Array(BranchUpdateConsequenceSchema) },
            closed,
          ),
        },
        closed,
      ),
    ),
  },
  closed,
);

export const BranchUpdatePreviewSchema = Type.Object(
  {
    specId: Type.String(),
    workspaceId: Type.String(),
    checkout: Type.Union([Type.Literal('primary'), Type.Literal('linked')]),
    branch: Type.Optional(Type.String()),
    head: Type.Optional(Sha),
    integration: Type.Optional(
      Type.Object(
        {
          branch: Type.String(),
          source: IntegrationSourceSchema,
          /** The remote the commit was read from; absent: the local branch. */
          remote: Type.Optional(Type.String()),
          commit: Type.Optional(Sha),
        },
        closed,
      ),
    ),
    relation: Type.Optional(
      Type.Object(
        {
          ahead: Type.Integer({ minimum: 0 }),
          behind: Type.Integer({ minimum: 0 }),
          upToDate: Type.Boolean(),
          mergeBase: Type.Optional(Sha),
          bothSides: BothSidesSchema,
        },
        closed,
      ),
    ),
    /** Absent with `merged`. */
    startPoint: Type.Optional(BranchUpdateStartPointSchema),
    merged: Type.Optional(BranchUpdateMergedSchema),
    /**
     * It is not known which work of the branch was merged: the Git host was not read since the Runtime
     * started and does not answer, the commits it merged are not here, or a rebase replaced them. The
     * update works from Git alone and can lose work that was reverted after a merge. It is not blocked.
     * With `merged`: that holds only for pull requests which `merged` does not name.
     */
    mergedUnknown: Type.Optional(Type.Literal(true)),
    /**
     * With `from: upstream`: this branch was at the remote's commit before, and a rebase, an amended
     * commit or a reset took it off. The merge can bring back work that was left out then.
     */
    replacedHere: Type.Optional(Type.Literal(true)),
    blockers: Type.Array(BranchUpdateBlockerSchema),
    consequences: Type.Array(BranchUpdateConsequenceSchema),
    /** Send it back with the update: a change since makes the update refuse `BRANCH_UPDATE_STALE`. */
    fingerprint: Hash,
  },
  closed,
);
export type BranchUpdatePreview = Static<typeof BranchUpdatePreviewSchema>;

/** The branch's status: the preview, or the open update with what Git shows against it. */
/**
 * Whether the caller may change the branch (`spec.update-branch` on this Specification): without it
 * the screen shows the status and says why it offers no action. A shared checkout's other
 * Specifications are checked when a command runs.
 */
const CanUpdate = Type.Boolean();
/**
 * Whether the caller may open the branch's comparisons with its integration branch (#428 B4: the
 * branch's changes and the incoming changes since their merge base): `repository.view` at the
 * project, never a Specification- or Session-scoped grant. A client offers them only on a preview.
 */
const CanCompare = Type.Boolean();

export const BranchUpdateStatusSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('preview'),
      preview: BranchUpdatePreviewSchema,
      canUpdate: CanUpdate,
      canCompare: CanCompare,
    },
    closed,
  ),
  Type.Object(
    {
      kind: Type.Literal('operation'),
      canUpdate: CanUpdate,
      canCompare: CanCompare,
      operation: BranchUpdateOperationSchema,
      /** Git shows something else than the stage: Recover applies it. */
      observed: Type.Optional(
        Type.Union([
          Type.Literal('concluded-outside'),
          Type.Literal('aborted-outside'),
          Type.Literal('recovery-required'),
          Type.Literal('changed'),
        ]),
      ),
      readiness: Type.Optional(ContinueReadinessSchema),
    },
    closed,
  ),
]);
export type BranchUpdateStatusView = Static<typeof BranchUpdateStatusSchema>;

export const BranchUpdateStatusQuerySchema = Type.Object(
  {
    /** What the preview merges; absent: the integration branch. An open update answers either way. */
    from: Type.Optional(BranchUpdateFromSchema),
  },
  closed,
);

export const BranchUpdateRequestSchema = Type.Object(
  {
    /** Chosen by the caller: the same id replays the same update. */
    operationId: CloseUuidSchema,
    /** As in the preview; absent: the integration branch. `upstream` has no `start-point`. */
    from: Type.Optional(BranchUpdateFromSchema),
    base: Type.Optional(BranchUpdateBaseSchema),
    previewFingerprint: Hash,
    confirmConsequences: Type.Optional(Type.Boolean()),
    /** `start-point`: the start commit the owner confirms the integration branch contains. */
    confirmStartPointIntegrated: Type.Optional(Sha),
    /** Needed when the preview has `merged.takenBack`, and refused otherwise. */
    takenBack: Type.Optional(TakenBackChoiceSchema),
  },
  closed,
);
export const BranchUpdateResultSchema = Type.Union([
  Type.Object({ kind: Type.Literal('up-to-date') }, closed),
  Type.Object({ kind: Type.Literal('operation'), operation: BranchUpdateOperationSchema }, closed),
]);

export const BranchUpdateReadinessQuerySchema = Type.Object(
  {
    /** Changed paths outside the conflicts to include: repeat the parameter for each. */
    include: Type.Optional(Type.Union([Path, Paths])),
    /** Conflicts without markers kept as Git left them: repeat for each. */
    accept: Type.Optional(Type.Union([Path, Paths])),
  },
  closed,
);
export type BranchUpdateResultView = Static<typeof BranchUpdateResultSchema>;

/**
 * One file of a stopped merge as the owner was shown it: the version named by the list of uncommitted
 * files the page showed (its `content` there; the diff itself may be closed or too large to show),
 * `absent` for a deleted file, `not-shown` for a file whose readiness names no `content` though it is
 * `present`, or `unchanged` for one the displayed list of uncommitted files did not name, because it is
 * the same as in the last commit.
 */
export const ReviewedFileSchema = Type.Object(
  {
    path: Path,
    shown: Type.Union([
      Hash,
      Type.Literal('absent'),
      Type.Literal('not-shown'),
      Type.Literal('unchanged'),
    ]),
  },
  closed,
);
export type ReviewedFile = Static<typeof ReviewedFileSchema>;

export const BranchUpdateContinueRequestSchema = Type.Object(
  {
    include: Type.Optional(Paths),
    /**
     * Conflicts without markers the owner keeps as Git left them in the working
     * tree; recorded in the merge commit.
     */
    acceptedAsIs: Type.Optional(Paths),
    /** The readiness the owner reviewed: any change since refuses `review-stale`. */
    reviewFingerprint: Hash,
    /**
     * What the owner was shown of every file of the review, once each: the conflicts, those kept as they
     * are too, and the included files. The Engine compares it with what it commits: another content, a
     * file left out or one too many, `unchanged` for a file that is not as in the last commit, and
     * `not-shown` for a file the caller can read, refuse `review-stale` with the paths. Never filled from a readiness that was not shown.
     */
    reviewed: Type.Array(ReviewedFileSchema, { maxItems: BRANCH_UPDATE_REVIEWED_MAX }),
  },
  closed,
);
export const BranchUpdateAbortRequestSchema = Type.Object(
  {
    /** The owner confirmed that Abort discards the resolution edits the readiness names. */
    confirmDestructive: Type.Optional(Type.Boolean()),
  },
  closed,
);
export const BranchUpdateAbortReportSchema = Type.Object(
  {
    operation: BranchUpdateOperationSchema,
    headRestored: Type.Boolean(),
    mergeStateCleared: Type.Boolean(),
    untrackedLeft: Paths,
    modifiedLeft: Paths,
  },
  closed,
);
export type BranchUpdateAbortReport = Static<typeof BranchUpdateAbortReportSchema>;
export const BranchUpdateRecoverRequestSchema = Type.Object(
  {
    /** End a `recovery-required` update without any Git effect: SpecFlow stops tracking it. */
    release: Type.Optional(Type.Boolean()),
    /** The owner asserts the process that ran the stage is gone, where that cannot be proven. */
    confirmStopped: Type.Optional(Type.Boolean()),
  },
  closed,
);

/**
 * Resolve with agent: an ordinary Session of this Specification (a new one, or an existing one)
 * runs a Turn bound to the update, briefed by SpecFlow. Provider, model and effort as for an agent
 * step: a new Session needs a provider; an existing one keeps its own unless they are given.
 */
export const BranchUpdateResolverRequestSchema = Type.Object(
  {
    requestId: CloseUuidSchema,
    session: SessionSelectionSchema,
    provider: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    model: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    effort: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    /** The owner's note, sent after SpecFlow's brief in the same Turn. */
    message: Type.Optional(Type.String({ minLength: 1, maxLength: 8000 })),
  },
  closed,
);
export type BranchUpdateResolverRequest = Static<typeof BranchUpdateResolverRequestSchema>;
export const BranchUpdateResolverResultSchema = Type.Object(
  {
    operation: BranchUpdateOperationSchema,
    sessionId: Type.String(),
    turnId: Type.String(),
    session: Type.Union([Type.Literal('fresh'), Type.Literal('reuse')]),
  },
  closed,
);
export type BranchUpdateResolverResult = Static<typeof BranchUpdateResolverResultSchema>;

/** Stop the resolver's Turn, confirm it ended and released the checkout, then Abort. */
export const BranchUpdateStopAndAbortRequestSchema = Type.Object(
  {
    requestId: CloseUuidSchema,
    confirmDestructive: Type.Optional(Type.Boolean()),
  },
  closed,
);

/**
 * - `branch`: on the branch and not on its integration branch;
 * - `incoming`: on the integration branch and not on the branch;
 * - `outgoing`: what a push sends that is new, the commits `outgoing` of the state against the remote
 *   counts;
 * - `origin`: on the branch of the same name on the remote and not here, as of the last fetch.
 */
export const BranchCommitRangeSchema = Type.Union([
  Type.Literal('branch'),
  Type.Literal('incoming'),
  Type.Literal('outgoing'),
  Type.Literal('origin'),
]);
export type BranchCommitRange = Static<typeof BranchCommitRangeSchema>;

export const BranchCommitsQuerySchema = Type.Object(
  {
    range: BranchCommitRangeSchema,
    /**
     * Only the commits of the range with this text, in any case, in the subject, the author's name or
     * the Task, or at the start of the commit id. A cursor continues the same search.
     */
    q: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
    /** 1 to 200 (default 50). */
    limit: Type.Optional(Type.String({ pattern: '^(?:[1-9][0-9]?|1[0-9]{2}|200)$' })),
  },
  closed,
);
export type BranchCommitsQuery = Static<typeof BranchCommitsQuerySchema>;

const TrailerAgentSchema = Type.Object(
  { provider: Type.Optional(Type.String()), model: Type.Optional(Type.String()) },
  closed,
);

export const BranchCommitSchema = Type.Object(
  {
    sha: Sha,
    shortSha: Type.String(),
    subject: Type.String(),
    author: Type.Object({ name: Type.String(), email: Type.String() }, closed),
    authoredAt: Type.String(),
    parents: Type.Array(Sha),
    merge: Type.Boolean(),
    /**
     * It changes only SpecFlow's files, by the rule `outgoing.records` of the state against the remote
     * counts by. Never a merge, nor a commit that changes no file.
     */
    recordsOnly: Type.Optional(Type.Literal(true)),
    /** The SpecFlow record of a commit the Engine made; absent for any other commit. */
    specflow: Type.Optional(
      Type.Object(
        {
          kind: Type.Optional(Type.String()),
          action: Type.Optional(Type.String()),
          attempt: Type.Optional(
            Type.Object(
              {
                attemptId: Type.String(),
                step: Type.Optional(Type.String()),
                number: Type.Optional(Type.Integer({ minimum: 0 })),
              },
              closed,
            ),
          ),
          task: Type.Optional(
            Type.Object({ taskId: Type.String(), specId: Type.Optional(Type.String()) }, closed),
          ),
          agent: Type.Optional(TrailerAgentSchema),
          resolvers: Type.Array(
            Type.Object(
              { sessionId: Type.String(), agents: Type.Array(TrailerAgentSchema) },
              closed,
            ),
          ),
          integration: Type.Optional(
            Type.Object({ branch: Type.String(), commit: Type.Optional(Type.String()) }, closed),
          ),
          conflicts: Type.Optional(Type.Integer({ minimum: 0 })),
        },
        closed,
      ),
    ),
  },
  closed,
);
export const BranchCommitPageSchema = Type.Object(
  {
    range: BranchCommitRangeSchema,
    /** Only for `branch` and `incoming`. */
    integration: Type.Optional(
      Type.Object(
        { branch: Type.String(), remote: Type.Optional(Type.String()), commit: Sha },
        closed,
      ),
    ),
    head: Sha,
    /** Of the whole range, and with `q` of the commits that match. */
    total: Type.Integer({ minimum: 0 }),
    commits: Type.Array(BranchCommitSchema),
    nextCursor: Type.Optional(Type.String()),
    /**
     * Whether the caller may open the changes of every listed commit: `repository.view` at the
     * project. Attempt commits stay readable under `spec.view` where the workflow histories open them.
     */
    canViewChanges: Type.Boolean(),
  },
  closed,
);
export type BranchCommitPage = Static<typeof BranchCommitPageSchema>;

/**
 * A refusal: `code` (`BRANCH_UPDATE_*`), the Engine's `message` (what and what to do), `reason` where
 * a refusal has several (`turn-running`, `markers-remaining`, `review-stale`, ...), and the details
 * that name it: `blockers`, `paths`, `holder`, `stage`, `preview`, `startPoint`, `resolved`.
 */
export const BranchUpdateErrorSchema = Type.Object(
  {
    error: Type.String(),
    code: Type.String(),
    message: Type.Optional(Type.String()),
    reason: Type.Optional(Type.String()),
    blockers: Type.Optional(Type.Array(BranchUpdateBlockerSchema)),
    paths: Type.Optional(Paths),
    resolved: Type.Optional(Paths),
    holder: Type.Optional(BranchUpdateHolderSchema),
    stage: Type.Optional(BranchUpdateStageSchema),
    stderr: Type.Optional(Type.String()),
    /** `outside-changes`: the changed paths outside the conflicts that are not included. */
    outside: Type.Optional(Type.Array(OutsideChangeSchema)),
    /** `commit-refused`: why the Engine's commit was refused. */
    blockedBy: Type.Optional(Type.String()),
    /** `BRANCH_UPDATE_BUSY`: what is known of the process that may still run the update. */
    executor: Type.Optional(Type.String()),
    /** `BRANCH_UPDATE_UNAVAILABLE`: the missing integration branch, with its candidates. */
    blocker: Type.Optional(RepositoryBlockerSchema),
    consequences: Type.Optional(Type.Array(BranchUpdateConsequenceSchema)),
    facts: Type.Optional(
      Type.Object(
        {
          head: Type.Optional(Type.String()),
          branch: Type.Optional(Type.String()),
          mergeHead: Type.Optional(Type.String()),
          unmerged: Type.Optional(Type.Integer({ minimum: 0 })),
          indexLocked: Type.Optional(Type.Boolean()),
          otherOperation: Type.Optional(Type.String()),
        },
        closed,
      ),
    ),
    preview: Type.Optional(BranchUpdatePreviewSchema),
    startPoint: Type.Optional(BranchUpdateStartPointSchema),
  },
  { $id: 'BranchUpdateError', additionalProperties: false },
);
export type BranchUpdateErrorBody = Static<typeof BranchUpdateErrorSchema>;
