import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import {
  BranchComparisonSchema,
  BranchUpdateSpecParamsSchema,
  ConflictPatchesRequestSchema,
  ConflictPatchesSchema,
  SpecCapabilities,
} from '@nevo/specflow-contracts/specs';
import type { SpecFlowEngine } from '@nevo/specflow-engine';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyPluginCallback, FastifyRequest } from 'fastify';

import { requireCapability } from '../../auth';
import { specScope, type ProjectIdSource } from '../scope';
import { answerOfBranch, BRANCH_ERRORS } from './answer';
import { engineBranchReads, type BranchReads, type MergedChangesOf } from './reads';

export interface SpecsBranchComparisonEndpointOptions {
  readonly engine?: SpecFlowEngine;
  /** Explicit reads of the branch without an Engine (the demo). */
  readonly reads?: BranchReads;
  /** Absent: what was merged is known from Git's own history alone. */
  readonly mergedChanges?: MergedChangesOf;
  /** The project when there is no Engine to read it from. */
  readonly projectId?: ProjectIdSource;
}

const tags = ['Specifications'];
const COMPARISON = '/api/specs/:specId/branch/comparison';

/**
 * A Specification's branch against its integration branch (ADR 0048, decisions 21 and 22). The
 * comparison names files, as the branch update status does, and needs `spec.view`; the content of the
 * conflicts also needs `repository.view` at the project (ADR 0039).
 */
export const specsBranchComparisonEndpoint: FastifyPluginCallback<
  SpecsBranchComparisonEndpointOptions
> = (app, options, done) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const { engine } = options;
  const reads = options.reads ?? (engine ? engineBranchReads(engine) : undefined);
  const projectId = () => engine?.context.project.projectId ?? options.projectId?.();
  const mergedOf = async (specId: string) =>
    (await options.mergedChanges?.(specId, { fresh: false, strict: true })) ?? [];
  const view = requireCapability({
    resource: SpecCapabilities,
    capability: SpecCapabilities.capabilities.View,
    scope: (request: FastifyRequest) =>
      specScope(projectId(), (request.params as { specId: string }).specId),
  });
  const viewRepository = requireCapability({
    resource: RepositoryCapabilities,
    capability: RepositoryCapabilities.capabilities.View,
    scope: (): Readonly<Record<string, string>> => {
      const project = projectId();

      return project === undefined ? {} : { projectId: project };
    },
  });

  typed.get(
    COMPARISON,
    {
      onRequest: view,
      schema: {
        tags,
        summary: "Compare a Specification's branch with its integration branch",
        description:
          "What the branch has that its integration branch does not, as of the last fetch, between the two commits `head` and `tip`. History and content are two answers. `commits` counts the commits that are not in the history of the integration branch; after a squash or a rebase they stay there although their work was merged, so `merged` names the pull requests that brought them and `rest` counts the others; none of these numbers says that a commit waits for something. `integration` is decided by the content, from a simulated merge: `integrated` (a merge would bring nothing, and no merged work is known to be completely gone), `changes` (the files the integration branch does not have as the branch changed them, whose diff is `base`..`head`; `takenBack` names those of them whose work was merged and is completely gone from the integration branch since, by a revert or because somebody removed it, whose diff is `takenBack.base`..`head`), or `unknown` with a `reason` whenever `integrated` could be wrong: `host-unread`, `merged-without-request`, `merged-commits-missing`, `history-rewritten`, `git-too-old` (before 2.43), `merge-program` (the Git configuration has a merge driver, which a read does not start) or `failed`. `changedLater` counts for each merge the files in which a part of its work was changed or removed on the integration branch later: a detail, neither a revert nor a reason to do anything. SpecFlow's own records of the checkout's Specifications do not count. `conflicts` are the files Update branch would stop at now: `none`, `exact`, or `unknown` with `git-too-old` (before 2.38), `merge-program` or `failed`. A list has at most 10,000 paths, sorted, and `total` counts all of them. The pull requests are those of the branch update status, read as there; when the project has a remote whose host cannot be read, they are not known (`host-unread`). Commits only: uncommitted files do not count, and during a rebase the branch is compared as it was before. The merge runs outside the checkout and its objects go to a temporary folder: no branch, index or file changes. Commits of a merged pull request that are missing here can be fetched first. Without an integration branch, or without a commit on one side, 409 `BRANCH_UPDATE_BLOCKED`. Needs `spec.view`.",
        params: BranchUpdateSpecParamsSchema,
        response: { 200: BranchComparisonSchema, ...BRANCH_ERRORS },
      },
    },
    ({ params: { specId } }, reply) =>
      answerOfBranch(
        reply,
        reads && (async () => reads.comparison(specId, await mergedOf(specId))),
      ),
  );

  typed.post(
    `${COMPARISON}/conflict-patches`,
    {
      onRequest: [view, viewRepository],
      config: { clientRead: true },
      schema: {
        tags,
        summary: 'Read the predicted conflicts of an update of a branch',
        description:
          "What the merge of the comparison would leave in 1 to 15 files, as a patch against the branch's own file, with Git's conflict markers. `head` and `tip` are those of the comparison: when either branch has moved on it is 409 `BRANCH_UPDATE_STALE`, and the client reads the comparison again. The files are answered in the request's order and one by one, as those of the commit patches: `patch`, `missing` (the merge leaves the file as it is, or it is hidden), `too-large` or `unavailable`; `full` reads one file past the 256 KiB threshold. When the merge cannot be simulated, 409 `BRANCH_UPDATE_BLOCKED` with the reason `merge-not-simulated`. A POST because a batch of long paths does not fit a URL: it reads and never writes. Needs `spec.view`, and `repository.view` at the project scope `{projectId}` (a Specification- or Session-scoped grant does not count).",
        params: BranchUpdateSpecParamsSchema,
        body: ConflictPatchesRequestSchema,
        response: { 200: ConflictPatchesSchema, ...BRANCH_ERRORS },
      },
    },
    ({ params: { specId }, body }, reply) =>
      answerOfBranch(
        reply,
        reads && (async () => reads.conflictPatches(specId, await mergedOf(specId), body)),
      ),
  );

  done();
};
