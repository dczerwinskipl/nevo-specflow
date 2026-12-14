import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import {
  AddOwnerAgentNoteBodySchema,
  AddOwnerAgentNoteResultSchema,
  AgentNoteListParamsSchema,
  AgentNoteListQuerySchema,
  AgentNoteListResponseSchema,
  AgentNoteParamsSchema,
  AgentNoteResponseSchema,
  ChangeAgentNoteResultSchema,
  DecideAgentNoteBodySchema,
  EscalateAgentNoteBodySchema,
  RejectAgentNoteBodySchema,
  ReopenAgentNoteBodySchema,
  ResolveAgentNoteBodySchema,
  RetargetAgentNoteBodySchema,
} from '@nevo/specflow-contracts/notes';
import { AGENT_NOTES_LIST_MAX, type AgentNoteChange } from '@nevo/specflow-contracts/documents';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { WorkflowErrorSchema } from '@nevo/specflow-contracts/workflow';
import { ownerNoteEventId, ownerNoteId } from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';

import { contractRef } from '../../server/shared-contracts';
import { requireCapability } from '../auth';
import { specScope, type ProjectIdSource } from '../specs';
import {
  WorkflowUnavailableError,
  ownerActorOf,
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

/** The body bound of a note change: a reason (4000 characters) and up to 20 refs, with room. */
const CHANGE_BODY_LIMIT_BYTES = 64 * 1024;

export { ownerNoteEventId, ownerNoteId };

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
 * The routes of a Specification's agent notes (ADR 0031, lifecycle ADR 0032): the list (by effective
 * status and target, with the counts of the whole Specification) and one note with its history, both
 * `spec.view`; the owner's notes and changes (add, resolve, reject, reopen, retarget, escalate,
 * decide), `spec.manage`, the actor the authenticated caller. Agents add notes through the broker.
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
  const manage = requireCapability({
    resource: SpecCapabilities,
    capability: SpecCapabilities.capabilities.Manage,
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
          'The non-blocking observations agents recorded (ADR 0031), each with its state and history (ADR 0032), oldest first, at most AGENT_NOTES_LIST_MAX of them with total counting every matching note (total above the list length: the list was cut). status filters by the effective status (default all; a note whose Task resolution lost its Task reads open); targetTaskId keeps the notes about that Task, scope=specification those about the whole Specification (not both: 422 WORKFLOW_INPUT_INVALID); decision keeps the decision requests (#328 S2): open ones awaiting-owner or awaiting-execution, or any. counts cover every note of the Specification by effective status, and the open decision requests by phase (counts.decisions), whatever the filters. Requires spec.view at trusted Specification scope. Cache-Control: no-store.',
        params: AgentNoteListParamsSchema,
        querystring: AgentNoteListQuerySchema,
        response: { 200: AgentNoteListResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      answering(reply, async () => {
        const { status, targetTaskId, scope, decision } = request.query;
        const { notes, counts } = await backend().list(request.params.specId, {
          ...(status !== undefined ? { status } : {}),
          ...(targetTaskId !== undefined ? { targetTaskId } : {}),
          ...(scope !== undefined ? { scope } : {}),
          ...(decision !== undefined ? { decision } : {}),
        });

        return { notes: notes.slice(0, AGENT_NOTES_LIST_MAX), total: notes.length, counts };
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
          'One agent note (ADR 0031) with its state and history (ADR 0032); 404 WORKFLOW_SUBJECT_NOT_FOUND when the Specification has none of that id. Requires spec.view at trusted Specification scope. Cache-Control: no-store.',
        params: AgentNoteParamsSchema,
        response: { 200: AgentNoteResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      answering(reply, async () => ({
        note: await backend().read(request.params.specId, request.params.noteId),
      })),
  );

  const changes = [
    {
      action: 'resolve',
      body: ResolveAgentNoteBodySchema,
      summary: 'Resolve an agent note',
      description:
        'Record how an open note was handled (resolution implemented, task-created, task-updated with taskId naming a registered Task that is not cancelled, or already-addressed) with a required reason. 409 WORKFLOW_NOTE_STATE_INVALID unless the note is effectively open (a note reopened because its Task is gone is resolved again directly).',
    },
    {
      action: 'reject',
      body: RejectAgentNoteBodySchema,
      summary: 'Reject an agent note',
      description:
        'Close an open note with a required reason. 409 WORKFLOW_NOTE_STATE_INVALID unless the note is effectively open.',
    },
    {
      action: 'reopen',
      body: ReopenAgentNoteBodySchema,
      summary: 'Reopen an agent note',
      description:
        'Open a resolved or rejected note again with a required reason. 409 WORKFLOW_NOTE_STATE_INVALID when it is effectively open.',
    },
    {
      action: 'retarget',
      body: RetargetAgentNoteBodySchema,
      summary: 'Change what an agent note is about',
      description:
        'Move a note to a registered Task (targetTaskId) or the whole Specification (null), with an optional reason. It keeps its status: an open note stays open. 409 WORKFLOW_NOTE_STATE_INVALID when it is about that target already, or for a decision request (always about the whole Specification).',
    },
    {
      action: 'escalate',
      body: EscalateAgentNoteBodySchema,
      summary: 'Turn an agent note into a decision request',
      description:
        'Escalate an open note to the owner (#328 S2) with a required reason (what is to be decided) and an optional recommendedReturn: a declared return of the Specification workflow its run reached (decisions.returns of the action projection; otherwise 409 WORKFLOW_RETURN_NOT_ALLOWED). The note is then about the whole Specification, and its completion waits for it. 409 WORKFLOW_NOTE_STATE_INVALID unless the note is open and not a decision request already.',
    },
    {
      action: 'decide',
      body: DecideAgentNoteBodySchema,
      summary: 'Decide on a decision request',
      description:
        "The owner's decision on an open note (#328 S2; an ordinary note becomes a decision request): the instruction the agent that carries it out follows, and the route: in-place (the next Specification agent step or a Specification Session carries it out; decisions.executor of the action projection says which), or return to a checkpoint (decisions.returns), applied with the decision in one change, the instruction as the return's feedback. Deciding again replaces the current decision. 409 WORKFLOW_NOTE_STATE_INVALID unless the note is open; with a return: 409 WORKFLOW_RETURN_NOT_ALLOWED for another step, WORKFLOW_POSITION_INVALID while a result waits for confirmation or an agent attempt is active (take it over or return it first).",
    },
  ] as const;

  typed.post(
    '/api/specs/:specId/notes',
    {
      onRequest: manage,
      bodyLimit: CHANGE_BODY_LIMIT_BYTES,
      schema: {
        tags,
        summary: 'Add the owner’s note',
        description:
          "The owner records a note (#328 S2): an ordinary one (about a Task with targetTaskId, else the whole Specification), or with decision: {} a decision request about the whole Specification, recorded with its escalation (targetTaskId refused: 422 WORKFLOW_INPUT_INVALID). The note id is derived from the Specification and requestId: the same request again answers replayed, other content under it 409 WORKFLOW_NOTE_EXISTS. Committed by the commit policy of the Specification's writes (postActions: the owner's commit with automatic commits off). Refused WORKFLOW_SPECIFICATION_ENDED for an ended Specification, WORKFLOW_SPECIFICATION_BUSY while an agent Turn holds its checkout. Requires spec.manage at trusted Specification scope; the author is the authenticated caller. Cache-Control: no-store.",
        params: AgentNoteListParamsSchema,
        body: AddOwnerAgentNoteBodySchema,
        response: { 200: AddOwnerAgentNoteResultSchema, ...errors },
      },
    },
    (request, reply) =>
      answering(reply, async () => {
        const { requestId, ...input } = request.body;
        const port = backend();
        if (port.add === undefined) {
          throw new WorkflowUnavailableError();
        }

        return port.add({
          specId: request.params.specId,
          noteId: ownerNoteId(request.params.specId, requestId),
          input: { ...input, refs: input.refs ?? [] },
          actor: ownerActorOf(request.authz.readContext().subject),
        });
      }),
  );

  for (const { action, body, summary, description } of changes) {
    typed.post(
      `/api/specs/:specId/notes/:noteId/${action}`,
      {
        onRequest: manage,
        bodyLimit: CHANGE_BODY_LIMIT_BYTES,
        schema: {
          tags,
          summary,
          description: `${description} One create-only event of the note (ADR 0032), committed by the commit policy of the Specification's writes (postActions: the owner's commit with automatic commits off; commit: the state of its document operation where recorded). requestId makes the request idempotent (the same request again answers replayed). Refused WORKFLOW_SPECIFICATION_ENDED for an ended Specification, WORKFLOW_SPECIFICATION_BUSY while an agent Turn holds its checkout (details.sessionId names its Session), WORKFLOW_ATTEMPT_COMMIT_REQUIRED while an agent attempt's commit waits. A resolution of a decision request may name the decision it carried out (decision: the decide event id); 409 WORKFLOW_NOTE_STATE_INVALID when that is not the current one. Requires spec.manage at trusted Specification scope; the actor is the authenticated caller. Cache-Control: no-store.`,
          params: AgentNoteParamsSchema,
          body,
          response: { 200: contractRef(ChangeAgentNoteResultSchema), ...errors },
        },
      },
      (request: FastifyRequest, reply) =>
        answering(reply, async () => {
          const params = request.params as { specId: string; noteId: string };
          const { requestId, ...input } = request.body as { requestId: string } & Record<
            string,
            unknown
          >;
          const port = backend();
          if (port.change === undefined) {
            throw new WorkflowUnavailableError();
          }

          return port.change({
            specId: params.specId,
            noteId: params.noteId,
            eventId: ownerNoteEventId(params.noteId, requestId),
            change: { kind: action, ...input } as AgentNoteChange,
            actor: ownerActorOf(request.authz.readContext().subject),
          });
        }),
    );
  }

  done();
};
