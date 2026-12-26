import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import {
  AgentNoteParamsSchema,
  CarryOutDecisionBodySchema,
  CarryOutDecisionResultSchema,
} from '@nevo/specflow-contracts/notes';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { WorkflowErrorSchema } from '@nevo/specflow-contracts/workflow';
import { WorkflowError } from '@nevo/specflow-engine';
import type { FastifyPluginCallback } from 'fastify';

import { contractRef } from '../../server/shared-contracts';
import { agentStartFailure } from '../agent-execution';
import { requireCapability } from '../auth';
import { specScope, type ProjectIdSource } from '../specs';
import { WorkflowUnavailableError, sendWorkflowFailure } from '../workflow';
import { requireCarryOut } from './rights';
import type { DecisionSessions } from './sessions';

export interface DecisionSessionsRoutesOptions {
  /** Absent: the route answers 503 `WORKFLOW_UNAVAILABLE`. */
  readonly decisions?: Pick<DecisionSessions, 'carryOut'>;
  readonly projectId?: ProjectIdSource;
}

/** The owner's start of an agent for a decision: what automation does by itself while it is on. */
export const decisionSessionsEndpoint: FastifyPluginCallback<DecisionSessionsRoutesOptions> = (
  app,
  options,
  done,
) => {
  const projectId = () => options.projectId?.();

  app.withTypeProvider<TypeBoxTypeProvider>().post(
    '/api/specs/:specId/notes/:noteId/carry-out',
    {
      onRequest: requireCapability({
        resource: SpecCapabilities,
        capability: SpecCapabilities.capabilities.Manage,
        scope: (request) => specScope(projectId(), (request.params as { specId: string }).specId),
      }),
      schema: {
        tags: ['Workflow'],
        summary: 'Start an agent that carries out a decision',
        description:
          "Starts a new Session of the Specification whose agent carries out the owner's decision on a decision request, while state.decision.carrier of the note is the owner or automation: the same Session automation starts by itself. decision is the decide event id the caller saw. Without provider and model the agent that asked does it. The Session writes only what its scope allows: documents of the Specification, new draft Tasks and notes. 409 WORKFLOW_NOTE_STATE_INVALID when the decision changed, is carried out, or a step or another agent does it; 409 WORKFLOW_AGENT_UNAVAILABLE with why the agent cannot start now (details.agent). requestId makes the request idempotent. Requires spec.manage, spec.start-session, session.create and session.execute-write. Cache-Control: no-store.",
        params: AgentNoteParamsSchema,
        body: CarryOutDecisionBodySchema,
        response: {
          200: CarryOutDecisionResultSchema,
          401: contractRef(AuthenticationRequiredErrorResponseSchema),
          403: contractRef(AuthorizationForbiddenErrorResponseSchema),
          404: contractRef(WorkflowErrorSchema),
          409: contractRef(WorkflowErrorSchema),
          422: contractRef(WorkflowErrorSchema),
          503: contractRef(WorkflowErrorSchema),
        },
      },
    },
    async (request, reply) => {
      const { specId, noteId } = request.params;
      requireCarryOut(request.authz, projectId(), specId);
      reply.header('Cache-Control', 'no-store');
      try {
        if (!options.decisions) {
          throw new WorkflowUnavailableError();
        }

        const { requestId, decision, provider, model, effort } = request.body;
        if (provider === undefined && (model !== undefined || effort !== undefined)) {
          throw new WorkflowError(
            'WORKFLOW_INPUT_INVALID',
            'Name the provider of the model you chose.',
          );
        }

        return await options.decisions.carryOut({
          specId,
          noteId,
          decisionId: decision,
          requestId,
          startedBy: 'owner',
          principal: request.authz.readContext().subject,
          authz: request.authz,
          ...(provider !== undefined
            ? {
                agent: {
                  provider,
                  ...(model !== undefined ? { model } : {}),
                  ...(effort !== undefined ? { effort } : {}),
                },
              }
            : {}),
        });
      } catch (error) {
        const failure = agentStartFailure(error);
        if (!failure) {
          throw error;
        }

        await sendWorkflowFailure(reply, failure);

        return reply;
      }
    },
  );

  done();
};
