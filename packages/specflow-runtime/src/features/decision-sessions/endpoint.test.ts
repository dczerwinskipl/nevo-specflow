import { createAuthorization } from '@nevo/authorization';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { WorkflowError } from '@nevo/specflow-engine';
import Fastify from 'fastify';
import { expect, it } from 'vitest';

import { RUNTIME_FASTIFY_OPTIONS } from '../../server/app';
import { registerRuntimeErrorHandler } from '../../server/error-handler';
import { registerSharedContracts } from '../../server/shared-contracts';
import { createRequestAuthorization } from '../auth/authorization/request-authorization';
import { AgentUnavailableError } from '../workflow';
import { decisionSessionsEndpoint } from './endpoint';
import type { CarryOutRequest } from './sessions';

const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;
const { View, Manage, StartSession } = SpecCapabilities.capabilities;
const { Create, ExecuteWrite } = SessionCapabilities.capabilities;
const NOTE = '0a1b2c3d-0000-4000-8000-000000000001';
const DECISION = '0a1b2c3d-0000-4000-8000-000000000002';
const REQUEST = '0a1b2c3d-0000-4000-8000-000000000003';
const subject = { kind: 'user' as const, id: 'someone' };
const ALL = [View, Manage, StartSession, Create, ExecuteWrite];

function setup({
  capabilities = ALL,
  error,
  available = true,
}: {
  capabilities?: readonly (typeof ALL)[number][];
  error?: Error;
  available?: boolean;
} = {}) {
  const requests: CarryOutRequest[] = [];
  const policy = createAuthorization({
    resources: [SpecCapabilities, SessionCapabilities],
    roles: { person: [...capabilities] },
    assignments: [{ subject, role: 'person', scope: { projectId: 'p' } }],
  });
  const app = Fastify({ ajv, schemaController });
  registerSharedContracts(app);
  registerRuntimeErrorHandler(app);
  app.decorateRequest('authz', {
    getter: () => createRequestAuthorization({ mode: 'subject', subject }, policy),
  });
  app.register(decisionSessionsEndpoint, {
    projectId: () => 'p',
    ...(available
      ? {
          decisions: {
            carryOut: (request) => {
              requests.push(request);

              return error
                ? Promise.reject(error)
                : Promise.resolve({ sessionId: 'session', turnId: 'turn' });
            },
          },
        }
      : {}),
  });
  const post = (body: object = {}) =>
    app.inject({
      method: 'POST',
      url: `/api/specs/spec-1/notes/${NOTE}/carry-out`,
      payload: { requestId: REQUEST, decision: DECISION, ...body },
    });

  return { requests, post };
}

it('starts the agent for the owner and answers with its Session', async () => {
  const f = setup();
  const response = await f.post({ provider: 'codex', model: 'model-b' });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ sessionId: 'session', turnId: 'turn' });
  expect(f.requests).toMatchObject([
    {
      specId: 'spec-1',
      noteId: NOTE,
      decisionId: DECISION,
      requestId: REQUEST,
      startedBy: 'owner',
      agent: { provider: 'codex', model: 'model-b' },
    },
  ]);
});

it.each(ALL.filter((capability) => capability !== View))(
  'starts nothing without %s',
  async (missing) => {
    const f = setup({ capabilities: ALL.filter((capability) => capability !== missing) });
    expect((await f.post()).statusCode).toBe(403);
    expect(f.requests).toEqual([]);
  },
);

it('refuses a model without its provider', async () => {
  const f = setup();
  const response = await f.post({ model: 'model-b' });
  expect(response.json()).toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
  expect(f.requests).toEqual([]);
});

it.each<[number, string, Error]>([
  [409, 'WORKFLOW_NOTE_STATE_INVALID', new WorkflowError('WORKFLOW_NOTE_STATE_INVALID', 'No.')],
  [
    409,
    'WORKFLOW_AGENT_UNAVAILABLE',
    new AgentUnavailableError({ kind: 'unavailable', reason: 'checkout-busy' }, 'Busy.'),
  ],
])('answers a refusal with %i %s', async (status, code, error) => {
  const response = await setup({ error }).post();
  expect(response.statusCode).toBe(status);
  expect(response.json()).toMatchObject({ code });
});

it('is unavailable without agents', async () => {
  const response = await setup({ available: false }).post();
  expect(response.statusCode).toBe(503);
});
