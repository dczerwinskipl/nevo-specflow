import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ownExecutorIdentity, type ExecutorIdentity } from '@nevo/specflow-engine';
import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  inspectCreateSpecification,
  installDefinitionsForTesting,
  type SpecFlowEngine,
} from '@nevo/specflow-engine/testing';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authCookieNames } from '../../src/features/auth/authentication/http/cookies';
import { InMemoryAuthenticationStore } from '../../src/features/auth/authentication/store/in-memory-store';
import { redactFirstStepNotStarted } from '../../src/features/agent-execution/step-execution/checkout-hold';
import { createOperationProgressRegistry } from '../../src/features/operations';
import type { FirstStepStarter } from '../../src/features/specs';
import { createFileFirstStepIntentStore } from '../../src/features/specs/create/first-step-store';
import { firstStepIntentDirectory } from '../../src/features/specs/create/first-step';
import {
  CREATE_REQUEST_RELATIVE_DIR,
  createFileCreateRequestStore,
} from '../../src/features/specs/create/request-store';
import { createRuntimeApp, RUNTIME_FASTIFY_OPTIONS } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';
import { ARCHETYPE_REQUEST } from '../support/archetype';

// The Runtime's validator options and serializer factory. Fastify's default serializer resolves
// every shared contract for every route and status, which takes seconds for each app a test builds.
const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

const roots: string[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await Promise.all(
    roots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })),
  );
});

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd });
}

async function project(): Promise<SpecFlowEngine> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-create-first-step-')));
  roots.push(root);
  git(root, 'init', '-q');
  await mkdir(join(root, '.nevo'));
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await writeFile(join(root, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: false\n');
  git(root, 'add', '.gitignore', '.nevo/config.yaml');
  git(
    root,
    '-c',
    'user.name=SpecFlow Test',
    '-c',
    'user.email=specflow@example.invalid',
    'commit',
    '-qm',
    'initial',
  );
  const engine = await bootstrapProjectHome(root);
  await installDefinitionsForTesting(engine);

  return engine;
}

/**
 * A starter that records its calls; `refuse` makes it refuse like a busy project, `fail` fail like
 * a shutdown or an unexpected error (not the agent's answer).
 */
function fakeStarter(options: { refuse?: boolean; fail?: boolean } = {}) {
  const start = vi.fn<FirstStepStarter['start']>((input) =>
    options.refuse
      ? Promise.reject(new Error('busy'))
      : options.fail
        ? Promise.reject(new Error('Runtime is shutting down'))
        : Promise.resolve({ sessionId: `session-${input.operationId}`, attemptId: 'attempt-1' }),
  );
  const starter: FirstStepStarter = {
    start,
    refusal: (error) =>
      error instanceof Error && error.message === 'busy'
        ? {
            code: 'WORKFLOW_AGENT_UNAVAILABLE',
            agent: { kind: 'unavailable', reason: 'checkout-busy', detail: 'Another agent works.' },
          }
        : undefined,
  };

  return { starter, start };
}

async function server(
  engine: SpecFlowEngine,
  starter: FirstStepStarter,
  options: { readonly listen?: boolean } = {},
) {
  const store = new InMemoryAuthenticationStore();
  const session = store.createSession({
    userId: 'demo-user',
    authenticatedWith: { kind: 'password' },
  });
  const headers = { cookie: authCookieNames(passwordConfig().server.port).session + '=' + session };
  const registry = createOperationProgressRegistry();
  const app = await createRuntimeApp(
    {
      ...passwordConfig(),
      authorization: { assignments: [{ userId: 'demo-user', role: 'developer', scope: {} }] },
    },
    { auth: { store }, specs: { engine, firstStepStarter: starter }, operations: { registry } },
  );
  apps.push(app);
  // The startup steps run once the server listens (as `nevo-specflow start` does).
  if (options.listen === false) {
    await app.ready();
  } else {
    await app.listen({ host: '127.0.0.1', port: 0 });
  }

  const post = (body: Record<string, unknown>, prefer?: string) =>
    app.inject({
      method: 'POST',
      url: '/api/specs',
      headers: { ...headers, ...(prefer !== undefined ? { prefer } : {}) },
      payload: { ...ARCHETYPE_REQUEST, ...body },
    });
  const inspect = (operationId: string) =>
    app.inject({ method: 'GET', url: `/api/specs/create/operations/${operationId}`, headers });
  const untilSettled = async (operationId: string) => {
    for (let attempt = 0; attempt < 1200; attempt++) {
      const body = (await inspect(operationId)).json<Record<string, unknown>>();
      if (body.status === 'completed') {
        while (registry.peek(operationId, 'specification-create')?.status === 'running') {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }

        return body;
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    throw new Error('create did not complete');
  };

  const operations = () =>
    app.inject({ method: 'GET', url: '/api/specs/operations', headers }).then((response) =>
      response.json<{
        items: { operationId: string; status: string; steps?: { id: string; status: string }[] }[];
      }>(),
    );

  return { app, post, inspect, untilSettled, operations };
}

const intentFiles = async (engine: SpecFlowEngine) =>
  readdir(firstStepIntentDirectory(engine)).catch(() => [] as string[]);

const firstStep = { run: 'agent', provider: 'claude', model: 'sonnet' } as const;

describe('Create with a first-step intent (real Git)', () => {
  it('answers 202, then starts the first step with the agent as the caller', async () => {
    const engine = await project();
    const { starter, start } = fakeStarter();
    const { post, untilSettled, operations } = await server(engine, starter);
    const operationId = randomUUID();

    const response = await post(
      {
        operationId,
        title: 'Agent first',
        firstStep,
        target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
      },
      'respond-async',
    );
    expect(response.statusCode).toBe(202);

    const settled = await untilSettled(operationId);
    expect(settled.firstStep).toEqual({
      status: 'started',
      step: { id: 'requirements', title: 'Gather requirements' },
      sessionId: `session-${operationId}`,
      attemptId: 'attempt-1',
    });
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]![0]).toMatchObject({
      operationId,
      specId: settled.specId,
      step: 'requirements',
      provider: 'claude',
      model: 'sonnet',
    });
    expect(start.mock.calls[0]![0].principal).toContain('demo-user');

    const row = (await operations()).items.find((item) => item.operationId === operationId);
    expect(row?.steps?.at(-1)).toEqual({ id: 'starting-agent', status: 'done' });
  }, 240000);

  it('replays idempotently: the same request never starts twice, another intent is a conflict', async () => {
    const engine = await project();
    const { starter, start } = fakeStarter();
    const { post, untilSettled } = await server(engine, starter);
    const operationId = randomUUID();
    const body = {
      operationId,
      title: 'Agent replay',
      firstStep,
      target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
    };
    expect((await post(body, 'respond-async')).statusCode).toBe(202);
    const settled = await untilSettled(operationId);

    const replay = await post(body);
    expect(replay.statusCode).toBe(201);
    expect(replay.json()).toMatchObject({ specId: settled.specId, firstStep: settled.firstStep });
    expect(start).toHaveBeenCalledTimes(1);

    const otherAgent = await post({ ...body, firstStep: { ...firstStep, provider: 'codex' } });
    expect(otherAgent.statusCode).toBe(409);
    expect(otherAgent.json()).toMatchObject({ code: 'CREATE_CONFLICT' });
    const { firstStep: _dropped, ...withoutIntent } = body;
    expect((await post(withoutIntent)).statusCode).toBe(409);
  }, 240000);

  it('starts the agent once after a restart during its start, only when the server listens and the provider is ready (B1)', async () => {
    const engine = await project();
    const operationId = randomUUID();
    // The Runtime was killed during the agent start: the Create completed, the intent has no result.
    const created = await createSpecificationForTesting(engine, {
      archetype: { id: 'minimal', version: 1 },
      operationId,
      title: 'Killed during the agent start',
      created: '2026-11-27',
      target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
    });
    await createFileFirstStepIntentStore(firstStepIntentDirectory(engine)).write({
      version: 1,
      operationId,
      principal: 'owner-principal',
      request: firstStep,
      step: { id: 'requirements', title: 'Gather requirements' },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
    });

    // The provider answers its first check a moment after the restart; a start judged before that
    // would be refused as "provider not ready".
    let providerReady = false;
    let release!: () => void;
    const checked = new Promise<void>((resolve) => {
      release = () => {
        providerReady = true;
        resolve();
      };
    });
    const start = vi.fn<FirstStepStarter['start']>((input) =>
      providerReady
        ? Promise.resolve({ sessionId: `session-${input.operationId}`, attemptId: 'attempt-1' })
        : Promise.reject(new Error('not ready')),
    );
    const starter: FirstStepStarter = {
      start,
      ready: () => checked,
      refusal: (error) =>
        error instanceof Error && error.message === 'not ready'
          ? {
              code: 'WORKFLOW_AGENT_UNAVAILABLE',
              agent: { kind: 'unavailable', reason: 'provider-not-ready' },
              detail: 'The provider claude is not ready.',
            }
          : undefined,
    };

    const restarted = await server(engine, starter, { listen: false });
    // Ready but not listening: nothing is started yet.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(start).not.toHaveBeenCalled();
    await restarted.app.listen({ host: '127.0.0.1', port: 0 });
    // Listening, but the provider has not answered: still nothing is judged.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(start).not.toHaveBeenCalled();

    release();
    await vi.waitFor(async () =>
      expect((await restarted.inspect(operationId)).json()).toMatchObject({
        status: 'completed',
        specId: created.specId,
        firstStep: { status: 'started', sessionId: `session-${operationId}` },
      }),
    );
    expect(start).toHaveBeenCalledTimes(1);
    await restarted.app.close();

    // Another restart never starts it again.
    const again = fakeStarter();
    await server(engine, again.starter);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(again.start).not.toHaveBeenCalled();
  }, 240000);

  it('keeps the Create completed when the start is refused, with why', async () => {
    const engine = await project();
    const { starter } = fakeStarter({ refuse: true });
    const { post, untilSettled, operations } = await server(engine, starter);
    const operationId = randomUUID();

    expect(
      (
        await post(
          {
            operationId,
            title: 'Agent refused',
            firstStep,
            target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
          },
          'respond-async',
        )
      ).statusCode,
    ).toBe(202);
    const settled = await untilSettled(operationId);
    expect(settled).toMatchObject({
      status: 'completed',
      firstStep: {
        status: 'not-started',
        step: { id: 'requirements', title: 'Gather requirements' },
        code: 'WORKFLOW_AGENT_UNAVAILABLE',
        agent: { kind: 'unavailable', reason: 'checkout-busy' },
      },
    });
    const row = (await operations()).items.find((item) => item.operationId === operationId);
    expect(row?.status).toBe('completed');
    expect(row?.steps?.at(-1)).toEqual({ id: 'starting-agent', status: 'skipped' });
  }, 240000);

  it('resumes a pending intent of a completed Create when the Runtime starts again', async () => {
    const engine = await project();
    const operationId = randomUUID();
    // The Runtime stopped after the Create completed and before its agent start: the journal is
    // completed and the stored intent has no result.
    const created = await createSpecificationForTesting(engine, {
      archetype: { id: 'minimal', version: 1 },
      operationId,
      title: 'Agent after restart',
      created: '2026-11-26',
      target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
    });
    await createFileFirstStepIntentStore(firstStepIntentDirectory(engine)).write({
      version: 1,
      operationId,
      principal: 'owner-principal',
      request: firstStep,
      step: { id: 'requirements', title: 'Gather requirements' },
      createdAt: new Date(Date.now() - 60_000).toISOString(),
    });

    const { starter, start } = fakeStarter();
    const { inspect } = await server(engine, starter);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1), { timeout: 30000 });
    expect(start.mock.calls[0]![0]).toMatchObject({
      operationId,
      specId: created.specId,
      principal: 'owner-principal',
      step: 'requirements',
    });
    await vi.waitFor(async () =>
      expect((await inspect(operationId)).json()).toMatchObject({
        status: 'completed',
        firstStep: { status: 'started', sessionId: `session-${operationId}` },
      }),
    );
  }, 240000);

  it('keeps a start that failed for a passing reason pending, and the next start makes it once', async () => {
    const engine = await project();
    const operationId = randomUUID();
    const failing = fakeStarter({ fail: true });
    const first = await server(engine, failing.starter);
    expect(
      (
        await first.post(
          {
            operationId,
            title: 'Agent after a shutdown',
            firstStep,
            target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
          },
          'respond-async',
        )
      ).statusCode,
    ).toBe(202);
    // The first attempt and its in-process retries fail; nothing is recorded as final.
    await vi.waitFor(() => expect(failing.start).toHaveBeenCalledTimes(3), { timeout: 30000 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await first.inspect(operationId)).json()).toMatchObject({ status: 'in-progress' });
    const pending = await createFileFirstStepIntentStore(firstStepIntentDirectory(engine)).read(
      operationId,
    );
    expect(pending?.result).toBeUndefined();
    await first.app.close();

    // The next Runtime start makes the start, under the same operation (the same request id).
    const later = fakeStarter();
    const second = await server(engine, later.starter);
    await vi.waitFor(() => expect(later.start).toHaveBeenCalledTimes(1), { timeout: 30000 });
    expect(later.start.mock.calls[0]![0].operationId).toBe(
      failing.start.mock.calls[0]![0].operationId,
    );
    await vi.waitFor(async () =>
      expect((await second.inspect(operationId)).json()).toMatchObject({
        status: 'completed',
        firstStep: { status: 'started' },
      }),
    );
    await second.app.close();

    // A settled start is never made again (no double start after another restart).
    const third = fakeStarter();
    await server(engine, third.starter);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(third.start).not.toHaveBeenCalled();
  }, 240000);

  it('refuses a first step only the owner can do before anything is written', async () => {
    const engine = await project();
    const workflow = join(
      engine.context.project.homeRoot,
      '.nevo/definitions/workflow/specification-standard.yaml',
    );
    await writeFile(
      workflow,
      (await readFile(workflow, 'utf8')).replace('executors: [agent, human]', 'executors: [human]'),
    );
    const { starter, start } = fakeStarter();
    const { post, inspect } = await server(engine, starter);
    const operationId = randomUUID();

    const response = await post({
      operationId,
      title: 'Owner first',
      firstStep,
      target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'CREATE_OPERATION_INVALID' });
    expect((await inspect(operationId)).statusCode).toBe(404);
    expect(await intentFiles(engine)).toEqual([]);
    expect(start).not.toHaveBeenCalled();
  }, 240000);

  it('drops the intent of a Create that was refused', async () => {
    const engine = await project();
    const { starter } = fakeStarter();
    const { post } = await server(engine, starter);
    const response = await post({
      operationId: randomUUID(),
      title: 'Refused create',
      firstStep,
      catalogueRevision: 'stale',
      target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
    });
    expect(response.statusCode).toBe(409);
    expect(await intentFiles(engine)).toEqual([]);
  }, 240000);
});

/** A PID that ran and exited: what a killed Runtime leaves in its records. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ['-e', '']);

  return child.pid;
}

const requests = (engine: SpecFlowEngine) =>
  createFileCreateRequestStore(() =>
    join(engine.context.project.stateRoot, CREATE_REQUEST_RELATIVE_DIR),
  );

describe('a Create in flight when the Runtime died (real Git)', () => {
  /** The principal of the test's developer, as a request records it. */
  const OWNER = JSON.stringify({ kind: 'user', id: 'demo-user' });

  /** The Runtime that accepted it: a process that no longer runs. */
  const killedRuntime = async (): Promise<ExecutorIdentity> => ({
    ...(await ownExecutorIdentity()),
    pid: deadPid(),
  });

  /** What the killed Runtime had written before it died: the request and the first-step intent. */
  async function accepted(
    engine: SpecFlowEngine,
    operationId: string,
    title: string,
    record: {
      executor?: ExecutorIdentity | null;
      resumed?: true;
      principal?: string;
    } = {},
  ) {
    const body = {
      ...ARCHETYPE_REQUEST,
      operationId,
      title,
      firstStep,
      target: { kind: 'existing' as const, workspaceId: engine.workspace.workspaceId },
    };
    const before = new Date(Date.now() - 60_000).toISOString();
    const executor = record.executor === undefined ? await killedRuntime() : record.executor;
    await requests(engine).write({
      version: 1,
      operationId,
      principal: record.principal ?? OWNER,
      request: body,
      createdAt: before,
      ...(executor ? { executor } : {}),
      ...(record.resumed ? { resumed: true as const } : {}),
    });
    await createFileFirstStepIntentStore(firstStepIntentDirectory(engine)).write({
      version: 1,
      operationId,
      principal: record.principal ?? OWNER,
      request: firstStep,
      step: { id: 'requirements', title: 'Gather requirements' },
      createdAt: before,
    });

    return body;
  }

  it('runs a Create that died before its reservation at the next start, and its agent once', async () => {
    const engine = await project();
    const operationId = randomUUID();
    await accepted(engine, operationId, 'Died while reserving');

    const { starter, start } = fakeStarter();
    const first = await server(engine, starter);
    const settled = await first.untilSettled(operationId);
    expect(settled).toMatchObject({ status: 'completed', firstStep: { status: 'started' } });
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0]![0]).toMatchObject({ operationId, principal: OWNER });
    expect(await requests(engine).read(operationId)).toBeUndefined();
    expect((await engine.readRegistry()).specBindings).toHaveLength(1);
    await first.app.close();

    // Another restart neither creates again nor starts the agent again.
    const again = fakeStarter();
    await server(engine, again.starter);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(again.start).not.toHaveBeenCalled();
    expect((await engine.readRegistry()).specBindings).toHaveLength(1);
  }, 240000);

  it.each(['reservation', 'manifest', 'registry'])(
    'resumes a Create that died at %s from its journal, and starts its agent once',
    async (stage) => {
      const engine = await project();
      const operationId = randomUUID();
      const body = await accepted(engine, operationId, 'Died at ' + stage);
      // The killed Runtime's own run of the Engine Create, interrupted after `stage`.
      await expect(
        createSpecificationForTesting(
          engine,
          {
            operationId,
            title: body.title,
            created: new Date().toISOString().slice(0, 10),
            archetype: { id: body.archetypeId, version: body.archetypeVersion },
            catalogueRevision: body.catalogueRevision,
            target: body.target,
          },
          {
            afterEffect: (effect) =>
              effect === stage ? Promise.reject(new Error('killed')) : Promise.resolve(),
          },
        ),
      ).rejects.toThrow('killed');
      // Its executor is a process that no longer runs.
      const path = join(
        engine.context.project.stateRoot,
        'engine/operations/create',
        operationId + '.json',
      );
      const journal = JSON.parse(await readFile(path, 'utf8')) as {
        executor: { pid: number; processStartTime?: string };
      };
      const stuck = (await inspectCreateSpecification(engine, operationId))!;
      await writeFile(
        path,
        JSON.stringify({ ...journal, executor: { ...journal.executor, pid: deadPid() } }) + '\n',
      );

      const { starter, start } = fakeStarter();
      const { untilSettled } = await server(engine, starter);
      const settled = await untilSettled(operationId);
      expect(settled).toMatchObject({
        status: 'completed',
        specId: stuck.specId,
        firstStep: { status: 'started' },
      });
      expect(start).toHaveBeenCalledTimes(1);
      expect((await engine.readRegistry()).specBindings).toHaveLength(1);
    },
    240000,
  );

  it.each([
    ['its accepting Runtime cannot be judged', { executor: null }, 'CREATE_INTERRUPTED'],
    ['an earlier start already reran it', { resumed: true as const }, 'CREATE_INTERRUPTED'],
    [
      'its principal may no longer create',
      { principal: JSON.stringify({ kind: 'user', id: 'nobody' }) },
      'CREATE_RESUME_FORBIDDEN',
    ],
  ])(
    'settles, instead of rerunning, a Create when %s',
    async (_case, record, code) => {
      const engine = await project();
      const operationId = randomUUID();
      await accepted(engine, operationId, 'Not rerun', record);
      const { starter, start } = fakeStarter();
      const { inspect } = await server(engine, starter);
      await vi.waitFor(async () =>
        expect((await inspect(operationId)).json()).toMatchObject({ status: 'failed', code }),
      );
      expect(start).not.toHaveBeenCalled();
      expect((await engine.readRegistry()).specBindings).toHaveLength(0);
    },
    240000,
  );

  it('leaves a Create whose accepting Runtime still runs to it', async () => {
    const engine = await project();
    const operationId = randomUUID();
    await accepted(engine, operationId, 'Still running', { executor: await ownExecutorIdentity() });
    const { starter, start } = fakeStarter();
    const { inspect } = await server(engine, starter);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await inspect(operationId)).json()).toMatchObject({ status: 'in-progress' });
    expect(start).not.toHaveBeenCalled();
    expect((await engine.readRegistry()).specBindings).toHaveLength(0);
  }, 240000);

  it('keeps a Create that was refused readable as failed, never "not found"', async () => {
    const engine = await project();
    const { starter } = fakeStarter();
    const { post, inspect } = await server(engine, starter);
    const operationId = randomUUID();
    const response = await post({
      operationId,
      title: 'Refused create',
      catalogueRevision: 'stale',
      target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
    });
    expect(response.statusCode).toBe(409);
    expect((await inspect(operationId)).json()).toMatchObject({
      status: 'failed',
      code: response.json<{ code: string }>().code,
    });
  }, 240000);

  it.each([
    {
      name: 'a provider limit',
      agent: {
        kind: 'unavailable',
        reason: 'provider-not-ready',
        cause: 'provider-limit',
        until: '2026-12-24T22:00:00.000Z',
        detail: 'Secret: stopped on its limit.',
      },
      seen: { agent: { cause: 'provider-limit', until: '2026-12-24T22:00:00.000Z' } },
    },
    {
      name: 'who holds the checkout',
      agent: {
        kind: 'unavailable',
        reason: 'checkout-busy',
        detail: 'Secret Feature is being worked on.',
        holder: {
          kind: 'agent-working',
          subject: { specId: 'secret-spec', title: 'Secret Feature' },
          sessionId: 'secret-session',
        },
      },
      seen: { agent: { holder: { subject: { specId: 'secret-spec' } } } },
    },
  ] as const)(
    'tells $name to the creator who may see it, never on the progress stream',
    async ({ agent, seen }) => {
      const engine = await project();
      const store = new InMemoryAuthenticationStore();
      const cookieOf = (userId: string) => ({
        cookie: `${authCookieNames(passwordConfig().server.port).session}=${store.createSession({
          userId,
          authenticatedWith: { kind: 'password' },
        })}`,
      });
      const config = passwordConfig();
      if (config.authentication.mode !== 'required') {
        throw new Error('Users are required.');
      }

      const users = { ...config.authentication.users, other: { name: 'Other' } };
      const app = await createRuntimeApp(
        {
          ...config,
          authentication: { ...config.authentication, users },
          authorization: {
            assignments: [
              { userId: 'demo-user', role: 'admin', scope: {} },
              { userId: 'other', role: 'developer', scope: {} },
            ],
          },
        },
        {
          auth: { store },
          specs: {
            engine,
            firstStepStarter: {
              start: () => Promise.reject(new Error('refused')),
              refusal: () => ({ code: 'WORKFLOW_AGENT_UNAVAILABLE', agent, detail: agent.detail }),
              redact: (result, reader) =>
                redactFirstStepNotStarted(result, { ...reader, projectId: 'project' }),
            },
          },
          operations: { registry: createOperationProgressRegistry() },
        },
      );
      apps.push(app);
      await app.ready();

      const creator = cookieOf('demo-user');
      const operationId = randomUUID();
      const create = () =>
        app.inject({
          method: 'POST',
          url: '/api/specs',
          headers: creator,
          payload: {
            ...ARCHETYPE_REQUEST,
            operationId,
            title: 'New Spec',
            target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
            firstStep,
          },
        });
      const inspection = `/api/specs/create/operations/${operationId}`;

      // The retry publishes the result again.
      for (let run = 0; run < 2; run++) {
        const created = await create();
        expect(created.statusCode).toBe(201);
        expect(created.json()).toMatchObject({ firstStep: seen });

        for (const headers of [cookieOf('other'), creator]) {
          const stream = await app.inject({ url: `${inspection}/events`, headers });
          expect(stream.statusCode).toBe(200);
          expect(stream.body).toContain('not-started');
          expect(stream.body).not.toMatch(/secret|limit|22:00/i);
        }
      }

      // The creator's page reads the inspection for the result: it answers each what they may see.
      const own = await app.inject({ url: inspection, headers: creator });
      expect(own.json()).toMatchObject({ status: 'completed', firstStep: seen });
    },
    240000,
  );

  it('redacts stored firstStep checkout-busy holders on Create inspection and workflow actions without spec.view (#257)', async () => {
    const engine = await project();
    const store = new InMemoryAuthenticationStore();
    const session = store.createSession({
      userId: 'demo-user',
      authenticatedWith: { kind: 'password' },
    });
    const headers = {
      cookie: `${authCookieNames(passwordConfig().server.port).session}=${session}`,
    };

    const starter: FirstStepStarter = {
      start: () => Promise.reject(new Error('busy')),
      refusal: () => ({
        code: 'WORKFLOW_AGENT_UNAVAILABLE',
        detail:
          "The agent working on Secret Feature is working in this checkout; wait until it stops. Agents in other Specifications' worktrees do not block this one.",
        agent: {
          kind: 'unavailable',
          reason: 'checkout-busy',
          detail:
            "The agent working on Secret Feature is working in this checkout; wait until it stops. Agents in other Specifications' worktrees do not block this one.",
          holder: {
            kind: 'agent-working',
            subject: { specId: 'secret-spec', title: 'Secret Feature' },
            sessionId: 'secret-session',
          },
        },
      }),
    };

    const app = await createRuntimeApp(
      {
        ...passwordConfig(),
        authorization: { assignments: [{ userId: 'demo-user', role: 'developer', scope: {} }] },
      },
      { auth: { store }, specs: { engine, firstStepStarter: starter } },
    );
    apps.push(app);
    await app.ready();

    const operationId = randomUUID();
    const created = await app.inject({
      method: 'POST',
      url: '/api/specs',
      headers,
      payload: {
        ...ARCHETYPE_REQUEST,
        operationId,
        title: 'New Spec',
        target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
        firstStep: { run: 'agent', provider: 'codex' },
      },
    });
    expect(created.statusCode).toBe(201);
    const { specId } = created.json<{ specId: string }>();

    // Simulate a reader who can view the created spec, but NOT secret-spec.
    const limitedApp = await createRuntimeApp(
      {
        ...passwordConfig(),
        authorization: {
          assignments: [{ userId: 'demo-user', role: 'developer', scope: { specId } }],
        },
      },
      { auth: { store }, specs: { engine, firstStepStarter: starter } },
    );
    apps.push(limitedApp);
    await limitedApp.ready();

    const limitedActions = await limitedApp.inject({
      method: 'GET',
      url: `/api/specs/${specId}/workflow/actions`,
      headers,
    });
    expect(limitedActions.statusCode).toBe(200);
    expect(limitedActions.json()).toMatchObject({
      firstStepNotStarted: {
        status: 'not-started',
        agent: {
          kind: 'unavailable',
          reason: 'checkout-busy',
          holder: { kind: 'agent-working', redacted: true },
        },
      },
    });
    expect(JSON.stringify(limitedActions.json())).not.toContain('Secret Feature');
    expect(JSON.stringify(limitedActions.json())).not.toContain('secret-spec');

    // Create inspection without spec.view on secret-spec also redacts the stored refusal.
    const { createAuthorization } = await import('@nevo/authorization');
    const { SpecCapabilities } = await import('@nevo/specflow-contracts/specs');
    const { createRequestAuthorization } =
      await import('../../src/features/auth/authorization/request-authorization');
    const { specsCreateEndpoint } = await import('../../src/features/specs/create/endpoint');
    const { createFirstStep, firstStepIntentDirectory } =
      await import('../../src/features/specs/create/first-step');
    const { registerSharedContracts } = await import('../../src/server/shared-contracts');
    const { registerRuntimeErrorHandler } = await import('../../src/server/error-handler');
    const Fastify = (await import('fastify')).default;

    const limitedPolicy = createAuthorization({
      resources: [SpecCapabilities],
      roles: {
        creator: [SpecCapabilities.capabilities.Create],
        viewer: [SpecCapabilities.capabilities.View],
      },
      assignments: [
        { subject: { kind: 'user', id: 'limited' }, role: 'creator', scope: {} },
        { subject: { kind: 'user', id: 'limited' }, role: 'viewer', scope: { specId } },
      ],
    });
    const inspectApp = Fastify({ ajv, schemaController });
    registerSharedContracts(inspectApp);
    registerRuntimeErrorHandler(inspectApp);
    inspectApp.decorateRequest('authz', {
      getter: () =>
        createRequestAuthorization(
          { mode: 'subject', subject: { kind: 'user', id: 'limited' } },
          limitedPolicy,
        ),
    });
    inspectApp.register(specsCreateEndpoint, {
      engine,
      firstStep: createFirstStep({
        starter,
        directory: () => firstStepIntentDirectory(engine),
      }),
    });
    apps.push(inspectApp);

    const limitedInspect = await inspectApp.inject({
      method: 'GET',
      url: `/api/specs/create/operations/${operationId}`,
    });
    expect(limitedInspect.statusCode).toBe(200);
    expect(limitedInspect.json()).toMatchObject({
      firstStep: {
        status: 'not-started',
        agent: {
          kind: 'unavailable',
          reason: 'checkout-busy',
          holder: { kind: 'agent-working', redacted: true },
        },
      },
    });
    expect(JSON.stringify(limitedInspect.json())).not.toContain('Secret Feature');
    expect(JSON.stringify(limitedInspect.json())).not.toContain('secret-spec');

    const authorizedActions = await app.inject({
      method: 'GET',
      url: `/api/specs/${specId}/workflow/actions`,
      headers,
    });
    expect(authorizedActions.statusCode).toBe(200);
    expect(authorizedActions.json()).toMatchObject({
      firstStepNotStarted: {
        status: 'not-started',
        agent: {
          kind: 'unavailable',
          reason: 'checkout-busy',
          holder: {
            kind: 'agent-working',
            subject: { specId: 'secret-spec', title: 'Secret Feature' },
          },
        },
      },
    });
  }, 240000);
});
