import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  admitWorkspaceExecution,
  BranchUpdateError,
  recordBranchUpdateResolverAgentInLock,
  ProjectControlLockError,
  WorkspaceExecutionError,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { afterEach, expect, it, vi } from 'vitest';
import { createEngineSessionEffects, workspaceExecutionIdentity } from './engine';
import { createSessionCoordinator, type SessionCoordinator } from '../lifecycle/coordinator';
import { isProjectBusy } from '../lifecycle/effects';
import { openSessionStore } from '../persistence/store';
import { createMockDriver } from '../providers/mock';
import type { SessionDriver } from '../providers/driver';
import { SessionError } from '../errors';

vi.mock('@nevo/specflow-engine', async (original) => ({
  ...(await original<typeof import('@nevo/specflow-engine')>()),
  admitWorkspaceExecution: vi.fn(),
  recordBranchUpdateResolverAgentInLock: vi.fn(),
}));
const admit = vi.mocked(admitWorkspaceExecution);
const recordAgent = vi.mocked(recordBranchUpdateResolverAgentInLock);

let root = '',
  runtime: SessionCoordinator | undefined;
afterEach(async () => {
  await runtime?.close();
  runtime = undefined;
  admit.mockReset();
  recordAgent.mockReset();
  if (root) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
});

/** An Engine whose own checkout is `workspace`: admission needs no registry read for it. */
function engineIn(workspace: string) {
  return {
    workspace: { workspaceId: 'workspace', root: workspace },
    context: { project: { projectId: 'project', gitInstanceId: 'git' } },
  } as unknown as SpecFlowEngine;
}

function identityIn(engine: SpecFlowEngine) {
  return {
    invocationId: randomUUID(),
    sessionId: randomUUID(),
    binding: 'b'.repeat(64),
    workspace: engine.workspace.root,
    workspaceIdentity: workspaceExecutionIdentity(engine),
  };
}

const busy = () =>
  new ProjectControlLockError(
    'CONTROL_LOCK_BUSY',
    'Another process owns the project control lock; retry after it settles.',
  );

it.each([
  ['the project control lock stayed busy', busy, 'project-busy'],
  [
    'the workspace was not available',
    () =>
      new WorkspaceExecutionError(
        'EXECUTION_CONFLICT',
        'The execution workspace is not available.',
      ),
    'execution-workspace-unavailable',
  ],
])('refuses an admission that recorded nothing because %s', async (_case, failure, reason) => {
  const engine = engineIn(join(tmpdir(), 'checkout'));
  const error = failure();
  admit.mockRejectedValueOnce(error);
  await expect(createEngineSessionEffects(engine).admit(identityIn(engine))).rejects.toMatchObject({
    code: 'TURN_CONFLICT',
    details: { reason },
    cause: error,
  });
});

it.each([
  ['the busy project', busy, true],
  [
    'a corrupt claim',
    () => new WorkspaceExecutionError('EXECUTION_CORRUPT', 'Journal is inconsistent.'),
    false,
  ],
])('tells a settlement refused by %s from any other failure', async (_case, failure, expected) => {
  const engine = engineIn(join(tmpdir(), 'checkout'));
  admit.mockResolvedValueOnce({
    phase: 'admitted',
    workspace: { root: engine.workspace.root },
  } as unknown as Awaited<ReturnType<typeof admitWorkspaceExecution>>);
  const claim = await createEngineSessionEffects(engine, {
    settleAgentAttempt: () => Promise.reject(failure()),
  }).admit({ ...identityIn(engine), attemptId: randomUUID() });
  const refused = await claim
    .settle({ process: 'stopped', outcome: 'completed' })
    .catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
  expect(isProjectBusy(refused)).toBe(expected);
});

it('binds a resolver Turn to its branch update and records its agent in the admission section', async () => {
  const engine = engineIn(join(tmpdir(), 'checkout'));
  const identity = {
    ...identityIn(engine),
    branchUpdate: {
      operationId: randomUUID(),
      turnId: randomUUID(),
      agent: { provider: 'codex', model: 'model-a' },
    },
  };
  const order: string[] = [];
  recordAgent.mockImplementation(() => {
    order.push('record');

    return Promise.resolve();
  });
  admit.mockImplementationOnce(async (_engine, intent, _target, options) => {
    expect(intent).toMatchObject({
      operationId: identity.invocationId,
      ownerId: identity.sessionId,
      branchUpdateOperationId: identity.branchUpdate.operationId,
    });
    await options?.beforePublish?.();
    order.push('publish');

    return {
      phase: 'admitted',
      workspace: { root: engine.workspace.root },
    } as unknown as Awaited<ReturnType<typeof admitWorkspaceExecution>>;
  });
  await createEngineSessionEffects(engine).admit(identity);
  expect(recordAgent).toHaveBeenCalledWith(engine, {
    operationId: identity.branchUpdate.operationId,
    sessionId: identity.sessionId,
    turnId: identity.branchUpdate.turnId,
    provider: 'codex',
    model: 'model-a',
  });
  expect(order).toEqual(['record', 'publish']);
});

it('refuses a resolver Turn the update no longer admits as never started', async () => {
  const engine = engineIn(join(tmpdir(), 'checkout'));
  const error = new BranchUpdateError('BRANCH_UPDATE_STATE_INVALID', 'Not the resolver.');
  admit.mockRejectedValueOnce(error);
  await expect(
    createEngineSessionEffects(engine).admit({
      ...identityIn(engine),
      branchUpdate: {
        operationId: randomUUID(),
        turnId: randomUUID(),
        agent: { provider: 'codex' },
      },
    }),
  ).rejects.toMatchObject({
    code: 'TURN_CONFLICT',
    details: { reason: 'branch-update-not-resolvable' },
  });
});

it('keeps any other Engine failure uncertain, with what the Engine said', async () => {
  const engine = engineIn(join(tmpdir(), 'checkout'));
  const error = new WorkspaceExecutionError('EXECUTION_CORRUPT', 'Journal is inconsistent.');
  admit.mockRejectedValueOnce(error);
  const refusal = await createEngineSessionEffects(engine)
    .admit(identityIn(engine))
    .catch((caught: unknown) => caught);
  expect(refusal).toBeInstanceOf(SessionError);
  expect(refusal).toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED', cause: error });
  // The Engine's words stay in the Runtime's log, never in the client's error details.
  expect((refusal as SessionError).details).toBeUndefined();
});

// Dogfood 5b N1, the suspected cause: a busy control lock at admission ends the Turn as an agent
// that did not start, at once, instead of an unknown outcome that waits for recovery.
it('ends a Turn whose admission found the control lock busy as not started, with its reason', async () => {
  root = await mkdtemp(join(tmpdir(), 'engine-effects-'));
  const engine = engineIn(root);
  admit.mockRejectedValue(busy());
  const start = vi.fn<SessionDriver['start']>();
  const driver: SessionDriver = {
    ...createMockDriver(),
    supportsManagedWrites: true,
    describe: () => ({
      ...createMockDriver().describe(),
      providerId: 'controlled',
      modes: ['read-only', 'workspace-write'],
    }),
    validate: () => undefined,
    contextScope: () => 'account',
    start,
  };
  const warn = vi.fn();
  runtime = createSessionCoordinator(
    await openSessionStore({ directory: root, projectId: 'project' }),
    driver,
    'project',
    true,
    {
      kind: 'read-only',
      workspace: root,
      temporaryRoot: root,
      workspaceIdentity: workspaceExecutionIdentity(engine),
    },
    createEngineSessionEffects(engine),
    undefined,
    undefined,
    undefined,
    { warn },
  );
  const { sessionId } = await runtime.create('actor', {
    requestId: randomUUID(),
    providerId: 'controlled',
    mode: 'workspace-write',
    providerModeId: 'acceptEdits',
  });
  await runtime.start('actor', sessionId, { requestId: randomUUID(), message: 'Write' });
  await vi.waitFor(async () =>
    expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn).toBeUndefined(),
  );
  const outcome = (await runtime.snapshot(sessionId, 'actor')).entries.at(-1);
  expect(outcome).toMatchObject({
    kind: 'outcome',
    text: { text: 'failed' },
    error: { code: 'TURN_CONFLICT', reason: 'project-busy' },
  });
  expect(start).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();
}, 20000);
