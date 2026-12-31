import { Type, type Static } from 'typebox';

import { DocumentErrorDetailsSchema, UncommittedAttemptSchema } from '../documents/errors';
import { ExitBlockerSchema } from '../workflow/projection';
import { SecuredWorkSummarySchema, SetAsideBlockerSchema } from '../workflow/commands';
import { WorkspaceIdSchema } from '../identifiers';
import { OperationIdSchema } from '../operations/progress';
import {
  BranchChangeRequestSchema,
  ChangeRequestLink,
  ClosingObstacleSchema,
  NotIntegratedSchema,
  SpecificationClosingSchema,
} from './closing';

export const CloseUuidSchema = Type.String({
  pattern:
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$',
});
export const CloseSpecParamsSchema = Type.Object(
  { specId: CloseUuidSchema },
  { additionalProperties: false },
);
export const CloseOperationParamsSchema = Type.Object(
  { specId: CloseUuidSchema, operationId: OperationIdSchema },
  { additionalProperties: false },
);
export const CloseWorkspaceParamsSchema = Type.Object(
  { workspaceId: WorkspaceIdSchema },
  { additionalProperties: false },
);
export const CloseWorkspaceOperationParamsSchema = Type.Object(
  { workspaceId: WorkspaceIdSchema, operationId: OperationIdSchema },
  { additionalProperties: false },
);
/**
 * Person-initiated: finish Close after the content was already merged externally (e.g. a GitHub
 * squash merge), never inferred automatically. Reuses the already-integrated disposal path after
 * proving the destination already has every path the source branch changed, by content rather than
 * ancestry; a mismatch refuses `CLOSE_EXTERNAL_MERGE_MISMATCH` naming every differing path.
 */
export const FinishAfterExternalMergeSchema = Type.Optional(
  Type.Boolean({
    description:
      'Only Worktree Close: assert that the branch has already been externally integrated. The Engine still verifies full content equivalence before disposal; never inferred automatically.',
  }),
);
/**
 * What to do with the files of the worktree the Close removes. `seen` is `worktree.ask.seen` of the
 * preview or refusal that listed them; every listed file that `delete` does not name is copied.
 */
export const CloseFilesChoiceSchema = Type.Union(
  [
    Type.Object({ worktree: Type.Literal('keep') }, { additionalProperties: false }),
    Type.Object(
      {
        worktree: Type.Literal('remove'),
        delete: Type.Array(Type.String({ minLength: 1, maxLength: 4096 }), { maxItems: 200 }),
        seen: Type.String({ pattern: '^[0-9a-f]{64}$' }),
      },
      { additionalProperties: false },
    ),
  ],
  {
    description:
      'What to do with the files of the worktree the Close removes. keep: the worktree stays on disk and SpecFlow no longer uses it. remove: every file listed in worktree.ask is copied to worktree.copy.destination unless delete names it; seen is worktree.ask.seen of that list. Without it, or when the files changed since, a worktree with files to decide about is refused 409 CLOSE_FILES_NEED_DECISION before anything is changed.',
  },
);
export type CloseFilesChoice = Static<typeof CloseFilesChoiceSchema>;
const WorktreePathSchema = Type.String({ maxLength: 4096 });
/** `partial`: counting stopped, so the numbers are "at least". */
const measuredSize = {
  files: Type.Integer({ minimum: 0 }),
  bytes: Type.Integer({ minimum: 0 }),
  partial: Type.Optional(Type.Literal(true)),
};
/**
 * The files of the worktree a Close removes that are not in Git, relative to the worktree (a folder
 * ends with `/`); at most 200 entries of each `count`. `remove`: build output
 * (`git.worktrees.buildOutput`), also in `.nevo/local/scratch/`, and SpecFlow's own state, deleted
 * with it. `copy`: copied to `destination`, relative to the project folder, but what `remove` names. `ask`: the owner decides, with
 * {@link CloseFilesChoiceSchema}. `keepOnly`: the worktree cannot be removed by a Close. With
 * `too-many-files`, to decide about or to copy, `mostFilesIn` is the folder that has the most of them.
 */
export const WorktreeFilesSchema = Type.Object(
  {
    remove: Type.Object(
      {
        entries: Type.Array(
          Type.Object(
            {
              path: WorktreePathSchema,
              /**
               * Only build output below `path`, a folder in `.nevo/local/scratch/`, is deleted: `count`
               * files and folders that match `names`, patterns of `git.worktrees.buildOutput`. Absent:
               * all of `path` is.
               */
              buildOutput: Type.Optional(
                Type.Object(
                  {
                    names: Type.Array(Type.String({ maxLength: 100 }), {
                      minItems: 1,
                      maxItems: 50,
                    }),
                    count: Type.Integer({ minimum: 2 }),
                  },
                  { additionalProperties: false },
                ),
              ),
            },
            { additionalProperties: false },
          ),
          { maxItems: 200 },
        ),
        count: Type.Integer({ minimum: 0 }),
      },
      { additionalProperties: false },
    ),
    copy: Type.Object(
      {
        entries: Type.Array(
          Type.Object(
            { path: WorktreePathSchema, ...measuredSize },
            { additionalProperties: false },
          ),
          { maxItems: 200 },
        ),
        count: Type.Integer({ minimum: 0 }),
        destination: Type.String(),
      },
      { additionalProperties: false },
    ),
    ask: Type.Object(
      {
        entries: Type.Array(
          Type.Object(
            {
              path: WorktreePathSchema,
              kind: Type.Union([
                Type.Literal('untracked'),
                Type.Literal('ignored'),
                /** Tracked, but Git is told not to compare it (`skip-worktree`, `assume-unchanged`). */
                Type.Literal('hidden-change'),
                Type.Literal('local-config'),
                Type.Literal('link'),
              ]),
              ...measuredSize,
            },
            { additionalProperties: false },
          ),
          { maxItems: 200 },
        ),
        count: Type.Integer({ minimum: 0 }),
        seen: Type.String({ pattern: '^[0-9a-f]{64}$' }),
      },
      { additionalProperties: false },
    ),
    keepOnly: Type.Optional(
      Type.Union([
        Type.Literal('too-many-files'),
        /** The files to copy take more than 1 GiB. */
        Type.Literal('too-large'),
        /** A submodule, or a repository someone created inside the worktree. */
        Type.Literal('nested-repository'),
        Type.Literal('locked'),
      ]),
    ),
    mostFilesIn: Type.Optional(WorktreePathSchema),
  },
  { additionalProperties: false },
);
export type WorktreeFiles = Static<typeof WorktreeFilesSchema>;
/**
 * `cleanup-pending`: the Close is done and the folder `worktree` is still on disk. `files-in-use`: a
 * program holds a file or an agent works there; `files-need-decision`: it has files nobody decided
 * about; `worktree-changed`: a tracked file, the branch or the worktree itself changed;
 * `interrupted`: anything else, with the `code` of the error.
 *
 * `files` comes with `files-need-decision` only in the answer to a Close or its `resume`, which look
 * at the worktree. An operation that is read has no `files`; a `resume` without a decision lists them.
 */
export const CloseCleanupSchema = Type.Object(
  {
    reason: Type.Union([
      Type.Literal('files-in-use'),
      Type.Literal('files-need-decision'),
      Type.Literal('worktree-changed'),
      Type.Literal('interrupted'),
    ]),
    worktree: Type.String(),
    code: Type.Optional(Type.String()),
    files: Type.Optional(WorktreeFilesSchema),
  },
  { additionalProperties: false },
);
export type CloseCleanup = Static<typeof CloseCleanupSchema>;
export const CloseWorktreeRequestSchema = Type.Object(
  {
    operationId: OperationIdSchema,
    finishAfterExternalMerge: FinishAfterExternalMergeSchema,
    files: Type.Optional(CloseFilesChoiceSchema),
  },
  { additionalProperties: false },
);
/**
 * Specification Close never accepts `finishAfterExternalMerge` (owner decision 2026-11-20): its
 * contract requires the canonical Specification to end up archived at the destination, which this
 * mode never proves (it skips merge/integration entirely). A body that still sends it is rejected
 * here, at the schema boundary (`additionalProperties: false`), before it reaches the Engine, which
 * also refuses it explicitly (`CLOSE_EXTERNAL_MERGE_UNSUPPORTED`) for any caller that bypasses this
 * schema. Only `CloseWorktreeRequestSchema` accepts the field.
 */
export const CloseSpecificationRequestSchema = Type.Object(
  {
    operationId: OperationIdSchema,
    integrateToTargetBranch: Type.Optional(
      Type.Boolean({
        description:
          'When false, archive only without integrating. Git-off mode requires false or omitted; true is 400 CLOSE_INVALID. A replay must not flip this value.',
      }),
    ),
    securedWork: Type.Optional(
      Type.Array(
        Type.Object(
          {
            ref: Type.String({ minLength: 1, maxLength: 500 }),
            sha: Type.String({ pattern: '^[0-9a-f]{40}(?:[0-9a-f]{24})?$' }),
          },
          { additionalProperties: false },
        ),
        {
          maxItems: 1000,
          description:
            "The agents' discarded work the owner confirmed from the Close preview (its securedWork, each ref with its sha). Set-aside work is never part of it: while any exists the Close refuses 409 CLOSE_SET_ASIDE_WORK. The Close refuses 409 CLOSE_SECURED_WORK_CHANGED, deleting nothing, unless the work equals it exactly when the Close is admitted; omitted is accepted only when there is none. Exactly this set is deleted as the Close's last step before it completes (Drop and Restore are refused meanwhile); if that deletion fails, the Close stays in progress and answers 503 CLOSE_SECURED_WORK_DELETION_FAILED.",
        },
      ),
    ),
    files: Type.Optional(CloseFilesChoiceSchema),
  },
  { additionalProperties: false },
);
export type CloseSpecificationRequest = Static<typeof CloseSpecificationRequestSchema>;
/**
 * `finishAfterExternalMerge` previews a Worktree Close's external-merge finish: it reports which
 * mode was *selected* (changes the previewed `merge` shape to `not-integrated`/
 * `already-merged-externally`), not a confirmed outcome of the content-equivalence proof, which
 * only the actual Close operation performs. A query string is always text, so this is the literal
 * `'true'` (never `boolean`, unlike {@link FinishAfterExternalMergeSchema}'s JSON body field): the
 * project's Ajv instance never coerces querystring types (`coerceTypes: false`), the convention
 * already used for `recheck` on the provider catalogue query.
 */
export const CloseWorktreePreviewQuerySchema = Type.Object(
  {
    finishAfterExternalMerge: Type.Optional(
      Type.Literal('true', {
        description:
          "Only the literal query value 'true'; preview describes selected already-merged-externally mode but does not prove equivalence.",
      }),
    ),
  },
  { additionalProperties: false },
);
/**
 * `integrateToTargetBranch` previews a Specification Close's archive-only choice, as text like
 * every query value (see {@link CloseWorktreePreviewQuerySchema}).
 * Specification Close never accepts `finishAfterExternalMerge` (owner decision 2026-11-20, same as
 * {@link CloseSpecificationRequestSchema}): this schema has no such field, so a preview request
 * that sends it is rejected here, at the schema boundary, rather than silently ignored.
 */
export const CloseSpecificationPreviewQuerySchema = Type.Object(
  {
    integrateToTargetBranch: Type.Optional(
      Type.Union([Type.Literal('true'), Type.Literal('false')], {
        description:
          "The literal query value 'false' previews archiving without integration, 'true' asks for the integration; omitted leaves it to the project.",
      }),
    ),
  },
  { additionalProperties: false },
);
/**
 * What the Close merges, read at preview time. `integrates`: `sourceBranch` is merged into
 * `targetBranch`, and `commitsAhead` counts the source commits not on the target (0: nothing to
 * merge; a Specification Close adds its archive commit on top). `contentOnTarget`: the target already
 * has the content of those commits (merged outside SpecFlow, for example with a squash merge), so a
 * Specification Close brings only its archive, with a merge commit. `not-integrated`: nothing is
 * merged because the linked Specification is archived on its own branch as asked (`archive-only`)
 * or lives in the primary checkout and is archived directly on its branch (`primary-checkout`),
 * because a Worktree Close was requested with `finishAfterExternalMerge: true`
 * (`already-merged-externally`: `sourceBranch` was already merged into `targetBranch` outside this
 * Close, e.g. a GitHub squash merge; the Close proves whole-branch content equivalence instead of
 * merging again and creates no merge commit), or because Git is off for the project (`git-off`:
 * `git.enabled: false` or no `git:` block): the Specification is archived in place in `checkout`
 * (the primary checkout or its linked worktree), nothing is committed and no branch is read. The
 * archive stays uncommitted there: a linked worktree created while Git was on meets
 * `uncommitted-changes` in a later Worktree Close with Git on until the archive is committed.
 */
export const CloseMergeSchema = Type.Union(
  [
    Type.Object(
      {
        status: Type.Literal('integrates'),
        sourceBranch: Type.String(),
        targetBranch: Type.String(),
        commitsAhead: Type.Integer({ minimum: 0 }),
        contentOnTarget: Type.Optional(Type.Literal(true)),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        status: Type.Literal('not-integrated'),
        reason: Type.Union([Type.Literal('archive-only'), Type.Literal('primary-checkout')]),
        sourceBranch: Type.String(),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        status: Type.Literal('not-integrated'),
        reason: Type.Literal('already-merged-externally'),
        sourceBranch: Type.String(),
        targetBranch: Type.String(),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        status: Type.Literal('not-integrated'),
        reason: Type.Literal('git-off'),
        checkout: Type.Union([Type.Literal('primary'), Type.Literal('linked')]),
      },
      { additionalProperties: false },
    ),
  ],
  {
    description:
      'Preview interpretation: integrates is branch merge with commitsAhead; not-integrated means archive-only, primary checkout, asserted external merge or Git-off archive. A preview is not a proof of future success.',
  },
);
export type CloseMerge = Static<typeof CloseMergeSchema>;
export const ClosePreviewSchema = Type.Object(
  {
    operationId: OperationIdSchema,
    specId: CloseUuidSchema,
    kind: Type.Union([Type.Literal('worktree-close'), Type.Literal('specification-close')]),
    location: Type.Union([Type.Literal('active'), Type.Literal('archive')]),
    /**
     * The archive gets into the integration branch through a pull request of its own, which SpecFlow
     * merges. The branch has to be merged there before (`notIntegrated` of the refusal). Absent: the
     * Close merges in the project folder, or merges nothing.
     */
    via: Type.Optional(Type.Literal('pull-request')),
    /**
     * With `via`: the pull request that brought the branch there, as the host said last. Only for a
     * person with `repository.view`.
     */
    mergedRequest: Type.Optional(
      Type.Object({ reference: Type.String() }, { additionalProperties: false }),
    ),
    /**
     * With `via`, when all of the work is in the integration branch: the pull request of the branch
     * into it that is still open there, as the host said last. The Close closes it. Only for a person
     * with `repository.view`.
     */
    openChangeRequest: Type.Optional(ChangeRequestLink),
    integrationRequired: Type.Boolean(),
    merge: CloseMergeSchema,
    /**
     * Specification Close with Git: the agents' discarded work (ADR 0037) the Close deletes once it
     * succeeds, exactly these (empty: none). A preview that cannot read it is refused
     * `CLOSE_SECURED_WORK_UNREADABLE` (503).
     */
    securedWork: Type.Optional(Type.Array(SecuredWorkSummarySchema)),
    /**
     * Specification Close with Git: the agents' set-aside work (ADR 0037), which blocks the Close
     * (absent: none). A Close never deletes it: while any exists the Close refuses 409
     * `CLOSE_SET_ASIDE_WORK` until it is restored or dropped. `unreadable`: a set-aside ref no
     * attempt record names, only its ref known.
     */
    setAsideWork: Type.Optional(Type.Array(SetAsideBlockerSchema)),
    /** The files of the worktree the Close removes; absent when it removes none. */
    worktree: Type.Optional(WorktreeFilesSchema),
  },
  { $id: 'ClosePreview', additionalProperties: false },
);
export type ClosePreview = Static<typeof ClosePreviewSchema>;
/**
 * Agent Session Turns work in a checkout the Close needs. `subjectIds`: their Sessions the caller may
 * view; empty when there are only others, or none is known.
 */
export const SessionTurnBlockerSchema = Type.Object({
  kind: Type.Literal('session-turn-running'),
  subjectIds: Type.Array(Type.String(), { maxItems: 1000 }),
  message: Type.String({ maxLength: 20_000 }),
});
export type SessionTurnBlocker = Static<typeof SessionTurnBlockerSchema>;
/**
 * `GET /api/specs/:specId/close/occupancy`: the agent Session Turns that work now in the linked
 * checkout a Close of the Specification would remove, read without planning the Close (for a Close
 * the workflow already blocks). Empty when none run or the Specification has no linked checkout.
 */
export const CloseOccupancySchema = Type.Object(
  { blockers: Type.Array(SessionTurnBlockerSchema, { maxItems: 1 }) },
  { additionalProperties: false },
);
export type CloseOccupancy = Static<typeof CloseOccupancySchema>;
const CloseCheckoutRoleSchema = Type.Union([
  Type.Literal('specification'),
  Type.Literal('integration-target'),
]);
/**
 * Why a local branch is offered as the integration branch: `remote-default` (the default branch of
 * `remote`, from the local `refs/remotes/<remote>/HEAD`, never fetched), `started-from` (the
 * Specification's linked workspace was created from it; the workspace may hold other Specifications
 * too), `primary-checkout` (checked out in the primary checkout, the main folder).
 */
export const IntegrationBranchFactSchema = Type.Union([
  Type.Literal('remote-default'),
  Type.Literal('started-from'),
  Type.Literal('primary-checkout'),
]);
export type IntegrationBranchFact = Static<typeof IntegrationBranchFactSchema>;
const BlockerBranchSchema = Type.String({ minLength: 1, maxLength: 255 });
/**
 * A local branch with every fact that makes it a candidate, in fact order. Never preselected.
 * `remote` (the remote whose default branch it is) is present exactly with the `remote-default` fact.
 */
export const IntegrationBranchCandidateSchema = Type.Union([
  Type.Object(
    {
      branch: BlockerBranchSchema,
      facts: Type.Array(IntegrationBranchFactSchema, {
        minItems: 1,
        maxItems: 3,
        uniqueItems: true,
        contains: Type.Literal('remote-default'),
      }),
      remote: BlockerBranchSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      branch: BlockerBranchSchema,
      facts: Type.Array(
        Type.Union([Type.Literal('started-from'), Type.Literal('primary-checkout')]),
        { minItems: 1, maxItems: 2, uniqueItems: true },
      ),
    },
    { additionalProperties: false },
  ),
]);
export type IntegrationBranchCandidate = Static<typeof IntegrationBranchCandidateSchema>;
/**
 * One uncommitted path of an `uncommitted-changes` blocker, checkout-relative. `scope`:
 * `specification` below the Specification's own folder (`specs/active/<slug>/`: its documents,
 * manifest, Tasks and `.execution`), `other` anywhere else in the checkout (another Specification,
 * project files such as a note in the repository root).
 */
export const UncommittedPathSchema = Type.Object(
  {
    path: Type.String({ maxLength: 4096 }),
    scope: Type.Union([Type.Literal('specification'), Type.Literal('other')]),
  },
  { additionalProperties: false },
);
export type UncommittedPath = Static<typeof UncommittedPathSchema>;
/**
 * A repository precondition of a Close the owner fixes in the repository (`CLOSE_PREFLIGHT`, from the
 * preview or the Close): `checkout` is the Specification's own checkout or the one it is integrated
 * into. `uncommitted-changes` names at most 10 `paths` of `count` in the checkout registered as
 * `workspaceId`, each with its `scope` (the Specification's own first; `specificationCount` of them
 * in all are its own). A Specification Close accepts its own uncommitted Tasks and `.execution`
 * (its archive commit takes them along), so its `specification` paths are its documents and manifest;
 * any other uncommitted file of the checkout still refuses: the Close pins the checkout's HEAD, index
 * and tree and proves its archive commit (and merge) against them, so it starts from a committed
 * checkout and never commits, stashes or discards files that are not the Specification's. `integration-target-missing` (no `git.integrationTargetBranch`) names at most 50 `candidates` ordered by their first fact, and
 * `otherBranches`: at most 200 of the `otherBranchCount` remaining local branches by name, without
 * the Specification's own linked branch and branches `git.worktrees.branchPattern` names. Both may be
 * empty, and no branch (`main` included) is assumed. With Git off (`git.enabled: false` or no `git:`
 * block) a Specification Close has no repository precondition. `integration-target-branch` is the
 * checkout the Close integrates into (the primary checkout for the configured
 * `git.integrationTargetBranch`, or a pinned integration destination) on `branch` instead of
 * `expectedBranch`.
 *
 * What the branch would bring to the target, compared by commits: `other-specification-changes`
 * (files of a Specification that is not being closed; a file the target already has with the same
 * content does not count), `project-config-changed` (`.nevo/config.yaml`), `merge-conflict`.
 * `specification-folder`: the Specification folder cannot be archived for `reason`, at the
 * checkout-relative `path`. `target-behind-upstream`: `upstream`, as last fetched, has changes
 * that are on the branch and not on the local target `branch`, which has to be updated first.
 * `ignored-file-in-the-way`: the merge would overwrite files in the checkout of the target that Git
 * ignores or was told not to compare. Only the merge itself finds them, never the preview.
 * `several-merge-bases`: the branch and the target were merged into each other, and the target has to
 * be merged into the branch again. `already-merged` (Worktree Close only): the target has the changes but not the commits; `finishAfterExternalMerge` closes it.
 * `merged-through-request` (Worktree and Workspace Close only, always alone): the project brings
 * branches into the target through pull requests, so the branch is merged there and not here.
 */
export const RepositoryBlockerSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('uncommitted-changes'),
      checkout: CloseCheckoutRoleSchema,
      /**
       * The registered workspace of that checkout, where the owner commits the files; its path is
       * read from `GET /api/workspaces` (`workspace.view`), never sent here.
       */
      workspaceId: WorkspaceIdSchema,
      /** The Specification's own paths first, then the others, each group in Git's order. */
      paths: Type.Array(UncommittedPathSchema, { maxItems: 10 }),
      /** The dirty paths but those of `attempts`; 0 when every one is an attempt's. */
      count: Type.Integer({ minimum: 0 }),
      /** How many of the `count` paths are the Specification's own (`scope: 'specification'`). */
      specificationCount: Type.Integer({ minimum: 0 }),
      /**
       * Agent attempts whose commit failed (D15), each with its dirty paths: their remedy is to
       * retry the attempt commit; those paths are not in `paths` or `count`.
       */
      attempts: Type.Optional(Type.Array(UncommittedAttemptSchema, { maxItems: 8 })),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('integration-target-missing'),
      /**
       * The Specification's checkout: `linked` merges its branch into the integration branch,
       * `primary` archives directly on the integration branch in the main folder (nothing to merge).
       */
      sourceCheckout: Type.Union([Type.Literal('primary'), Type.Literal('linked')]),
      candidates: Type.Array(IntegrationBranchCandidateSchema, { maxItems: 50 }),
      otherBranches: Type.Array(BlockerBranchSchema, { maxItems: 200 }),
      otherBranchCount: Type.Integer({ minimum: 0 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('integration-target-branch'),
      expectedBranch: Type.String(),
      branch: Type.String(),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal('git-operation-in-progress'), checkout: CloseCheckoutRoleSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal('branch-detached'), checkout: CloseCheckoutRoleSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Union([
        Type.Literal('other-specification-changes'),
        Type.Literal('merge-conflict'),
        Type.Literal('ignored-file-in-the-way'),
      ]),
      /** At most 10 of `count`. */
      paths: Type.Array(Type.String({ maxLength: 4096 }), { maxItems: 10 }),
      count: Type.Integer({ minimum: 0 }),
    },
    { additionalProperties: false },
  ),
  Type.Object({ kind: Type.Literal('project-config-changed') }, { additionalProperties: false }),
  Type.Object(
    {
      kind: Type.Literal('specification-folder'),
      reason: Type.Union([
        Type.Literal('archive-exists'),
        Type.Literal('ignored-files'),
        Type.Literal('special-file'),
        Type.Literal('too-many-files'),
        Type.Literal('file-too-large'),
      ]),
      path: Type.String({ maxLength: 4096 }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal('target-behind-upstream'),
      branch: BlockerBranchSchema,
      upstream: BlockerBranchSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object({ kind: Type.Literal('several-merge-bases') }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('already-merged') }, { additionalProperties: false }),
  Type.Object({ kind: Type.Literal('merged-through-request') }, { additionalProperties: false }),
]);
export type RepositoryBlocker = Static<typeof RepositoryBlockerSchema>;
/**
 * What the person can do about a refused Close:
 * - `repository`: change something in the repository (`repository` says what);
 * - `workflow`: finish the work in `blockers`; `agent-working`: wait for the agent, or stop it;
 * - `changed-meanwhile`: check again; `unavailable`: try again;
 * - `held-by-operation`: wait for the operation in `heldBy`, or finish it;
 * - `operation-pending`: finish the earlier Close (`GET /api/specs/:specId/close/pending`);
 * - `shared-worktree`: archive only, or close the whole workspace;
 * - `files-need-decision`: decide about the files in `worktree`;
 * - `set-aside-work`: restore or drop the work in `setAsideWork`;
 * - `documents-pending`: wait for the document commits in `details`, or retry them;
 * - `not-merged`: merge the files in `paths`; `not-applicable`: nothing can be closed this way;
 * - `git-unavailable`: repair Git; `recovery`: an operator has to look at it.
 */
export const CloseRefusalReasonSchema = Type.Union([
  Type.Literal('repository'),
  Type.Literal('workflow'),
  Type.Literal('agent-working'),
  Type.Literal('changed-meanwhile'),
  Type.Literal('held-by-operation'),
  Type.Literal('operation-pending'),
  Type.Literal('shared-worktree'),
  Type.Literal('files-need-decision'),
  Type.Literal('set-aside-work'),
  Type.Literal('documents-pending'),
  Type.Literal('not-merged'),
  Type.Literal('not-applicable'),
  Type.Literal('git-unavailable'),
  Type.Literal('unavailable'),
  Type.Literal('recovery'),
]);
export type CloseRefusalReason = Static<typeof CloseRefusalReasonSchema>;
/** Why a Specification Close stopped after its archive commit (`requires-resolution`). */
export const CloseRefusalSchema = Type.Object(
  {
    code: Type.String(),
    reason: CloseRefusalReasonSchema,
    message: Type.String(),
    repository: Type.Optional(Type.Array(RepositoryBlockerSchema, { maxItems: 8 })),
  },
  { additionalProperties: false },
);
/**
 * Whether the target branch has the commit a Close merges: `pending`, or `done`, also when it was
 * merged outside SpecFlow (a squash merge brings other commits and stays `pending`). Absent: the Close
 * merges nothing (archive-only, a primary checkout, Git off), or Git could not tell. An unfinished
 * Close with `done` only has to bind the Specification to the target and remove the worktree.
 */
export const CloseMergeStateSchema = Type.Union([Type.Literal('pending'), Type.Literal('done')]);
export type CloseMergeState = Static<typeof CloseMergeStateSchema>;
export const CloseResultSchema = Type.Object(
  {
    operationId: OperationIdSchema,
    specId: CloseUuidSchema,
    kind: Type.Union([Type.Literal('worktree-close'), Type.Literal('specification-close')]),
    status: Type.Union(
      [
        Type.Literal('completed'),
        Type.Literal('cleanup-pending'),
        Type.Literal('main-pending'),
        Type.Literal('requires-resolution'),
        Type.Literal('in-progress'),
        Type.Literal('recovery-required'),
        Type.Literal('cancelled'),
      ],
      {
        description:
          'Close operation outcome: completed, cleanup-pending (closed; only its worktree is still on disk, see cleanup), main-pending (closed through a pull request; the local integration branch does not have the archive yet, see closing), requires-resolution, in-progress (also a Close through a pull request that waits, see closing), recovery-required or cancelled (only in the answer that ended a Close through a pull request; the Specification is open and the operation id is gone). Inspect/retry by unchanged operation id; do not infer Git outcome from an interrupted response.',
      },
    ),
    /**
     * With `requires-resolution`. `archived-not-merged`: the Specification is archived on its branch,
     * which is not merged. A Worktree Close with a new `operationId` merges it; `resume` does not.
     */
    reason: Type.Optional(Type.Literal('archived-not-merged')),
    mergeState: Type.Optional(CloseMergeStateSchema),
    outcome: Type.Optional(
      Type.Union([
        Type.Literal('integrated-and-removed'),
        Type.Literal('archive-only-closed'),
        Type.Literal('archived-linked-awaiting-integration'),
        Type.Literal('archived-in-primary'),
        Type.Literal('worktree-integrated-and-removed'),
        // Integrated; the worktree was left on disk and SpecFlow no longer uses it.
        Type.Literal('integrated-worktree-kept'),
        // Git is off for the project: archived in place, nothing committed or merged.
        Type.Literal('archived-without-git'),
      ]),
    ),
    cleanup: Type.Optional(CloseCleanupSchema),
    conflictPaths: Type.Optional(Type.Array(Type.String())),
    /** Only in the answer to the request that was refused; it is not read again by operation ID. */
    refusal: Type.Optional(CloseRefusalSchema),
    /** Of a Close through a pull request until it is over. SpecFlow goes on with it by itself. */
    closing: Type.Optional(SpecificationClosingSchema),
    /**
     * What came of the pull request of the branch once the Close is over; until then it is in
     * `closing`. Only for a person with `repository.view`.
     */
    branchChangeRequest: Type.Optional(BranchChangeRequestSchema),
    /** What is in its way, for `closing.standing`. */
    obstacle: Type.Optional(ClosingObstacleSchema),
    /**
     * `files` of this request was not used: the worktree is not removed yet. The decision is asked for
     * when `cleanup` says so.
     */
    filesNotUsed: Type.Optional(Type.Literal(true)),
  },
  { $id: 'CloseResult', additionalProperties: false },
);
export type CloseResult = Static<typeof CloseResultSchema>;
/** One group of a `CLOSE_BLOCKED` refusal: a workflow blocker, or running Session Turns. */
export const CloseRefusalBlockerSchema = Type.Union([ExitBlockerSchema, SessionTurnBlockerSchema]);
export type CloseRefusalBlocker = Static<typeof CloseRefusalBlockerSchema>;

export const CloseErrorSchema = Type.Object(
  {
    error: Type.String(),
    code: Type.String(),
    reason: CloseRefusalReasonSchema,
    /** What happened and what to do, for a person. No absolute path. */
    message: Type.String(),
    /** The unfinished operation that uses what the Close needs. `external`: a Turn of an agent. */
    heldBy: Type.Optional(
      Type.Object(
        {
          kind: Type.Union([
            Type.Literal('create'),
            Type.Literal('close'),
            Type.Literal('document-change'),
            Type.Literal('manual-commit'),
            Type.Literal('branch-update'),
            Type.Literal('external'),
          ]),
          operationId: Type.String(),
        },
        { additionalProperties: false },
      ),
    ),
    /** Present for `DOCUMENT_COMMITS_PENDING` (`details.cause`: `commit-pending`, `commit-failed`, ...). */
    details: Type.Optional(DocumentErrorDetailsSchema),
    /**
     * `CLOSE_BLOCKED` (409): what the Specification workflow still holds, grouped, for a list with
     * links. With the reason `agent-working`, also of `CLOSE_CONFLICT` (409): the Sessions at work.
     * `message` of a blocker is display-only.
     */
    blockers: Type.Optional(Type.Array(CloseRefusalBlockerSchema)),
    /**
     * `CLOSE_PREFLIGHT` (422): the repository preconditions the owner fixes in the repository before
     * the Close can start, all that are known at once. Absent for a preflight refusal without one.
     */
    repository: Type.Optional(Type.Array(RepositoryBlockerSchema, { maxItems: 8 })),
    /**
     * `CLOSE_EXTERNAL_MERGE_MISMATCH` (409): the paths that are missing or not yet
     * content-equivalent in the destination, naming every one known at once (at most 10 of the total).
     */
    paths: Type.Optional(Type.Array(Type.String({ maxLength: 4096 }), { maxItems: 10 })),
    /** `CLOSE_PREFLIGHT` of a Close through a pull request: the branch is not merged there. */
    notIntegrated: Type.Optional(NotIntegratedSchema),
    /**
     * `CLOSE_FILES_NEED_DECISION` (409): the worktree has files the owner has to decide about, or
     * they changed since they were shown. Close again with `files` for this list.
     */
    worktree: Type.Optional(WorktreeFilesSchema),
    /**
     * `CLOSE_SET_ASIDE_WORK` (409): the set-aside work that blocks the Close (ADR 0037), which a
     * Close never deletes; restore or drop it, then preview again.
     */
    setAsideWork: Type.Optional(Type.Array(SetAsideBlockerSchema)),
    /**
     * `CLOSE_RECOVERY_REQUIRED` (503): the Close stopped around its merge, and what Git did is not
     * proven. `resume` goes on once the checkout of `branch` is clean and on `commit`.
     * `laterCommits`: `branch` already has `commit` with later commits on top, which the person has to
     * keep on another branch before they move it back.
     */
    unfinishedMerge: Type.Optional(
      Type.Object(
        {
          branch: Type.String(),
          commit: Type.String(),
          laterCommits: Type.Optional(Type.Literal(true)),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { $id: 'CloseError', additionalProperties: false },
);
export type CloseError = Static<typeof CloseErrorSchema>;

export const CloseWorkspacePreviewSchema = Type.Object(
  {
    operationId: OperationIdSchema,
    workspaceId: WorkspaceIdSchema,
    kind: Type.Literal('workspace-close'),
    sourceBranch: Type.String(),
    targetWorkspaceId: WorkspaceIdSchema,
    targetBranch: Type.String(),
    wholeBranchIntegration: Type.Literal(true),
    occupantCount: Type.Integer({ minimum: 1 }),
    occupants: Type.Array(
      Type.Object(
        {
          specId: CloseUuidSchema,
          slug: Type.String(),
          location: Type.Union([Type.Literal('active'), Type.Literal('archive')]),
        },
        { additionalProperties: false },
      ),
    ),
    worktree: Type.Optional(WorktreeFilesSchema),
  },
  { additionalProperties: false },
);

export const CloseWorkspaceResultSchema = Type.Object(
  {
    operationId: OperationIdSchema,
    workspaceId: WorkspaceIdSchema,
    kind: Type.Literal('workspace-close'),
    status: Type.Union([
      Type.Literal('completed'),
      Type.Literal('cleanup-pending'),
      Type.Literal('requires-resolution'),
      Type.Literal('in-progress'),
      Type.Literal('recovery-required'),
    ]),
    mergeState: Type.Optional(CloseMergeStateSchema),
    outcome: Type.Optional(
      Type.Union([
        Type.Literal('worktree-integrated-and-removed'),
        Type.Literal('integrated-worktree-kept'),
      ]),
    ),
    cleanup: Type.Optional(CloseCleanupSchema),
    occupantCount: Type.Integer({ minimum: 1 }),
    conflictPaths: Type.Optional(Type.Array(Type.String())),
  },
  { $id: 'CloseWorkspaceResult', additionalProperties: false },
);

/** `POST .../close/operations/:operationId/resume`: `files` replaces the recorded decision. */
export const ResumeCloseRequestSchema = Type.Object(
  { files: Type.Optional(CloseFilesChoiceSchema) },
  { additionalProperties: false },
);
export type ResumeCloseRequest = Static<typeof ResumeCloseRequestSchema>;

/**
 * `GET /api/specs/:specId/close/pending`: the Close of the Specification that is to be finished with
 * its `resume` route, chosen by `kind`, or with a new Worktree Close when its `reason` is
 * `archived-not-merged`. Absent: there is none.
 */
export const PendingCloseSchema = Type.Object(
  { operation: Type.Optional(Type.Union([CloseResultSchema, CloseWorkspaceResultSchema])) },
  { additionalProperties: false },
);
export type PendingClose = Static<typeof PendingCloseSchema>;
