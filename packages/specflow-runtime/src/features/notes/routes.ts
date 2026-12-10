import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import {
  AgentNoteListParamsSchema,
  AgentNoteListQuerySchema,
  AgentNoteListResponseSchema,
  AgentNoteParamsSchema,
  AgentNoteResponseSchema,
} from '@nevo/specflow-contracts/notes';
import { AGENT_NOTES_LIST_MAX } from '@nevo/specflow-contracts/documents';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { WorkflowErrorSchema } from '@nevo/specflow-contracts/workflow';
import type { FastifyPluginCallback, FastifyReply } from 'fastify';

import { contractRef } from '../../server/shared-contracts';
import { requireCapability } from '../auth';
import { specScope, type ProjectIdSource } from '../specs';
import {
  WorkflowUnavailableError,
  sendWorkflowFailure,
  toWire,
  workflowFailure,
} from '../workflow';
import type { AgentNotesPort } from './port';

export interface AgentNotesRoutesOptions {
  /** Absent: every route answers 503 `WORKFLOW_UNAVAILABLE`, like the workflow routes. */
  readonly port?: AgentNotesPort;
  readonly projectId?: ProjectIdSource;
}

const errors = {
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  404: contractRef(WorkflowErrorSchema),
  409: contractRef(WorkflowErrorSchema),
  422: contractRef(WorkflowErrorSchema),
  503: contractRef(WorkflowErrorSchema),
} as const;

/** Turns a workflow refusal thrown in the handler into the stable answer; a defect propagates. */
async function answering(reply: FastifyReply, read: () => Promise<unknown>): Promise<void> {
  reply.header('Cache-Control', 'no-store');
  try {
    await reply.code(200).send(toWire(await read()));
  } catch (error) {
    const failure = workflowFailure(error);
    if (!failure) {
      throw error;
    }

    await sendWorkflowFailure(reply, failure);
  }
}

/**
 * The read routes of a Specification's agent notes (ADR 0031): the list, optionally only the notes
 * about one Task, and one note. Both need `spec.view` at the Specification's scope. Notes are
 * created only by agent attempts through the broker; there is no write route.
 */
export const agentNotesEndpoint: FastifyPluginCallback<AgentNotesRoutesOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const port = options.port;
  const view = requireCapability({
    resource: SpecCapabilities,
    capability: SpecCapabilities.capabilities.View,
    scope: (request) =>
      specScope(options.projectId?.(), (request.params as { specId: string }).specId),
  });
  const tags = ['Workflow'];
  const backend = (): AgentNotesPort => {
    if (!port) {
      throw new WorkflowUnavailableError();
    }

    return port;
  };

  typed.get(
    '/api/specs/:specId/notes',
    {
      onRequest: view,
      schema: {
        tags,
        summary: "List a Specification's agent notes",
        description:
          'The non-blocking observations agent attempts recorded (ADR 0031), oldest first, at most AGENT_NOTES_LIST_MAX of them with total counting every matching note (total above the list length: the list was cut); with targetTaskId only those about that Task. Requires spec.view at trusted Specification scope. Cache-Control: no-store.',
        params: AgentNoteListParamsSchema,
        querystring: AgentNoteListQuerySchema,
        response: { 200: AgentNoteListResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      answering(reply, async () => {
        const notes = await backend().list(
          request.params.specId,
          request.query.targetTaskId !== undefined
            ? { targetTaskId: request.query.targetTaskId }
            : {},
        );

        return { notes: notes.slice(0, AGENT_NOTES_LIST_MAX), total: notes.length };
      }),
  );

  typed.get(
    '/api/specs/:specId/notes/:noteId',
    {
      onRequest: view,
      schema: {
        tags,
        summary: 'Read one agent note of a Specification',
        description:
          'One agent note (ADR 0031); 404 WORKFLOW_SUBJECT_NOT_FOUND when the Specification has none of that id. Requires spec.view at trusted Specification scope. Cache-Control: no-store.',
        params: AgentNoteParamsSchema,
        response: { 200: AgentNoteResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      answering(reply, async () => ({
        note: await backend().read(request.params.specId, request.params.noteId),
      })),
  );

  done();
};
