import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { Scope } from '@nevo/authorization';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import { RepositoryCapabilities } from '@nevo/specflow-contracts/documents';
import {
  ChangeRequestErrorSchema,
  ProjectChangeRequestsSchema,
  ProjectRepositorySchema,
  type ProjectChangeRequests,
  type ProjectRepository as ShownRepository,
} from '@nevo/specflow-contracts/specs';
import {
  runBranchRead,
  type BranchSpecification,
  type ProjectIntegrationBranch,
  type ProjectRepository,
} from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyRequest } from 'fastify';

import { contractRef } from '../../../server/shared-contracts';
import { requireCapability } from '../../auth';
import {
  ProjectGitCapabilities,
  SpecCapabilities,
  specScope,
  type ProjectIdSource,
} from '../../specs';
import type { ChangeRequestSource } from '../hosting/source';
import { answer, shownCommit } from './answer';
import { readProjectChangeRequests } from './change-requests';
import type { ProjectRepositoryReads } from './reads';

export interface ProjectRepositoryEndpointOptions {
  /** Absent: the routes answer 503. */
  readonly reads?: ProjectRepositoryReads;
  readonly source?: ChangeRequestSource;
  readonly projectId: ProjectIdSource;
}

const errors = {
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  409: contractRef(ChangeRequestErrorSchema),
  422: contractRef(ChangeRequestErrorSchema),
  503: contractRef(ChangeRequestErrorSchema),
} as const;

/** The Repository of the project: what Git knows here, and what its Git host knows. Read only. */
export const projectRepositoryEndpoint: FastifyPluginCallback<ProjectRepositoryEndpointOptions> = (
  app,
  { reads, source, projectId },
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();

  const projectScope = (): Scope => {
    const project = projectId();

    return project === undefined ? {} : { projectId: project };
  };

  const viewRepository = requireCapability({
    resource: RepositoryCapabilities,
    capability: RepositoryCapabilities.capabilities.View,
    scope: projectScope,
  });

  /** Without what this caller may not read, and with what they may do. */
  function present(request: FastifyRequest, state: ProjectRepository): ShownRepository {
    const { authz } = request;
    const isKnown = projectId() !== undefined;
    const shown = <T extends { readonly specifications: readonly BranchSpecification[] }>(
      entry: T,
    ) => {
      const specifications = entry.specifications.filter(({ specId }) =>
        authz.can({
          resource: SpecCapabilities,
          capability: SpecCapabilities.capabilities.View,
          scope: specScope(projectId(), specId),
        }),
      );

      return {
        ...entry,
        specifications,
        ...(specifications.length < entry.specifications.length
          ? { specificationsHidden: true as const }
          : {}),
      };
    };

    const { integration, branches, detached, specificationsUnknown } = state;

    return {
      remote: state.remote,
      ...(state.remote !== null && state.fetch ? { fetch: shownFetch(state.fetch) } : {}),
      ...(integration ? { integration: shownIntegration(integration) } : {}),
      branches: { total: branches.total, entries: branches.entries.map(shown) },
      detached: detached.map(shown),
      ...(specificationsUnknown ? { specificationsUnknown } : {}),
      can: {
        fetch:
          isKnown &&
          authz.can({
            resource: RepositoryCapabilities,
            capability: RepositoryCapabilities.capabilities.Fetch,
            scope: projectScope(),
          }),
        pullIntegration:
          isKnown &&
          authz.can({
            resource: ProjectGitCapabilities,
            capability: ProjectGitCapabilities.capabilities.Integrate,
            scope: projectScope(),
          }),
      },
    };
  }

  typed.get(
    '/api/repository',
    {
      preHandler: viewRepository,
      schema: {
        tags: ['Repository'],
        summary: 'Read the branches of the project',
        description:
          "All local branches of the project's repository as Git has them now, the newest commit first (at most 1000 of `total`), and as the last fetch left its remote; without network and without the Git host, which `/api/repository/change-requests` asks. `integration` is the project's integration branch, the local one against the remote's, with the commits that only the local one has. `notOnRemote` counts the commits of a branch that no branch of the remote has: a squash merge leaves them, so whether work is lost or merged takes both reads. `detached` lists the worktrees on no branch whose commits are on no branch either. A worktree is named by its folder, never by its path. Specifications the caller may not view (`spec.view`) are left out, and `specificationsHidden` says so; `specificationsUnknown` says that some could not be read. Needs `repository.view` at the project scope `{projectId}`. Git off is 422 `BRANCH_UPDATE_GIT_OFF`.",
        response: { 200: ProjectRepositorySchema, ...errors },
      },
    },
    (request, reply) =>
      answer<ShownRepository>(
        reply,
        reads && (async () => present(request, await runBranchRead(() => reads.repository()))),
      ),
  );

  typed.get(
    '/api/repository/change-requests',
    {
      preHandler: viewRepository,
      schema: {
        tags: ['Repository'],
        summary: 'Read the open pull requests of the project and what was merged',
        description:
          "The open pull requests of the project's repository, newest first (at most 200, `more` when there are others), with those of forks; CI of the newest commit of the integration branch at the host, by every check; and for each local branch (`merges`) whether its work was merged: `merged` only when a pull request into the integration branch has a head that contains the commit the branch is at (`head`) and the integration branch, as of the last fetch, has its merge commit; `not-merged` when there is none; and `unknown` when that cannot be told, for example because one of these commits is not in this repository, as after a merge that was not fetched yet, because the history here is shallow, or because the host has more merged ones of the branch than the five newest, which are read. Compare `head` with the one of `/api/repository`: about another commit nothing is known. `status: unavailable` with a `reason` when there is no supported host; nothing is sent then. A host that cannot be read is 200 with `failure` and what was read before, as of `readAt`; `merges` has its own. An answer is repeated for 60 seconds. Needs `repository.view` at the project scope `{projectId}`.",
        response: { 200: ProjectChangeRequestsSchema, ...errors },
      },
    },
    (_request, reply) =>
      answer<ProjectChangeRequests>(
        reply,
        reads && source && (() => runBranchRead(() => readProjectChangeRequests(source, reads))),
      ),
  );

  done();
};

const shownIntegration = ({
  comparison,
  ...integration
}: ProjectIntegrationBranch): NonNullable<ShownRepository['integration']> => ({
  ...integration,
  ...(comparison
    ? { comparison: { ...comparison, commits: comparison.commits.map(shownCommit) } }
    : {}),
});

/** What Git printed can name paths of the workstation. */
const shownFetch = ({
  at,
  failure,
}: NonNullable<Extract<ProjectRepository, { readonly remote: object }>['fetch']>) => ({
  ...(at !== undefined ? { at } : {}),
  ...(failure ? { failure: { kind: failure.kind } } : {}),
});
