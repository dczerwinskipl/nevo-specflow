import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  CheckoutCommitInputSchema,
  CheckoutCommitResultSchema,
  CheckoutGitStateSchema,
  SpecIdSchema,
} from '@nevo/specflow-contracts/documents';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { DocumentError } from '@nevo/specflow-engine';
import type { FastifyPluginCallback } from 'fastify';
import { Type } from 'typebox';

import { documentRoute, documentWriteErrorResponses, manageGuard, viewGuard } from '../documents';
import { canViewWorktree, specScope, type ProjectIdSource } from '../specs';
import type { CheckoutGitSource } from './source';

const SpecParamsSchema = Type.Object({ specId: SpecIdSchema }, { additionalProperties: false });

/** The bound of a commit request: a message and the chosen paths, as many as a manual commit's. */
export const CHECKOUT_COMMIT_BODY_LIMIT_BYTES = 4 * 1024 * 1024;

export interface CheckoutGitRoutesOptions {
  readonly source?: CheckoutGitSource;
  readonly projectId?: ProjectIdSource;
}

/**
 * The owner's Git state of a Specification's checkout and the commit of chosen files (ADR 0029):
 * View reads the state, Manage commits (the capability of the manual commit of the ledger). The
 * Engine owns every rule; the routes authorize, bound the body and answer the document failure
 * vocabulary.
 */
export const checkoutGitRoutes: FastifyPluginCallback<CheckoutGitRoutesOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const need = (): CheckoutGitSource => {
    if (!options.source) {
      throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'Git is unavailable in this Runtime.');
    }

    return options.source;
  };

  typed.get(
    '/api/specs/:specId/git',
    {
      onRequest: viewGuard(options.projectId),
      schema: {
        tags: ['Documents'],
        summary: 'Read the Git state of the Specification checkout',
        description:
          'Read the branch and every uncommitted file of the Specification checkout under spec.view, each with its kind (saved in SpecFlow, changed outside SpecFlow, an agent attempt work), its status letter and the group it is committed with, the attempts whose work it is and which actions wait (Run with agent, Commit, Confirm, Close), each with its reason: a Git operation, an agent at work or of unknown outcome, an attempt commit, a held suspension, a document commit, the work of an open attempt or uncommitted files. `canCommit` says whether the caller may commit them (spec.manage), and `canViewWorktree` whether they may read what the files hold (the routes of the uncommitted changes). `git: off` while Git is disabled. Checkout-relative paths only. Reads Git; never writes.',
        params: SpecParamsSchema,
        response: { 200: CheckoutGitStateSchema, ...documentWriteErrorResponses },
      },
    },
    documentRoute(async (request, reply) => {
      const { specId } = request.params;
      const source = need();
      const state = await source.state(specId);
      const projectId = options.projectId?.();

      return reply.code(200).send(
        state.git === 'off'
          ? state
          : {
              ...state,
              canCommit: request.authz.can({
                resource: SpecCapabilities,
                capability: SpecCapabilities.capabilities.Manage,
                scope: specScope(projectId, specId),
              }),
              canViewWorktree: await canViewWorktree(request.authz, projectId, () =>
                source.specifications(specId),
              ),
            },
      );
    }),
  );

  typed.post(
    '/api/specs/:specId/git/commit',
    {
      onRequest: manageGuard(options.projectId),
      bodyLimit: CHECKOUT_COMMIT_BODY_LIMIT_BYTES,
      config: { oversizedBodyCode: 'DOCUMENT_TOO_LARGE' },
      schema: {
        tags: ['Documents'],
        summary: 'Commit chosen files of the Specification checkout',
        description:
          'Commit chosen uncommitted files of the Specification checkout as the owner, under spec.manage and the configured Git identity: SpecFlow saves, files changed outside SpecFlow and a failed or taken-over agent attempt work. Quote the Git state revision (else MANUAL_COMMIT_STALE); files saved together are committed together (else MANUAL_COMMIT_SUBSET_INVALID); a pending queue, a Close, a Create or an agent Turn refuses it. When it completes the work of a failed attempt commit, that attempt is released (Confirm and Reject continue) and named in `released`; a partial commit releases nothing. Replays an identical operationId without a second commit.',
        params: SpecParamsSchema,
        body: CheckoutCommitInputSchema,
        response: { 200: CheckoutCommitResultSchema, ...documentWriteErrorResponses },
      },
    },
    documentRoute(async (request, reply) => {
      return reply
        .code(200)
        .send(
          await need().commit(
            request.params.specId,
            request.body,
            request.authz.readContext().subject,
          ),
        );
    }),
  );

  done();
};
