import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { bootstrapProjectHome } from '@nevo/specflow-engine/testing';
import Fastify, { type FastifySchema } from 'fastify';
import { Type } from 'typebox';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  configureRuntimeApp,
  RUNTIME_FASTIFY_OPTIONS,
  type createRuntimeApp,
  type RuntimeAppDependencies,
} from '../../src/server/app';
import { noAuthConfig, oidcConfig, passwordConfig } from '../auth/support/config';

// Real Git and an Engine bootstrap: slow on Windows.
const setupTimeoutMs = process.platform === 'win32' ? 120_000 : 45_000;

let root = '';
let engine: Awaited<ReturnType<typeof bootstrapProjectHome>>;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-request-schemas-')));
  execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true });
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await mkdir(join(root, '.nevo'));
  await writeFile(join(root, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: false\n');
  engine = await bootstrapProjectHome(root);
}, setupTimeoutMs);

afterAll(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true });
  }
});

/** The parts of a request that are always text on the wire. */
const TEXT_PARTS = ['querystring', 'params', 'headers'] as const;
const NOT_TEXT = new Set<unknown>(['number', 'integer', 'boolean']);

/**
 * Where a schema asks for a number or a boolean, through every keyword and shared schema. The
 * Runtime validates without coercion, so such a value in an address or a header never matches.
 */
function notText(
  schema: unknown,
  sharedSchema: (id: string) => unknown,
  at: string,
  seen = new Set<unknown>(),
): string[] {
  if (typeof schema !== 'object' || schema === null || seen.has(schema)) {
    return [];
  }

  seen.add(schema);
  const node = schema as Record<string, unknown>;
  const types = [node.type].flat();
  const values: unknown[] = [node.const, node.enum].flat();
  const own =
    types.some((type) => NOT_TEXT.has(type)) || values.some((value) => NOT_TEXT.has(typeof value))
      ? [at]
      : [];
  if (typeof node.$ref === 'string') {
    own.push(...notText(sharedSchema(node.$ref.replace(/#.*$/, '')), sharedSchema, at, seen));
  }

  return [
    ...own,
    ...Object.entries(node).flatMap(([key, value]) =>
      notText(value, sharedSchema, `${at}/${key}`, seen),
    ),
  ];
}

/** Every route of a composed Runtime, as registered, and where its schemas do not ask for text. */
async function registeredRoutes(
  config: Parameters<typeof configureRuntimeApp>[1],
  dependencies: RuntimeAppDependencies,
  extra?: (app: Awaited<ReturnType<typeof createRuntimeApp>>) => void,
) {
  const app = Fastify(RUNTIME_FASTIFY_OPTIONS);
  const routes: { name: string; schema: FastifySchema }[] = [];
  app.addHook('onRoute', ({ method, url, schema }) => {
    // Fastify adds a HEAD twin with the same schema to every GET.
    if (method !== 'HEAD') {
      routes.push({ name: `${String(method)} ${url}`, schema: schema ?? {} });
    }
  });
  await configureRuntimeApp(app, config, dependencies);
  extra?.(app);
  try {
    await app.ready();

    return {
      names: routes.map((route) => route.name),
      problems: routes.flatMap(({ name, schema }) =>
        TEXT_PARTS.flatMap((part) =>
          notText(schema[part], (id) => app.getSchema(id), `${name} ${part}`),
        ),
      ),
    };
  } finally {
    await app.close();
  }
}

describe('Request schemas of the Runtime routes', () => {
  it('declares only text in the query, path and headers of every route', async () => {
    const local = noAuthConfig();
    // As `nevo-specflow start` composes it: with the Engine and managed Sessions.
    const project = await registeredRoutes(
      { ...local, sessions: { enabled: true, providers: { mock: { enabled: true } } } },
      { specs: { engine } },
    );
    const demo = await registeredRoutes(local, { dataMode: 'demo' });
    const password = await registeredRoutes(passwordConfig(), {});
    const oidc = await registeredRoutes(oidcConfig({}), {});

    // Routes that only the Engine, managed Sessions or the demo bring.
    expect(project.names).toEqual(
      expect.arrayContaining([
        'GET /api/specs/:specId/workflow/agent-execution/:operationId/events',
        'GET /api/sessions/:sessionId/workspace/file/raw',
      ]),
    );
    expect(demo.names.some((name) => name.includes('/api/demo/'))).toBe(true);
    // Such a value is a string with a pattern, or the literals 'true' and 'false', which the
    // handler converts (`architecture.runtime.endpoint-policy`).
    for (const { problems } of [project, demo, password, oidc]) {
      expect(problems).toEqual([]);
    }
  });

  it('finds a number or a boolean wherever a route hides it', async () => {
    const shared = Type.Object({ page: Type.Integer() }, { $id: 'PageForTest' });
    const text = { tags: ['Runtime'], summary: 'A test route' };
    const { problems } = await registeredRoutes(noAuthConfig(), {}, (app) => {
      app.addSchema(shared);
      app.get(
        '/api/test/:id',
        {
          schema: {
            ...text,
            params: Type.Object({ id: Type.Number() }),
            headers: Type.Object({ 'x-count': Type.Optional(Type.Integer()) }),
            querystring: Type.Object({
              all: Type.Optional(Type.Union([Type.String(), Type.Boolean()])),
              one: Type.Literal(1),
              type: Type.String(),
            }),
          },
        },
        () => '',
      );
      app.get(
        '/api/test-ref',
        { schema: { ...text, querystring: { $ref: 'PageForTest#' } } },
        () => '',
      );
      app.get(
        '/api/test-all',
        {
          schema: {
            ...text,
            querystring: { type: 'object', allOf: [Type.Object({ on: Type.Boolean() })] },
          },
        },
        () => '',
      );
    });

    expect(problems.filter((problem) => problem.includes('/api/test'))).toEqual([
      'GET /api/test/:id querystring/properties/all/anyOf/1',
      'GET /api/test/:id querystring/properties/one',
      'GET /api/test/:id params/properties/id',
      'GET /api/test/:id headers/properties/x-count',
      'GET /api/test-ref querystring/properties/page',
      'GET /api/test-all querystring/allOf/0/properties/on',
    ]);
  });
});
