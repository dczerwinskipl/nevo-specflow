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
  ChangeAgentNotesBodySchema,
  ChangeAgentNotesResultSchema,
  DecideAgentNoteBodySchema,
  EscalateAgentNoteBodySchema,
  PlanAgentNoteBodySchema,
  PostponeAgentNoteBodySchema,
  RejectAgentNoteBodySchema,
  ReopenAgentNoteBodySchema,
  ResolveAgentNoteBodySchema,
  RetargetAgentNoteBodySchema,
} from '@nevo/specflow-contracts/notes';
import type { AgentNoteChange } from '@nevo/specflow-contracts/documents';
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
 * decide, plan, postpone, and one change of several notes), `spec.manage`, the actor the authenticated caller. Agents add notes through the broker.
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
          'The non-blocking observations agents recorded (ADR 0031), each with its state and history (ADR 0032), oldest first. The list holds every matching note and is never cut. status filters by the effective status (default all; a note resolved by creating or updating a Task reads open and planned in it until somebody records what happened to it, and open again when the Task ends without that or is gone); view keeps the open notes that need the owner (attention: state.attention says why) or the other open ones (planned: they are given to Tasks, a step, automation or an agent at work carries out their decision, or they are postponed); targetTaskId keeps the notes about that Task, scope=specification those about the whole Specification (not both: 422 WORKFLOW_INPUT_INVALID); decision keeps the decision requests (#328 S2): open ones awaiting-owner or awaiting-execution, or any. counts cover every note of the Specification by effective status (attention and planned split the open ones), and the open decision requests by phase (counts.decisions), whatever the filters. unreadable names the note files that do not read back (their path in the repository and why), whatever the filters: their notes are in neither the list nor the counts, and they hold the completion of the Specification. Requires spec.view at trusted Specification scope. Cache-Control: no-store.',
        params: AgentNoteListParamsSchema,
        querystring: AgentNoteListQuerySchema,
        response: { 200: AgentNoteListResponseSchema, ...errors },
      },
    },
    (request, reply) =>
      answering(reply, async () => {
        const { status, view, targetTaskId, scope, decision } = request.query;
        const { notes, counts, unreadable } = await backend().list(request.params.specId, {
          ...(status !== undefined ? { status } : {}),
          ...(view !== undefined ? { view } : {}),
          ...(targetTaskId !== undefined ? { targetTaskId } : {}),
          ...(scope !== undefined ? { scope } : {}),
          ...(decision !== undefined ? { decision } : {}),
        });

        return {
          notes: [...notes],
          counts,
          ...(unreadable.length > 0 ? { unreadable: [...unreadable] } : {}),
        };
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
        'Open a resolved, rejected or outside note again with a required reason, or take back the plan or postponement of an open one. 409 WORKFLOW_NOTE_STATE_INVALID when it is open without either.',
    },
    {
      action: 'retarget',
      body: RetargetAgentNoteBodySchema,
      summary: 'Change what an agent note is about',
      description:
        'Move a note to a registered Task (targetTaskId) or the whole Specification (null), with an optional reason. It keeps its status: an open note stays open, no longer planned elsewhere or postponed. 409 WORKFLOW_NOTE_STATE_INVALID when it is about that target already, or for a decision request (always about the whole Specification).',
    },
    {
      action: 'escalate',
      body: EscalateAgentNoteBodySchema,
      summary: 'Turn an agent note into a decision request',
      description:
        'Escalate an open note to the owner (#328 S2) with a required reason (what is to be decided). The owner recommends nothing (an agent does, through its broker): a recommendation or recommendedReturn is refused with 400 WORKFLOW_INPUT_INVALID; the owner decides instead. The note is then about the whole Specification, and its completion waits for it. 409 WORKFLOW_NOTE_STATE_INVALID unless the note is open and not a decision request already.',
    },
    {
      action: 'decide',
      body: DecideAgentNoteBodySchema,
      summary: 'Decide on a decision request',
      description:
        "The owner's decision on an open decision request (#328 S2; an escalated note): the instruction the agent that carries it out follows, and the route: in-place (state.decision.carrier of the note says who carries it out), or return to a checkpoint (decisions.returns), applied with the decision in one change, the instruction as the return's feedback. Or an answer to the request named by escalation: recommendation accepts what the agent recommends, text and route as they are; delegated leaves the decision to the agent that carries it out. An answer is refused 409 WORKFLOW_NOTE_STATE_INVALID when a newer request replaced that one. Deciding again replaces the current decision. 409 WORKFLOW_NOTE_STATE_INVALID unless the note is open and escalated; with a return: 409 WORKFLOW_RETURN_NOT_ALLOWED for another step, WORKFLOW_POSITION_INVALID while a result waits for confirmation or an agent attempt is active (take it over or return it first).",
    },
    {
      action: 'plan',
      body: PlanAgentNoteBodySchema,
      summary: 'Give an agent note to Tasks',
      description:
        'Name the Tasks (taskIds, 1 to 10, each one that will still handle it) that will close an open note: the agent of each resolves its part, and the last one closes the note. Replaces an earlier plan, Task resolution or postponement. The note comes back to the owner when one of the Tasks is removed, cancelled or ends without its part. 409 WORKFLOW_NOTE_STATE_INVALID unless the note is open and not a decision request.',
    },
    {
      action: 'postpone',
      body: PostponeAgentNoteBodySchema,
      summary: 'Postpone an agent note',
      description:
        'Put an open note off: until later in this Specification (it stays open and needs attention again once every Task of the Specification ended), or outside it, with a required reason (status outside: no gate or completion waits for it). 409 WORKFLOW_NOTE_STATE_INVALID unless the note is open and not a decision request, or for later when no Task has work left.',
    },
  ] as const;

  typed.post(
    '/api/specs/:specId/notes/changes',
    {
      onRequest: manage,
      bodyLimit: CHANGE_BODY_LIMIT_BYTES,
      schema: {
        tags,
        summary: 'Change several agent notes at once',
        description:
          "The owner's one change (plan, postpone, resolve or reject) of 1 to 100 notes, without an agent, by the rules of the single change. Each note names the state.revision the caller saw: one that changed since is refused alone (WORKFLOW_NOTE_CHANGED), as is one its state does not allow, and the others go through; the answer says for each note recorded, replayed or refused with why. One document operation (operationId), so one commit. Refused as a whole, with nothing written: an invalid change or a Task that will not handle the notes (422 WORKFLOW_INPUT_INVALID), WORKFLOW_SPECIFICATION_ENDED, WORKFLOW_SPECIFICATION_BUSY while an agent Turn holds its checkout. requestId makes the request idempotent: once it recorded anything, repeating it writes nothing more. Requires spec.manage at trusted Specification scope; the actor is the authenticated caller. Cache-Control: no-store.",
        params: AgentNoteListParamsSchema,
        body: ChangeAgentNotesBodySchema,
        response: { 200: ChangeAgentNotesResultSchema, ...errors },
      },
    },
    (request, reply) =>
      answering(reply, async () => {
        const port = backend();
        if (port.changeMany === undefined) {
          throw new WorkflowUnavailableError();
        }

        return port.changeMany({
          specId: request.params.specId,
          body: request.body,
          actor: ownerActorOf(request.authz.readContext().subject),
        });
      }),
  );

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
          description: `${description} One create-only event of the note (ADR 0032), committed by the commit policy of the Specification's writes (postActions: the owner's commit with automatic commits off; commit: the state of its document operation where recorded). requestId makes the request idempotent (the same request again answers replayed). Refused WORKFLOW_SPECIFICATION_ENDED for an ended Specification, WORKFLOW_SPECIFICATION_BUSY while an agent Turn holds its checkout (details.sessionId names its Session; the decision state.decision.whileAgentWorks marks is allowed in place meanwhile, and committed after that Turn), WORKFLOW_ATTEMPT_COMMIT_REQUIRED while an agent attempt's commit waits. A resolution of a decision request may name the decision it carried out (decision: the decide event id); 409 WORKFLOW_NOTE_STATE_INVALID when that is not the current one. Requires spec.manage at trusted Specification scope; the actor is the authenticated caller. Cache-Control: no-store.`,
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
