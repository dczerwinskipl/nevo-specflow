import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  AuthenticationRequiredErrorResponseSchema,
  AuthorizationForbiddenErrorResponseSchema,
} from '@nevo/specflow-contracts/authorization';
import {
  AutomationOptionsSchema,
  AutomationSchema,
  SetAutomationRequestSchema,
  type Automation,
  type AutomationCause,
} from '@nevo/specflow-contracts/automation';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { WorkflowErrorSchema, WorkflowSpecParamsSchema } from '@nevo/specflow-contracts/workflow';
import type { FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';

import { contractRef } from '../../server/shared-contracts';
import { requireCapability, type ResourceCapability } from '../auth';
import { canViewLimits } from '../sessions';
import { specScope, type ProjectIdSource } from '../specs';
import { WorkflowUnavailableError, sendWorkflowFailure, workflowFailure } from '../workflow';
import type { AutomationLoop } from './loop';
import { readForDisplay, type AutomationStore } from './store';
import type { AutomationViews } from './view';

export interface AutomationRoutesOptions {
  /** Absent: every route answers 503 `WORKFLOW_UNAVAILABLE` (no Engine, the demo). */
  readonly automation?: {
    /** Rejects for a Specification that does not exist; without Git and without its workflow. */
    readonly resolve: (specId: string) => Promise<unknown>;
    readonly loop: Pick<AutomationLoop, 'set' | 'starting'>;
    readonly store: Pick<AutomationStore, 'read'>;
    readonly views: AutomationViews;
    /** Whether this Runtime runs automation; another one only shows it. */
    readonly runs: () => boolean;
  };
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
    await reply.code(200).send(await read());
  } catch (error) {
    const failure = workflowFailure(error);
    if (!failure) {
      throw error;
    }

    await sendWorkflowFailure(reply, failure);
  }
}

/** A record, none, or why there is nothing to read. */
type Shown = Awaited<ReturnType<typeof readForDisplay>>;

/** What a caller reads. Who may not see limits reads that the agent is unavailable, nothing more. */
export function automationOf(
  specId: string,
  record: Shown,
  caller: { readonly seesLimits: boolean; readonly manages: boolean },
  starting = false,
): Automation {
  const capabilities = { manage: caller.manages };
  if (record === undefined || typeof record === 'string') {
    return {
      specId,
      revision: 0,
      ...(record === undefined ? { state: 'off' } : { state: 'unreadable', unreadable: record }),
      tasks: [],
      needsYou: [],
      queued: [],
      starts: 0,
      missing: [],
      progress: { completed: 0, total: 0 },
      capabilities,
    };
  }

  const shown = <T extends { cause?: AutomationCause }>(entry: T): T =>
    entry.cause === 'provider-limit' && !caller.seesLimits
      ? { ...entry, cause: 'agent-unavailable' }
      : entry;

  return {
    specId,
    revision: record.revision,
    state: record.state,
    ...(record.pausedBy !== undefined ? { pausedBy: record.pausedBy } : {}),
    tasks: record.scope.tasks,
    ...(record.standing ? { standing: shown(record.standing) } : {}),
    needsYou: record.needsYou.map(shown),
    queued: record.queued,
    starts: record.started.length + (record.decisionStarts ?? 0),
    ...(starting && record.pending ? { starting: true as const } : {}),
    missing: record.missing,
    progress: record.progress,
    capabilities,
  };
}

/** The routes of automation: its state (`View`), what it could do (`View`) and the owner's change (`Manage`). */
export const automationEndpoint: FastifyPluginCallback<AutomationRoutesOptions> = (
  app,
  options,
  done,
) => {
  const typed = app.withTypeProvider<TypeBoxTypeProvider>();
  const scopeOf = (specId: string) => specScope(options.projectId?.(), specId);
  const guard = (capability: ResourceCapability<typeof SpecCapabilities>) =>
    requireCapability({
      resource: SpecCapabilities,
      capability,
      scope: (request) => scopeOf((request.params as { specId: string }).specId),
    });
  const automation = () => {
    if (!options.automation) {
      throw new WorkflowUnavailableError();
    }

    return options.automation;
  };

  const shownTo = (request: FastifyRequest, specId: string, record: Shown) =>
    automationOf(
      specId,
      record,
      {
        seesLimits: canViewLimits(request.authz, options.projectId?.(), specId),
        manages: request.authz.can({
          resource: SpecCapabilities,
          capability: SpecCapabilities.capabilities.Manage,
          scope: scopeOf(specId),
        }),
      },
      automation().loop.starting(specId),
    );
  const tags = ['Workflow'];

  typed.get(
    '/api/specs/:specId/automation',
    {
      onRequest: guard(SpecCapabilities.capabilities.View),
      schema: {
        tags,
        summary: 'Read automation of a Specification',
        description:
          'As the Runtime last looked at it; nothing is started or decided by this read. `off` with revision 0 before it was ever switched on. `unreadable` when its saved state cannot be read, so nothing starts: `damaged` until it is switched on again or off, `read-failed` when the file could not be opened, which the Runtime tries again and nothing replaces. `on` without `standing` until the first look after it was switched on or changed. Without the right to see provider limits a limit reads `agent-unavailable`. `capabilities.manage` says whether the caller may change it. Requires spec.view.',
        params: WorkflowSpecParamsSchema,
        response: { 200: contractRef(AutomationSchema), ...errors },
      },
    },
    (request, reply) =>
      answering(reply, async () => {
        const { specId } = request.params;
        const { store, resolve } = automation();
        const record = await readForDisplay(store, specId, (error) =>
          request.log.warn({ err: error, specId }, 'The automation record could not be read'),
        );
        if (record === undefined || typeof record === 'string') {
          // Only then: pages read this often, and a record says that the Specification was there.
          await resolve(specId);
        }

        return shownTo(request, specId, record);
      }),
  );

  typed.get(
    '/api/specs/:specId/automation/options',
    {
      onRequest: guard(SpecCapabilities.capabilities.View),
      schema: {
        tags,
        summary: 'Read which Tasks automation of a Specification could do',
        description:
          'Every Task in the order of the Tasks page, with why it cannot be chosen, the Tasks it waits for and how many times its work may be sent back before it is left to the owner. Requires spec.view.',
        params: WorkflowSpecParamsSchema,
        response: { 200: AutomationOptionsSchema, ...errors },
      },
    },
    (request, reply) =>
      answering(reply, async () => {
        const { specId } = request.params;

        return { specId, tasks: (await automation().views(specId)).tasks() };
      }),
  );

  typed.put(
    '/api/specs/:specId/automation',
    {
      onRequest: guard(SpecCapabilities.capabilities.Manage),
      schema: {
        tags,
        summary: 'Switch automation of a Specification on or off, pause it or change its Tasks',
        description:
          '`tasks` is the whole choice. A newly chosen Task must be approved and open (422 WORKFLOW_INPUT_INVALID); Tasks it depends on may be left out and are then reported in `missing`. `on` also continues after a pause, and its caller is the person agents are started for, with their rights at each start. `paused` and `off` stop further starts, never a working agent. 409 WORKFLOW_STATE_CONFLICT when `expectedRevision` is not the current one (0 while the state is `unreadable`; `on` and `off` then replace a `damaged` record, and its earlier numbers never come back), and 409 WORKFLOW_GIT_OPERATION_IN_PROGRESS for `on` or another choice while a Git operation in the checkout is unfinished. 503 WORKFLOW_UNAVAILABLE in a Runtime that does not run the agent Sessions of the project. Requires spec.manage.',
        params: WorkflowSpecParamsSchema,
        body: SetAutomationRequestSchema,
        response: { 200: contractRef(AutomationSchema), ...errors },
      },
    },
    (request, reply) =>
      answering(reply, async () => {
        const { specId } = request.params;
        const { loop, runs } = automation();
        if (!runs()) {
          throw new WorkflowUnavailableError();
        }

        const principal = request.authz.readContext().subject;

        return shownTo(request, specId, await loop.set(specId, request.body, principal));
      }),
  );

  done();
};
