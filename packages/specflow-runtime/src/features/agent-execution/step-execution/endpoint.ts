import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import {
  AGENT_STEP_EXECUTION_STEPS,
  OperationIdSchema,
  type AgentStepExecutionStep,
} from '@nevo/specflow-contracts/operations';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import {
  AgentAdmissionCheckSchema,
  AgentTaskChangeDetailsSchema,
  AgentTaskChangeQuerySchema,
  AnswerAgentTaskChangeRequestSchema,
  AnswerAgentTaskChangeResultSchema,
  AgentInterruptCheckSchema,
  SecuredWorkListSchema,
  DropSecuredWorkRequestSchema,
  DropSecuredWorkResultSchema,
  RestoreSecuredWorkRequestSchema,
  RestoreSecuredWorkResultSchema,
  WorkSecureOptionSchema,
  InterruptAgentStepExecutionRequestSchema,
  InterruptAgentStepExecutionResultSchema,
  AgentStepExecutionCheckSchema,
  AgentStepExecutionRequestSchema,
  AgentStepExecutionResultSchema,
  StopAgentStepExecutionRequestSchema,
  StopAgentStepExecutionResultSchema,
  TakeOverAgentStepExecutionRequestSchema,
  TakeOverAgentStepExecutionResultSchema,
  WorkflowErrorSchema,
  WorkflowSpecParamsSchema,
  WorkflowTaskParamsSchema,
} from '@nevo/specflow-contracts/workflow';
import type { WorkflowSubject } from '@nevo/specflow-engine';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import { Type } from 'typebox';

import { contractRef } from '../../../server/shared-contracts';
import { requireCapability, type ResourceCapability } from '../../auth';
import { specScope, type ProjectIdSource } from '../../specs';
import {
  WorkflowUnavailableError,
  ownerActorOf,
  sendWorkflowFailure,
  toWire,
} from '../../workflow';
import {
  registerOperationEventsRoute,
  type OperationEventsStreamOptions,
  type OperationProgressRegistry,
} from '../../operations';
import type { AgentStartProgress, AgentStepExecution } from './operation';
import { stepExecutionRefusal } from './refusal';

export interface AgentStepExecutionRoutesOptions {
  /** Absent (no Engine, the demo): every route answers 503 `WORKFLOW_UNAVAILABLE`. */
  readonly agentStepExecution?: AgentStepExecution;
  /**
   * The demo: no agent ever runs, so the list of the agents' secured work is known to be empty and
   * answers that instead of 503.
   */
  readonly demo?: boolean;
  readonly projectId?: ProjectIdSource;
  /** Live progress of a start (SSE, by its request id); absent: no stream is served. */
  readonly progress?: {
    readonly registry: OperationProgressRegistry;
    readonly stream?: OperationEventsStreamOptions;
  };
}

/** The kind of an agent start's progress (the contracts' operation registry). */
const AGENT_START_KIND = 'agent-step-execution';

/**
 * The stages of one start as the progress stream shows them: the stage that begins runs, the one
 * before it is done, and a stage passed over (a continued Session opens none) is skipped.
 */
function startProgress(
  registry: OperationProgressRegistry | undefined,
  requestId: string,
): {
  readonly hear: AgentStartProgress;
  complete(result: unknown): void;
  fail(code: string): void;
} {
  const reporter = registry?.begin({
    operationId: requestId,
    kind: AGENT_START_KIND,
    steps: AGENT_STEP_EXECUTION_STEPS,
  });
  let reached = -1;

  return {
    hear(stage: AgentStepExecutionStep) {
      const index = AGENT_STEP_EXECUTION_STEPS.indexOf(stage);
      if (!reporter || index <= reached) {
        return;
      }

      AGENT_STEP_EXECUTION_STEPS.forEach((step, position) => {
        if (position < index && position > reached) {
          reporter.step(step, 'skipped');
        } else if (position === reached) {
          reporter.step(step, 'done');
        }
      });
      reporter.step(stage, 'running');
      reached = index;
    },
    complete: (result) => reporter?.complete(result),
    fail: (code) => reporter?.fail(code),
  };
}

const BODY_LIMIT_BYTES = 64 * 1024;

/**
 * Wire form of an attempt a read names. The Runtime does not coerce query types, so `attempt`
 * arrives as digits: a whole number from 1, short enough to stay a safe integer.
 */
const AttemptQuerySchema = Type.Object(
  {
    step: Type.String({ minLength: 1 }),
    attempt: Type.String({
      pattern: '^[1-9][0-9]{0,14}$',
      description: 'The number of the attempt: decimal digits, from 1.',
    }),
  },
  { additionalProperties: false },
);

/** Wire form of the secured-work list's switch: the text `true` or `false`. */
const SecuredWorkQuerySchema = Type.Object(
  {
    all: Type.Optional(
      Type.Union([Type.Literal('true'), Type.Literal('false')], {
        description:
          "`true`: every subject's of the Specification, its Tasks' included (default false).",
      }),
    ),
  },
  { additionalProperties: false },
);

const errors = {
  401: contractRef(AuthenticationRequiredErrorResponseSchema),
  403: contractRef(AuthorizationForbiddenErrorResponseSchema),
  404: contractRef(WorkflowErrorSchema),
  409: contractRef(WorkflowErrorSchema),
  422: contractRef(WorkflowErrorSchema),
  503: contractRef(WorkflowErrorSchema),
} as const;

function refusing<Request, Result>(
  handler: (request: Request, reply: FastifyReply) => Promise<Result>,
): (request: Request, reply: FastifyReply) => Promise<Result> {
  return async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      return await handler(request, reply);
    } catch (error) {
      const failure = stepExecutionRefusal(error);
      if (!failure) {
        throw error;
      }

      void sendWorkflowFailure(reply, failure);

      return reply as unknown as Result;
    }
  };
}

/**
 * The agent step execution owner routes of a Specification and of a Task: start an agent attempt of the step
 * the owner was shown, continue the active one, or hand the owner's attempt to an agent
 * (`agent-execution`, `expected.handOver`), and stop its running agent
 * (`agent-execution/stop`), take the stopped attempt over (`agent-execution/take-over`), and
 * interrupt it so that the step's next attempt continues its work (`agent-execution/interrupt`,
 * with its read-only `interrupt/check`). They
 * drive a run, so they need `Manage`; the caller is the owner, the agent's actor comes only from the
 * Session the Runtime binds.
 */
export const agentStepExecutionEndpoint: FastifyPluginCallback<AgentStepExecutionRoutesOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const guard = (capability: ResourceCapability<typeof SpecCapabilities>) =>
    requireCapability({
      resource: SpecCapabilities,
      capability,
      scope: (request) =>
        specScope(options.projectId?.(), (request.params as { specId: string }).specId),
    });
  const manage = guard(SpecCapabilities.capabilities.Manage);
  const view = guard(SpecCapabilities.capabilities.View);
  const principal = (request: FastifyRequest) => request.authz.readContext().subject;
  const execution = (): AgentStepExecution => {
    if (!options.agentStepExecution) {
      throw new WorkflowUnavailableError();
    }

    return options.agentStepExecution;
  };

  // Whether a new agent could start in this project now: what Create with an agent explains before
  // the owner submits (no Specification exists yet, so the grant is project-wide spec.create).
  typed.get(
    '/api/agent-execution/check',
    {
      onRequest: requireCapability({
        resource: SpecCapabilities,
        capability: SpecCapabilities.capabilities.Create,
        // As Create's own routes (`/api/specs/create-options`, `POST /api/specs`) ask it.
        scope: {},
      }),
      schema: {
        tags: ['Workflow'],
        summary: 'Check whether a new agent could start in this project now',
        description:
          "Read-only, before anything is created: `blocker` is the project's reason no agent can start now (`agent-limit` while as many agents as `sessions.maxConcurrentAgents` allows work), absent otherwise. Requires project-wide spec.create. The start judges the provider, the checkout and the step itself.",
        response: { 200: AgentAdmissionCheckSchema, ...errors },
      },
    },
    refusing(async (_request, reply) =>
      reply.code(200).send(toWire(await execution().admission())),
    ),
  );

  const subjects = [
    {
      base: '/api/specs/:specId/workflow',
      params: WorkflowSpecParamsSchema,
      subject: (params: { specId: string }): WorkflowSubject => ({
        kind: 'specification',
        specId: params.specId,
      }),
      label: 'Specification',
    },
    {
      base: '/api/specs/:specId/tasks/:taskId/workflow',
      params: WorkflowTaskParamsSchema,
      subject: (params: { specId: string; taskId?: string }): WorkflowSubject => ({
        kind: 'task',
        specId: params.specId,
        taskId: params.taskId ?? '',
      }),
      label: 'Task',
    },
  ] as const;

  for (const { base, params, subject, label } of subjects) {
    const subjectOf = (request: FastifyRequest) => subject(request.params as never);
    const tags = ['Workflow'];

    // What a start is doing while its request runs, by its request id (display only).
    if (options.progress) {
      registerOperationEventsRoute(app, {
        path: `${base}/agent-execution/:operationId/events`,
        kind: AGENT_START_KIND,
        summary: `Stream the stages of an agent start of a ${label}'s step`,
        params: Type.Object(
          { ...params.properties, operationId: OperationIdSchema },
          { additionalProperties: false },
        ),
        authorize: manage,
        registry: options.progress.registry,
        ...(options.progress.stream ? { stream: options.progress.stream } : {}),
      });
    }

    typed.post(
      `${base}/agent-execution`,
      {
        onRequest: manage,
        bodyLimit: BODY_LIMIT_BYTES,
        schema: {
          tags,
          summary: `Start agent step execution of the next step of a ${label}, continue its attempt, or hand the owner's attempt to an agent`,
          params,
          body: AgentStepExecutionRequestSchema,
          response: { 200: AgentStepExecutionResultSchema, ...errors },
        },
      },
      refusing(async (request, reply) => {
        const { requestId, expected, provider, model, effort, message, session, asRecommended } =
          request.body;
        const progress = startProgress(options.progress?.registry, requestId);
        try {
          const result = await execution().startAgentStepExecution(
            {
              subject: subjectOf(request),
              principal: principal(request),
              authz: request.authz,
              requestId,
              expected: {
                step: expected.step,
                ...(expected.attempt !== undefined ? { attempt: expected.attempt } : {}),
                ...(expected.handOver === true ? { handOver: true as const } : {}),
              },
              ...(provider !== undefined ? { provider } : {}),
              ...(model !== undefined ? { model } : {}),
              ...(effort !== undefined ? { effort } : {}),
              ...(message !== undefined ? { message } : {}),
              ...(session !== undefined ? { session } : {}),
              ...(asRecommended !== undefined ? { asRecommended } : {}),
            },
            progress.hear,
          );
          progress.complete(result);

          return reply.code(200).send(result);
        } catch (error) {
          const body = stepExecutionRefusal(error)?.body as { readonly code?: string } | undefined;
          progress.fail(body?.code ?? 'WORKFLOW_UNAVAILABLE');

          throw error;
        }
      }),
    );

    typed.get(
      `${base}/agent-execution/check`,
      {
        onRequest: view,
        schema: {
          tags,
          summary: `Check whether an agent can run the step of a ${label} now`,
          params,
          response: { 200: AgentStepExecutionCheckSchema, ...errors },
        },
      },
      refusing(async (request, reply) =>
        reply.code(200).send(toWire(await execution().check(subjectOf(request), request.authz))),
      ),
    );

    typed.post(
      `${base}/agent-execution/stop`,
      {
        onRequest: manage,
        bodyLimit: BODY_LIMIT_BYTES,
        schema: {
          tags,
          summary: `Stop the agent working on a ${label}'s step`,
          params,
          body: StopAgentStepExecutionRequestSchema,
          response: { 200: StopAgentStepExecutionResultSchema, ...errors },
        },
      },
      refusing(async (request, reply) => {
        const result = await execution().stopAgentStepExecution({
          subject: subjectOf(request),
          principal: principal(request),
          requestId: request.body.requestId,
          attemptId: request.body.attemptId,
        });

        return reply.code(200).send(result);
      }),
    );

    typed.post(
      `${base}/agent-execution/take-over`,
      {
        onRequest: manage,
        bodyLimit: BODY_LIMIT_BYTES,
        schema: {
          tags,
          summary: `Take over the stopped agent attempt of a ${label}'s step and go on yourself`,
          params,
          body: TakeOverAgentStepExecutionRequestSchema,
          response: { 200: TakeOverAgentStepExecutionResultSchema, ...errors },
        },
      },
      refusing(async (request, reply) => {
        const result = await execution().takeOver({
          subject: subjectOf(request),
          step: request.body.step,
          attempt: request.body.attempt,
          actor: ownerActorOf(principal(request)),
        });

        return reply.code(200).send(
          toWire({
            subject: result.subject,
            takenOver: result.takenOver,
            step: result.context.step,
            attempt: result.context.attempt,
          }),
        );
      }),
    );

    typed.post(
      `${base}/agent-execution/interrupt`,
      {
        onRequest: manage,
        bodyLimit: BODY_LIMIT_BYTES,
        schema: {
          tags,
          summary: `Interrupt the stopped agent attempt of a ${label}'s step and commit its work in progress`,
          params,
          body: InterruptAgentStepExecutionRequestSchema,
          response: { 200: InterruptAgentStepExecutionResultSchema, ...errors },
        },
      },
      refusing(async (request, reply) => {
        const result = await execution().interrupt({
          subject: subjectOf(request),
          step: request.body.step,
          attempt: request.body.attempt,
          actor: ownerActorOf(principal(request)),
          requestId: request.body.requestId,
          work: request.body.work,
          ...(request.body.confirmDestructive === true ? { confirmDestructive: true } : {}),
          interruptsDigest: request.body.interruptsDigest,
        });

        return reply.code(200).send(toWire(result));
      }),
    );

    typed.get(
      `${base}/agent-execution/interrupt/check`,
      {
        onRequest: view,
        schema: {
          tags,
          summary: `Check whether the agent attempt of a ${label}'s step can be interrupted now`,
          params,
          querystring: AttemptQuerySchema,
          response: { 200: AgentInterruptCheckSchema, ...errors },
        },
      },
      refusing(async (request, reply) =>
        reply.code(200).send(
          toWire(
            await execution().interruptCheck(
              {
                subject: subjectOf(request),
                step: request.query.step,
                attempt: Number(request.query.attempt),
              },
              request.authz,
            ),
          ),
        ),
      ),
    );

    // The agent's set-aside and discarded work (ADR 0037): whether a held suspension's Confirm can secure it,
    // the work secured so far, and the owner's Restore and Drop of it.
    typed.get(
      `${base}/agent-execution/secure/check`,
      {
        onRequest: view,
        schema: {
          tags,
          summary: `Check whether the Confirm of a ${label}'s held suspension can set its work aside or discard it now`,
          params,
          querystring: AttemptQuerySchema,
          response: { 200: WorkSecureOptionSchema, ...errors },
        },
      },
      refusing(async (request, reply) =>
        reply.code(200).send(
          toWire(
            await execution().secureCheck({
              subject: subjectOf(request),
              step: request.query.step,
              attempt: Number(request.query.attempt),
            }),
          ),
        ),
      ),
    );

    typed.get(
      `${base}/agent-execution/secured-work`,
      {
        onRequest: view,
        schema: {
          tags,
          summary: `List the agents' set-aside and discarded work of a ${label}`,
          description:
            "`all=true`: every subject's of the Specification (its Tasks' included), as a Specification's abandon confirmation names what it keeps.",
          params,
          querystring: SecuredWorkQuerySchema,
          response: { 200: SecuredWorkListSchema, ...errors },
        },
      },
      refusing(async (request, reply) =>
        reply.code(200).send(
          toWire(
            options.demo
              ? { items: [] }
              : {
                  items: await execution().securedWork(subjectOf(request), {
                    all: request.query.all === 'true',
                  }),
                },
          ),
        ),
      ),
    );

    typed.post(
      `${base}/agent-execution/secured-work/restore`,
      {
        onRequest: manage,
        bodyLimit: BODY_LIMIT_BYTES,
        schema: {
          tags,
          summary: `Restore an agent's set-aside or discarded work of a ${label} at the next start of its step`,
          params,
          body: RestoreSecuredWorkRequestSchema,
          response: { 200: RestoreSecuredWorkResultSchema, ...errors },
        },
      },
      refusing(async (request, reply) =>
        reply.code(200).send(
          toWire(
            await execution().restoreSecuredWork({
              specId: subjectOf(request).specId,
              subject: subjectOf(request),
              attemptId: request.body.attemptId,
              actor: ownerActorOf(principal(request)),
            }),
          ),
        ),
      ),
    );

    typed.post(
      `${base}/agent-execution/secured-work/drop`,
      {
        onRequest: manage,
        bodyLimit: BODY_LIMIT_BYTES,
        schema: {
          tags,
          summary: `Drop an agent's set-aside or discarded work of a ${label}`,
          params,
          body: DropSecuredWorkRequestSchema,
          response: { 200: DropSecuredWorkResultSchema, ...errors },
        },
      },
      refusing(async (request, reply) =>
        reply.code(200).send(
          toWire(
            await execution().dropSecuredWork({
              specId: subjectOf(request).specId,
              subject: subjectOf(request),
              attemptId: request.body.attemptId,
              actor: ownerActorOf(principal(request)),
              confirmDestructive: request.body.confirmDestructive,
            }),
          ),
        ),
      ),
    );
  }

  // The change of its own Task an agent asks the owner for (ADR 0026 D24): only a Task has one.
  const [, { base, params, subject }] = subjects;
  typed.get(
    `${base}/agent-execution/task-changes`,
    {
      onRequest: view,
      schema: {
        tags: ['Workflow'],
        summary: "Read a change of its Task's text that the agent asked for",
        description:
          'The change with the text it was asked for and the text the agent proposes, by the attempt and the change that a Session (`agentAttempt.taskChanges`) or the workflow (`agentAttempt.taskChange`) names. Requires spec.view.',
        params,
        querystring: AgentTaskChangeQuerySchema,
        response: { 200: AgentTaskChangeDetailsSchema, ...errors },
      },
    },
    refusing(async (request, reply) =>
      reply
        .code(200)
        .send(toWire(await execution().taskChange(subject(request.params), request.query))),
    ),
  );

  typed.post(
    `${base}/agent-execution/task-changes/answer`,
    {
      onRequest: manage,
      bodyLimit: BODY_LIMIT_BYTES,
      schema: {
        tags: ['Workflow'],
        summary: 'Allow or deny the change of its Task that the agent asked for',
        description:
          'Allowed, SpecFlow writes exactly the proposed text, and only over the text it was proposed for: a text that changed meanwhile is left as it is (`change.state` `outdated`). The agent is told either way (`delivery`). Requires spec.manage: the rights of a Session never answer it.',
        params,
        body: AnswerAgentTaskChangeRequestSchema,
        response: { 200: AnswerAgentTaskChangeResultSchema, ...errors },
      },
    },
    refusing(async (request, reply) =>
      reply.code(200).send(
        toWire(
          await execution().answerTaskChange({
            ...request.body,
            subject: subject(request.params),
            principal: principal(request),
            actor: ownerActorOf(principal(request)),
          }),
        ),
      ),
    ),
  );

  done();
};
