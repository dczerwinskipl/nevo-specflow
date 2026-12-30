import { ProjectHomeError, type SpecFlowEngine } from '@nevo/specflow-engine';
import type { FastifyInstance } from 'fastify';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { authCookieNames } from '../../src/features/auth/authentication/http/cookies';
import { InMemoryAuthenticationStore } from '../../src/features/auth/authentication/store/in-memory-store';
import { createRuntimeApp } from '../../src/server/app';
import { INTERNAL_ERROR_CODE, registerRuntimeErrorHandler } from '../../src/server/error-handler';
import { passwordConfig } from '../auth/support/config';
import { ARCHETYPE_REQUEST } from '../support/archetype';

const SECRET_PATH = '/home/secret/proj/.nevo/local/state/engine/operations/create/x.json';
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

function eacces(): Error {
  return Object.assign(new Error(`EACCES: permission denied, open '${SECRET_PATH}'`), {
    code: 'EACCES',
    errno: -13,
    syscall: 'open',
    path: SECRET_PATH,
  });
}

function expectGeneric(body: string): void {
  expect(JSON.parse(body)).toEqual({ error: INTERNAL_ERROR_CODE, code: INTERNAL_ERROR_CODE });
  for (const leak of ['EACCES', 'secret', '.nevo', 'permission denied', 'at ', '/home']) {
    expect(body).not.toContain(leak);
  }
}

describe('Runtime error handler', () => {
  it('answers a generic 500 for an untyped error and keeps 4xx errors', async () => {
    const app = Fastify({ logger: false });
    apps.push(app);
    registerRuntimeErrorHandler(app);
    app.get('/boom', () => {
      throw eacces();
    });
    app.get('/bad', () => {
      throw Object.assign(new Error('nope'), { statusCode: 400 });
    });
    await app.ready();

    const boom = await app.inject({ method: 'GET', url: '/boom' });
    expect(boom.statusCode).toBe(500);
    expectGeneric(boom.body);

    const bad = await app.inject({ method: 'GET', url: '/bad' });
    expect(bad.statusCode).toBe(400);
  });

  it('answers a replaced repository with its code and message, whatever the route declares', async () => {
    const app = Fastify({ logger: false });
    apps.push(app);
    registerRuntimeErrorHandler(app);
    const source = { type: 'object', properties: { error: { const: 'other' } } };
    app.get('/read', { schema: { response: { 503: source } } }, () => {
      throw new ProjectHomeError('PROJECT_HOME_MISMATCH', 'Restart SpecFlow.');
    });
    await app.ready();

    const response = await app.inject({ method: 'GET', url: '/read' });
    expect(response.statusCode).toBe(503);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.json()).toEqual({
      error: 'PROJECT_HOME_MISMATCH',
      code: 'PROJECT_HOME_MISMATCH',
      message: 'Restart SpecFlow.',
    });
  });
});

describe('untyped Engine failures on the Create routes', () => {
  async function server() {
    // The start reads where the state is. After it any access to the Engine fails like a filesystem
    // error would.
    let isStarted = false;
    const engine = new Proxy(
      {},
      {
        get(_, key) {
          if (key === 'context' && !isStarted) {
            return { project: { stateRoot: '/home/secret/proj/.nevo/local/state' } };
          }

          throw eacces();
        },
      },
    ) as unknown as SpecFlowEngine;
    const store = new InMemoryAuthenticationStore();
    const session = store.createSession({
      userId: 'demo-user',
      authenticatedWith: { kind: 'password' },
    });
    const headers = {
      cookie: authCookieNames(passwordConfig().server.port).session + '=' + session,
    };
    const app = await createRuntimeApp(
      {
        ...passwordConfig(),
        authorization: { assignments: [{ userId: 'demo-user', role: 'developer', scope: {} }] },
      },
      { auth: { store }, specs: { engine } },
    );
    apps.push(app);
    await app.ready();
    isStarted = true;

    return { app, headers };
  }

  it.each([
    ['GET', '/api/specs/create-options', undefined],
    ['GET', '/api/specs/create/operations/6f1d2c34-5b6a-4c7d-8e9f-0a1b2c3d4e5f', undefined],
    ['POST', '/api/specs', { ...ARCHETYPE_REQUEST, title: 'T', goal: 'G' }],
  ] as const)('%s %s masks the cause', async (method, url, payload) => {
    const { app, headers } = await server();
    const response = await app.inject({
      method,
      url,
      headers,
      ...(payload ? { payload } : {}),
    });
    expect(response.statusCode).toBe(500);
    expectGeneric(response.body);
  });
});
