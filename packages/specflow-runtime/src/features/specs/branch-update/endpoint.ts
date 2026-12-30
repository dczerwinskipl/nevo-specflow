import {
  continueBranchUpdate,
  readCheckoutSpecifications,
  readContinueReadiness,
  recoverBranchUpdate,
  resumeBranchUpdates,
  updateBranch,
  abortBranchUpdate,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import {
  BranchCommitPageSchema,
  BranchCommitsQuerySchema,
  BranchUpdateAbortReportSchema,
  BranchUpdateAbortRequestSchema,
  BranchUpdateContinueRequestSchema,
  BranchUpdateOperationParamsSchema,
  BranchUpdateOperationSchema,
  BranchUpdateProgressSchema,
  BranchUpdateReadinessQuerySchema,
  BranchUpdateRecoverRequestSchema,
  BranchUpdateRequestSchema,
  BranchUpdateResolverRequestSchema,
  BranchUpdateResolverResultSchema,
  BranchUpdateResultSchema,
  BranchUpdateSpecParamsSchema,
  BranchUpdateStageParamsSchema,
  BranchUpdateStatusQuerySchema,
  BranchUpdateStatusSchema,
  BranchUpdateStopAndAbortRequestSchema,
  ContinueReadinessSchema,
  SpecCapabilities,
  type BranchUpdateFrom,
} from '@nevo/specflow-contracts/specs';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import type { Scope } from '@nevo/authorization';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';

import { requireCapability } from '../../auth';
import {
  authorizeSessionCapability,
  authorizeSessionWrite,
  requireStartSession,
  type SessionCoordinator,
} from '../../sessions';
import { specScope, type ProjectIdSource } from '../scope';
import { canViewWorktree } from '../worktree-access';
import { answerOfBranch, BRANCH_ERRORS } from './answer';
import { authorizeCheckout } from './authorize-checkout';
import {
  engineBranchReads,
  type BranchReads,
  type LastMergedChangesOf,
  type MergedChangesOf,
} from './reads';
import { readableReadiness, unshownFiles } from './readable-readiness';
import {
  createBranchUpdateResolver,
  engineBranchUpdatePort,
  type BranchUpdateResolver,
} from './resolver';

export interface SpecsBranchUpdateEndpointOptions {
  readonly engine?: SpecFlowEngine;
  /** Explicit reads of the branch without an Engine (the demo): they open no changes. */
  readonly reads?: BranchReads;
  /** Absent: an update takes only Git's own history into account. */
  readonly mergedChanges?: MergedChangesOf;
  /** Absent: the commits of merged change requests count as not pushed. */
  readonly lastMergedChanges?: LastMergedChangesOf;
  /** The project when there is no Engine to read it from. */
  readonly projectId?: ProjectIdSource;
  /** The Session coordinator Resolve with agent and Stop agent & abort use; absent: no agents. */
  readonly sessions?: () => SessionCoordinator | undefined;
  /** Replaces the resolver (tests). */
  readonly resolver?: BranchUpdateResolver;
}

const tags = ['Specifications'];
/** The files of a review, a path and a digest each. */
const CONTINUE_BODY_LIMIT_BYTES = 4 * 1024 * 1024;
const BASE = '/api/specs/:specId/branch-update';
const OPERATION = `${BASE}/:operationId`;
const REFUSALS =
  ' Refusals carry a machine-readable `code` (`BRANCH_UPDATE_*`), the message (what, why and what to do) and `reason` where a refusal has several; preconditions name `blockers`.';

/**
 * Update a Specification branch from its integration branch (#264): status and preview, the update,
 * the readiness read and Continue, Abort, Recover, Resolve with agent, Stop agent & abort, and the
 * branch's commit list. The reads need `spec.view`, and for the commits a push or a pull moves
 * `repository.view` at the project as the state against the remote does (ADR 0044); every change needs `spec.update-branch` on
 * every Specification of the checkout (an update of a shared checkout changes each one's branch).
 * Resolve with agent also needs what starting a write Turn needs (`session.execute-write`, never
 * Specification-scoped, with `spec.start-session` and `session.create` for a new Session or
 * `session.manage` on a chosen one); Stop agent & abort needs `session.manage` on the Session whose
 * Turn it stops.
 */
export const specsBranchUpdateEndpoint: FastifyPluginCallback<SpecsBranchUpdateEndpointOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const engine = options.engine;
  // Read per request, never at registration: a plugin must register with any Engine it is given.
  const projectId = () => engine?.context.project.projectId ?? options.projectId?.();
  const specIdOf = (request: FastifyRequest) => (request.params as { specId: string }).specId;
  const viewHandler = requireCapability({
    resource: SpecCapabilities,
    capability: SpecCapabilities.capabilities.View,
    scope: (request) => specScope(projectId(), specIdOf(request)),
  });
  /** What the reads of the repository's content need (ADR 0039). */
  const repositoryView = () => {
    const project = projectId();
    const scope: Scope = project === undefined ? {} : { projectId: project };

    return {
      resource: RepositoryCapabilities,
      capability: RepositoryCapabilities.capabilities.View,
      scope,
    } as const;
  };

  /** Never without a project: its files are the project's. */
  const mayReadRepository = (request: FastifyRequest) =>
    projectId() !== undefined && request.authz.can(repositoryView());
  /** The files of a checkout whose content the caller may not be shown. */
  const unshownFor = async (request: FastifyRequest, specId: string) =>
    unshownFiles(
      engine,
      specId,
      engine !== undefined &&
        (await canViewWorktree(request.authz, projectId(), () =>
          readCheckoutSpecifications(engine, specId),
        )),
    );
  const reads = options.reads ?? (engine ? engineBranchReads(engine) : undefined);
  const preHandler = requireCapability({
    resource: SpecCapabilities,
    capability: SpecCapabilities.capabilities.UpdateBranch,
    scope: (request) => specScope(projectId(), specIdOf(request)),
  });
  const resolver =
    options.resolver ??
    (engine
      ? createBranchUpdateResolver({
          port: engineBranchUpdatePort(engine),
          sessions: () => options.sessions?.(),
        })
      : undefined);
  /** The branch's own counterpart on the remote knows nothing of merges into another branch. */
  const mergedFor = async (
    specId: string,
    from: BranchUpdateFrom | undefined,
    { fresh }: { readonly fresh: boolean },
  ) => (from === 'upstream' ? [] : ((await options.mergedChanges?.(specId, { fresh })) ?? []));
  const principal = (request: FastifyRequest) => request.authz.readContext().subject;

  /**
   * What starting the resolver's write Turn needs, as the Session routes check it: a new Session
   * needs `spec.start-session` and `session.create`, a chosen one `session.manage`; either way
   * `session.execute-write`, never at the Specification's scope.
   */
  async function authorizeResolverSession(
    request: FastifyRequest,
    specId: string,
    session: { readonly kind: 'fresh' } | { readonly kind: 'reuse'; readonly sessionId: string },
  ): Promise<void> {
    const coordinator = options.sessions?.();
    const project = projectId();
    if (!coordinator || project === undefined) {
      // No Sessions: the resolver refuses before anything runs.
      return;
    }

    if (session.kind === 'reuse') {
      const identity = await authorizeSessionCapability(
        request,
        coordinator,
        session.sessionId,
        SessionCapabilities.capabilities.Manage,
      );
      authorizeSessionWrite(request, identity);

      return;
    }

    requireStartSession(request.authz, project, specId);
    authorizeSessionWrite(request, { projectId: project });
  }

  /** Runs `action` with the Engine, answering a refusal with its status and body. */
  const answer = <T>(
    reply: FastifyReply,
    action: (engine: SpecFlowEngine, resolver: BranchUpdateResolver) => Promise<T>,
  ) => answerOfBranch(reply, engine && resolver && (() => action(engine, resolver)));

  /** As {@link answer} for a read of the branch. */
  const answerRead = <T>(reply: FastifyReply, action: (reads: BranchReads) => Promise<T>) =>
    answerOfBranch(reply, reads && (() => action(reads)));

  // Updates a crash left in a stage the Engine was changing Git in are decided from Git evidence
  // once the server listens; `conflicts` and `recovery-required` wait for the owner.
  if (engine) {
    app.addHook('onListen', (hookDone) => {
      void resumeBranchUpdates(engine).catch((error: unknown) => {
        app.log.warn({ err: error }, 'Interrupted branch updates were not resumed.');
      });
      hookDone();
    });
  }

  typed.get(
    BASE,
    {
      preHandler: viewHandler,
      schema: {
        tags,
        summary: 'Read the branch update status of a Specification',
        description:
          "The open update of the Specification's checkout with what Git shows against it (and, waiting in conflicts, the readiness with nothing included), or the preview: the branch against its integration branch, blockers (what, why, what to do), consequences (with the workflow runs a Project Home update stops), the start-point option and the fingerprint the update sends back, and whether the caller may change the branch (`canUpdate`) and open its comparisons with the integration branch (`canCompare`: `repository.view` at the project scope `{projectId}`; a Specification- or Session-scoped grant does not count). A pure read: queued document changes of the checkout are named (`documents-pending`, committed by the update first), and failed document commits are the `document-commits-failed` blocker; nothing is committed here. With `from=upstream` the preview merges the branch of the same name on the project's Git remote as of the last fetch instead (a diverged branch); it has no start-point option, and `replacedHere` says that this branch was at the remote's commit before a rebase, an amended commit or a reset here, so the merge can bring back work that was left out then. `merged` names the pull requests of the branch that the Git host says were merged into the integration branch and whose merge the branch does not have yet, also after a squash or rebase (the host is waited for at most 3 seconds, then what it said last counts): their work is not merged a second time, and the start-point option is absent. `merged.rewritten` names the files in which it has other text in the place of that work; nothing is asked about them. `merged.takenBack`: the integration branch no longer has all of that work. Commits they brought that no branch of the remote has any more are fetched (at most 10 seconds each); nothing else here uses the network. `mergedUnknown`: of a pull request of the branch it is not known which of its work the branch has, because the host was not read since the Runtime started and does not answer, such commits could not be fetched, or a rebase or an amended commit replaced them on the branch and no commit has only that work. The update then works from Git alone for it; `merged` names the others and can be there at the same time." +
          REFUSALS,
        params: BranchUpdateSpecParamsSchema,
        querystring: BranchUpdateStatusQuerySchema,
        response: { 200: BranchUpdateStatusSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) =>
      answerRead(reply, async (current) => {
        const { specId } = request.params;
        const status = await current.status(
          specId,
          request.query.from,
          // Not asked for with an open update: that one is already decided.
          () => mergedFor(specId, request.query.from, { fresh: false }),
        );
        const canUpdate = request.authz.can({
          resource: SpecCapabilities,
          capability: SpecCapabilities.capabilities.UpdateBranch,
          scope: specScope(projectId(), specId),
        });
        const canCompare = mayReadRepository(request);

        return {
          ...status,
          ...(status.kind === 'operation' && status.readiness !== undefined
            ? {
                readiness: readableReadiness(status.readiness, await unshownFor(request, specId)),
              }
            : {}),
          canUpdate,
          canCompare,
        };
      }),
  );

  typed.post(
    BASE,
    {
      preHandler,
      schema: {
        tags,
        summary: 'Update the branch of a Specification from its integration branch',
        description:
          'Rechecks the preview the owner saw (`previewFingerprint`; a change refuses BRANCH_UPDATE_STALE with the new preview; the Git host is asked anew for this, and what it said last counts when it does not answer in 3 seconds), merges, and commits a clean merge in the same request; a merge with conflicts stops in `conflicts` and waits for Continue or Abort. Consequences that need a confirmation need `confirmConsequences`; `base: start-point` needs `confirmStartPointIntegrated` naming the start commit; a preview with `merged.takenBack` needs `takenBack`, `keep` or `remove`. `from: upstream` merges the branch of the same name on the Git remote as of the last fetch instead, with the preview read with `from=upstream`. The same `operationId` replays the same update.' +
          REFUSALS,
        params: BranchUpdateSpecParamsSchema,
        body: BranchUpdateRequestSchema,
        response: { 200: BranchUpdateResultSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) =>
      answer(reply, async (current) => {
        await authorizeCheckout(request, current, request.params.specId, 'UpdateBranch');

        return updateBranch(
          current,
          {
            specId: request.params.specId,
            operationId: request.body.operationId,
            ...(request.body.from !== undefined ? { from: request.body.from } : {}),
            base: request.body.base ?? 'git',
            previewFingerprint: request.body.previewFingerprint,
            ...(request.body.confirmConsequences !== undefined
              ? { confirmConsequences: request.body.confirmConsequences }
              : {}),
            ...(request.body.confirmStartPointIntegrated !== undefined
              ? { confirmStartPointIntegrated: request.body.confirmStartPointIntegrated }
              : {}),
            merged: await mergedFor(request.params.specId, request.body.from, { fresh: true }),
            ...(request.body.takenBack !== undefined ? { takenBack: request.body.takenBack } : {}),
          },
          {},
          { flushDocumentCommits: true },
        );
      }),
  );

  typed.get(
    `${OPERATION}/stage`,
    {
      preHandler: viewHandler,
      schema: {
        tags,
        summary: 'Read the stage of a branch update',
        description:
          'For the progress of an update while its request is in flight: only the durable stage, without the preview and without a Git process, so it can be read often. No `stage`: the update is not reserved (the Engine still checks the branch, refused the request, found the branch up to date or never got the request; an update that ended is known for 7 days). An update that has just ended answers its last stage with `outcome`; one that stopped in conflicts answers `conflicts`. After a restart in the middle the stage is the one written before the Runtime stopped, with `running: false` until the Runtime decides the update from Git evidence; when it cannot, the stage stays and the owner recovers the update. The status read says the rest.' +
          REFUSALS,
        params: BranchUpdateStageParamsSchema,
        response: { 200: BranchUpdateProgressSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) => answerRead(reply, (current) => current.progress(request.params)),
  );

  typed.get(
    `${OPERATION}/readiness`,
    {
      preHandler: viewHandler,
      schema: {
        tags,
        summary: 'Read the readiness of a branch update to continue',
        description:
          'What the Engine checks before Continue with the given `include` paths: markers left, conflicts waiting for a choice (with `accept` paths kept as Git left them), changed paths outside the conflicts, a running agent Turn, and the `reviewFingerprint` Continue sends back. `content` of a file is a digest of what it holds, only for a caller who may read the uncommitted changes (`canViewWorktree` of the state of the checkout) and never for a file hidden there; the fingerprint covers those files all the same. It says the merge CAN be concluded, never that it was resolved correctly.' +
          REFUSALS,
        params: BranchUpdateOperationParamsSchema,
        querystring: BranchUpdateReadinessQuerySchema,
        response: { 200: ContinueReadinessSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) =>
      answer(reply, async (current) => {
        const { include, accept } = request.query;
        const list = (value: string | string[]) => (typeof value === 'string' ? [value] : value);

        const readiness = await readContinueReadiness(current, {
          ...request.params,
          ...(include !== undefined ? { include: list(include) } : {}),
          ...(accept !== undefined ? { acceptedAsIs: list(accept) } : {}),
        });

        return readableReadiness(readiness, await unshownFor(request, request.params.specId));
      }),
  );

  typed.post(
    `${OPERATION}/continue`,
    {
      preHandler,
      bodyLimit: CONTINUE_BODY_LIMIT_BYTES,
      schema: {
        tags,
        summary: 'Continue a branch update after its conflicts are resolved',
        description:
          'The owner confirms the reviewed result with its `reviewFingerprint` and with `reviewed`, what was shown of every conflict and included file: the version named by the list of uncommitted files the client showed (`content` there), `absent` for a deleted file, `not-shown` where the readiness names no `content` of a present file, or `unchanged` for a file that is as in the last commit, so that the list of the uncommitted files does not name it. The Engine compares it with what it commits, and refuses `review-stale` with the `paths` of the files that have another content, were left out, are not of the review, or were not shown although the caller may read them. It stages exactly the conflicts and the included paths and commits the merge. Conflicts without markers that Git left unresolved (binary, delete/modify, rename, text files Git does not merge) need their version staged, or `acceptedAsIs` (recorded in the commit). Refused (BRANCH_UPDATE_CONTINUE_BLOCKED) with `turn-running`, `markers-remaining`, `choice-required`, `outside-changes`, `index-changed`, `staging-failed` (Git would not stage the files or not in time, as when a clean filter fails; the readiness is then not `ready` and names no path), `unmerged-remaining` or `review-stale`.' +
          REFUSALS,
        params: BranchUpdateOperationParamsSchema,
        body: BranchUpdateContinueRequestSchema,
        response: { 200: BranchUpdateOperationSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) =>
      answer(reply, async (current, resolve) => {
        await authorizeCheckout(request, current, request.params.specId, 'UpdateBranch');
        resolve.assertNotStopping(request.params.operationId);

        return continueBranchUpdate(current, {
          ...request.params,
          reviewFingerprint: request.body.reviewFingerprint,
          reviewed: request.body.reviewed,
          cannotShow: await unshownFor(request, request.params.specId),
          ...(request.body.include !== undefined ? { include: request.body.include } : {}),
          ...(request.body.acceptedAsIs !== undefined
            ? { acceptedAsIs: request.body.acceptedAsIs }
            : {}),
        });
      }),
  );

  typed.post(
    `${OPERATION}/abort`,
    {
      preHandler,
      schema: {
        tags,
        summary: 'Abort a branch update',
        description:
          "Runs `git merge --abort` while no agent Turn holds the checkout; resolution edits need `confirmDestructive`. Reports what it verified and the files it left (never deleted). Git refusing the abort keeps the update in conflicts (`abort-refused`, with Git's message and the paths)." +
          REFUSALS,
        params: BranchUpdateOperationParamsSchema,
        body: BranchUpdateAbortRequestSchema,
        response: { 200: BranchUpdateAbortReportSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) =>
      answer(reply, async (current, resolve) => {
        await authorizeCheckout(request, current, request.params.specId, 'UpdateBranch');
        resolve.assertNotStopping(request.params.operationId);

        return abortBranchUpdate(current, {
          ...request.params,
          ...(request.body.confirmDestructive !== undefined
            ? { confirmDestructive: request.body.confirmDestructive }
            : {}),
        });
      }),
  );

  typed.post(
    `${OPERATION}/recover`,
    {
      preHandler,
      schema: {
        tags,
        summary: 'Check a branch update again from Git evidence',
        description:
          'Decides the stage from what Git shows (a crash, a merge committed or aborted with plain Git). `release` ends a recovery-required update without any Git effect; `confirmStopped` asserts that the process that ran a stage is gone where that cannot be proven.' +
          REFUSALS,
        params: BranchUpdateOperationParamsSchema,
        body: BranchUpdateRecoverRequestSchema,
        response: { 200: BranchUpdateOperationSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) =>
      answer(reply, async (current, resolve) => {
        await authorizeCheckout(request, current, request.params.specId, 'UpdateBranch');
        resolve.assertNotStopping(request.params.operationId);

        return recoverBranchUpdate(current, {
          ...request.params,
          ...(request.body.release !== undefined ? { release: request.body.release } : {}),
          ...(request.body.confirmStopped !== undefined
            ? { confirmStopped: request.body.confirmStopped }
            : {}),
        });
      }),
  );

  typed.post(
    `${OPERATION}/resolver`,
    {
      preHandler,
      schema: {
        tags,
        summary: 'Resolve the conflicts of a branch update with an agent',
        description:
          "A new or an existing Session of this Specification becomes the update's resolver and runs a Turn bound to it, with SpecFlow's brief (the conflicts and their kinds, what to do, what never to do, how to report) and the owner's note. Provider, model and effort as for an agent step; a new Session needs a provider. The Turn's provider and model are recorded on the update when it is admitted. The owner concludes the update (Continue or Abort)." +
          REFUSALS,
        params: BranchUpdateOperationParamsSchema,
        body: BranchUpdateResolverRequestSchema,
        response: { 200: BranchUpdateResolverResultSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) =>
      answer(reply, async (current, resolve) => {
        await authorizeCheckout(request, current, request.params.specId, 'UpdateBranch');
        await authorizeResolverSession(request, request.params.specId, request.body.session);

        return resolve.resolveWithAgent({
          ...request.params,
          principal: principal(request),
          requestId: request.body.requestId,
          session: request.body.session,
          ...(request.body.provider !== undefined ? { provider: request.body.provider } : {}),
          ...(request.body.model !== undefined ? { model: request.body.model } : {}),
          ...(request.body.effort !== undefined ? { effort: request.body.effort } : {}),
          ...(request.body.message !== undefined ? { message: request.body.message } : {}),
        });
      }),
  );

  typed.post(
    `${OPERATION}/stop-and-abort`,
    {
      preHandler,
      schema: {
        tags,
        summary: "Stop the resolver agent's Turn and abort the branch update",
        description:
          "Stops the agent's Turn in the checkout, waits for positive evidence that it ended and released the checkout, then aborts (resolution edits need `confirmDestructive`). Without that evidence it refuses BRANCH_UPDATE_ABORT_BLOCKED (`turn-not-stopped`, `turn-outcome-unknown`) and the update stays open: check the Turn's outcome in its Session, then abort. While it stops, every other change of the update is refused (`stopping`)." +
          REFUSALS,
        params: BranchUpdateOperationParamsSchema,
        body: BranchUpdateStopAndAbortRequestSchema,
        response: { 200: BranchUpdateAbortReportSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) =>
      answer(reply, async (current, resolve) => {
        await authorizeCheckout(request, current, request.params.specId, 'UpdateBranch');

        return resolve.stopAndAbort({
          ...request.params,
          principal: principal(request),
          requestId: request.body.requestId,
          ...(request.body.confirmDestructive !== undefined
            ? { confirmDestructive: request.body.confirmDestructive }
            : {}),
          authorizeHolder: async (sessionId) => {
            const coordinator = options.sessions?.();
            if (coordinator) {
              await authorizeSessionCapability(
                request,
                coordinator,
                sessionId,
                SessionCapabilities.capabilities.Manage,
              );
            }
          },
        });
      }),
  );

  typed.get(
    '/api/specs/:specId/branch/commits',
    {
      preHandler: viewHandler,
      schema: {
        tags,
        summary: "List the commits of a Specification's branch",
        description:
          "`range=branch`: the branch's own commits since it left its integration branch; `range=incoming`: what an update would bring in; `range=outgoing`: what a push sends that is new, the commits `outgoing` of `/api/specs/{specId}/branch/remote` counts; `range=origin`: what the branch of the same name on the remote has and this one does not, as of the last fetch (nothing is fetched). The last two need `repository.view` at the project scope `{projectId}` too, and are empty without a remote or with a detached HEAD. Newest first, `limit` at a time, the next ones with `cursor`; `total` counts the whole range. `q` keeps the commits with this text in the subject, the author's name or the Task, or at the start of the commit id: the whole range is searched, and `total` counts the matches. When the range changed since the cursor it is 409 `BRANCH_UPDATE_STALE`: list from the start. `recordsOnly` marks a commit that changes only `specs/`; each Engine commit carries its SpecFlow record (kind, attempt, Task, agent, resolver Sessions). `canViewChanges`: the caller may open the changes of every listed commit, `repository.view` at `{projectId}` (a Specification- or Session-scoped grant does not count)." +
          REFUSALS,
        params: BranchUpdateSpecParamsSchema,
        querystring: BranchCommitsQuerySchema,
        response: { 200: BranchCommitPageSchema, ...BRANCH_ERRORS },
      },
    },
    (request, reply) =>
      answerRead(reply, async (current) => {
        const { specId } = request.params;
        const { range, q, limit, cursor } = request.query;
        if (range === 'outgoing' || range === 'origin') {
          request.authz.require(repositoryView());
        }

        const page = await current.commits({
          specId,
          range,
          ...(q !== undefined ? { search: q } : {}),
          ...(limit !== undefined ? { limit: Number(limit) } : {}),
          ...(cursor !== undefined ? { cursor } : {}),
          ...(range === 'outgoing'
            ? { merged: (await options.lastMergedChanges?.(specId)) ?? [] }
            : {}),
        });

        return {
          ...page,
          canViewChanges: mayReadRepository(request),
        };
      }),
  );

  done();
};
