import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  admitWorkspaceExecution,
  BranchUpdateError,
  commitLeftDecisions,
  flushDocumentCommits,
  inspectWorkspaceExecution,
  recordBranchUpdateResolverAgentInLock,
  ProjectControlLockError,
  WorkspaceExecutionError,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  commitLeftDecisions: vi.fn(),
  flushDocumentCommits: vi.fn(),
  inspectWorkspaceExecution: vi.fn(),
  recordBranchUpdateResolverAgentInLock: vi.fn(),
}));
const admit = vi.mocked(admitWorkspaceExecution);
const commitLeft = vi.mocked(commitLeftDecisions);
const flush = vi.mocked(flushDocumentCommits);
const inspect = vi.mocked(inspectWorkspaceExecution);
const recordAgent = vi.mocked(recordBranchUpdateResolverAgentInLock);

let root = '',
  runtime: SessionCoordinator | undefined;
afterEach(async () => {
  await runtime?.close();
  runtime = undefined;
  admit.mockReset();
  commitLeft.mockReset();
  flush.mockReset();
  inspect.mockReset();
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
  [
    'the checkout is in the middle of a Git operation',
    () =>
      new WorkspaceExecutionError(
        'EXECUTION_GIT_OPERATION_IN_PROGRESS',
        'No agent was started: a merge in this checkout is not finished.',
        { kind: 'merge', startedBy: 'git' },
      ),
    'git-operation-in-progress',
  ],
])('refuses an admission that recorded nothing because %s', async (_case, failure, reason) => {
  const engine = engineIn(join(tmpdir(), 'checkout'));
  const error = failure();
  admit.mockRejectedValueOnce(error);
  await expect(
    createEngineSessionEffects(engine, { admissionWaitMs: 0 }).admit(identityIn(engine)),
  ).rejects.toMatchObject({
    code: 'TURN_CONFLICT',
    details: { reason },
    cause: error,
  });
});

it.each([
  ['the busy project', busy, true],
  [
    'a lock whose holder cannot be judged',
    () => new ProjectControlLockError('CONTROL_LOCK_RECOVERY_REQUIRED', 'Held.'),
    true,
  ],
  [
    'an unreadable lock',
    () => new ProjectControlLockError('CONTROL_LOCK_CORRUPT', 'No readable owner.'),
    false,
  ],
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
    .settle({ process: 'stopped', outcome: 'completed' }, new AbortController().signal)
    .catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
  expect(isProjectBusy(refused)).toBe(expected);
});

it('settles a Turn that a crash left before its claim whatever the checkout is in the middle of', async () => {
  const engine = engineIn(join(tmpdir(), 'checkout'));
  const identity = { ...identityIn(engine), nativeDispatched: false };
  const failure = new WorkspaceExecutionError('EXECUTION_CORRUPT', 'Stops here.');
  inspect.mockResolvedValueOnce(undefined);
  admit.mockRejectedValueOnce(failure);
  await expect(createEngineSessionEffects(engine).reconcile(identity)).rejects.toMatchObject({
    cause: failure,
  });
  expect(admit).toHaveBeenLastCalledWith(engine, expect.anything(), {}, { startsNoAgent: true });
});

it('goes on with the finalize of an attempt whose claim is settled, and answers with its receipt', async () => {
  const engine = engineIn(join(tmpdir(), 'checkout'));
  const identity = { ...identityIn(engine), nativeDispatched: true };
  const { invocationId } = identity;
  const intent = {
    operationId: invocationId,
    ownerId: identity.sessionId,
    binding: identity.binding,
    attempt: { attemptId: randomUUID() },
  };
  const receipt = { invocationId, process: 'stopped', outcome: 'completed' } as const;
  inspect.mockResolvedValue({
    phase: 'settled',
    intent,
    workspace: engine.workspace,
    settlement: { kind: 'native-result', receipt },
  } as unknown as Awaited<ReturnType<typeof inspectWorkspaceExecution>>);
  const settleAgentAttempt = vi.fn(() => Promise.resolve());
  const warn = vi.fn();
  const applySavedAnswers = vi.fn(() => Promise.resolve());
  const effects = createEngineSessionEffects(engine, {
    settleAgentAttempt,
    applySavedAnswers,
    log: { warn },
  });
  const { signal } = new AbortController();

  await expect(effects.reconcile(identity, signal)).resolves.toEqual({
    ...receipt,
    source: 'native-result',
  });
  expect(settleAgentAttempt).toHaveBeenCalledExactlyOnceWith(intent, receipt);
  // Then what the owner decided meanwhile is committed; a refusal of that never holds the Turn.
  expect(commitLeft).toHaveBeenCalledExactlyOnceWith(engine, 'workspace');
  // After it the answers the owner saved are applied: the attempt's own commit was the finalize's.
  expect(applySavedAnswers).toHaveBeenCalledExactlyOnceWith('workspace');
  expect(applySavedAnswers.mock.invocationCallOrder[0]).toBeGreaterThan(
    commitLeft.mock.invocationCallOrder[0]!,
  );

  // Still busy: asked again later. Anything else does not take the settlement back, but is logged.
  settleAgentAttempt.mockRejectedValueOnce(busy());
  const refused = await effects.reconcile(identity, signal).catch((error: unknown) => error);
  expect(isProjectBusy(refused)).toBe(true);
  expect(warn).not.toHaveBeenCalled();
  settleAgentAttempt.mockRejectedValueOnce(
    new WorkspaceExecutionError('EXECUTION_CORRUPT', 'The attempt cannot be read.'),
  );
  await expect(effects.reconcile(identity, signal)).resolves.toMatchObject(receipt);
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      code: 'EXECUTION_CORRUPT',
      sessionId: identity.sessionId,
      attemptId: intent.attempt.attemptId,
    }),
    'What follows the settlement of an agent Turn could not be run again.',
  );

  // A rejection without a value is a failure like any other.
  warn.mockClear();
  settleAgentAttempt.mockRejectedValueOnce(undefined);
  await expect(effects.reconcile(identity, signal)).resolves.toMatchObject(receipt);
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      err: expect.objectContaining({ code: 'SESSION_RECOVERY_REQUIRED' }) as unknown,
    }),
    'What follows the settlement of an agent Turn could not be run again.',
  );
});

it('finishes a settled Turn without an attempt again at its recovery', async () => {
  const engine = engineIn(join(tmpdir(), 'checkout'));
  const identity = { ...identityIn(engine), nativeDispatched: true };
  const { invocationId, sessionId, binding } = identity;
  const receipt = { invocationId, process: 'stopped', outcome: 'completed' } as const;
  inspect.mockResolvedValue({
    phase: 'settled',
    intent: { operationId: invocationId, ownerId: sessionId, binding },
    workspace: engine.workspace,
    settlement: { kind: 'native-result', receipt },
  } as unknown as Awaited<ReturnType<typeof inspectWorkspaceExecution>>);
  const turnSettled = vi.fn(() => Promise.resolve());
  const effects = createEngineSessionEffects(engine, { turnSettled });

  await expect(effects.reconcile(identity)).resolves.toMatchObject(receipt);
  expect(turnSettled).toHaveBeenCalledExactlyOnceWith({ sessionId, invocationId });

  turnSettled.mockRejectedValueOnce(busy());
  expect(isProjectBusy(await effects.reconcile(identity).catch((error: unknown) => error))).toBe(
    true,
  );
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

describe('a checkout another writer holds', () => {
  const held = (kind: string) =>
    Object.assign(new Error('Held.'), { code: 'RESOURCE_CONFLICT', holder: { kind } });

  it('has the waiting commits of SpecFlow made, and asks once more', async () => {
    const engine = engineIn(join(tmpdir(), 'checkout'));
    admit.mockRejectedValueOnce(held('document-change')).mockResolvedValueOnce({
      phase: 'admitted',
      workspace: { root: engine.workspace.root },
    } as Awaited<ReturnType<typeof admitWorkspaceExecution>>);

    await expect(
      createEngineSessionEffects(engine).admit(identityIn(engine)),
    ).resolves.toMatchObject({ workspace: engine.workspace.root });
    expect(flush).toHaveBeenCalledExactlyOnceWith(
      engine,
      { workspaceId: 'workspace', root: engine.workspace.root },
      expect.anything(),
    );
  });

  it('asks in the section of each claim whether what the Turn is for still holds', async () => {
    const engine = engineIn(join(tmpdir(), 'checkout'));
    const claims = (refusal?: Error) =>
      admit.mockImplementationOnce(async (_engine, _intent, _target, options) => {
        await options?.admissible?.();

        throw refusal ?? new Error('Claimed.');
      });
    const stillHolds = vi
      .fn<() => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('The decision changed.'));
    claims(held('document-change'));
    claims();

    await expect(
      createEngineSessionEffects(engine).admit(identityIn(engine), { admissible: stillHolds }),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT', message: 'The decision changed.' });
    expect(stillHolds).toHaveBeenCalledTimes(2);
  });

  it('is refused when the commits still hold it', async () => {
    const engine = engineIn(join(tmpdir(), 'checkout'));
    admit.mockRejectedValue(held('document-change'));

    await expect(
      createEngineSessionEffects(engine).admit(identityIn(engine)),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
    expect(admit).toHaveBeenCalledTimes(2);
  });

  it('is refused at once when an agent holds it', async () => {
    const engine = engineIn(join(tmpdir(), 'checkout'));
    admit.mockRejectedValue(held('agent-execution'));

    await expect(
      createEngineSessionEffects(engine).admit(identityIn(engine)),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
    expect(flush).not.toHaveBeenCalled();
    expect(admit).toHaveBeenCalledTimes(1);
  });
});

describe('a checkout with an answer the owner saved', () => {
  const saved = () => Object.assign(new Error('It is saved.'), { code: 'WORKFLOW_ANSWER_SAVED' });

  it('has it applied, and asks once more', async () => {
    const engine = engineIn(join(tmpdir(), 'checkout'));
    const applySavedAnswers = vi.fn(() => Promise.resolve());
    admit.mockRejectedValueOnce(saved()).mockResolvedValueOnce({
      phase: 'admitted',
      workspace: { root: engine.workspace.root },
    } as Awaited<ReturnType<typeof admitWorkspaceExecution>>);

    await expect(
      createEngineSessionEffects(engine, { applySavedAnswers }).admit(identityIn(engine)),
    ).resolves.toMatchObject({ workspace: engine.workspace.root });
    expect(applySavedAnswers).toHaveBeenCalledExactlyOnceWith('workspace');
  });

  it.each(['its time is over', 'it is stopped'])(
    'ends the Turn when %s, without waiting for the answers',
    async (ends) => {
      const engine = engineIn(join(tmpdir(), 'checkout'));
      const stop = new AbortController();
      const applySavedAnswers = vi.fn(() => {
        if (ends === 'it is stopped') {
          setTimeout(() => stop.abort(), 1);
        }

        return new Promise<void>(() => undefined);
      });
      admit.mockRejectedValue(saved());

      await expect(
        createEngineSessionEffects(engine, {
          applySavedAnswers,
          ...(ends === 'it is stopped' ? {} : { admissionWaitMs: 20 }),
        }).admit(identityIn(engine), { signal: stop.signal }),
      ).rejects.toMatchObject({ code: 'TURN_CONFLICT', details: { reason: 'saved-answer' } });
    },
  );

  it('starts no agent while it is still not applied', async () => {
    const engine = engineIn(join(tmpdir(), 'checkout'));
    const applySavedAnswers = vi.fn(() => Promise.resolve());
    admit.mockRejectedValue(saved());

    await expect(
      createEngineSessionEffects(engine, { applySavedAnswers }).admit(identityIn(engine)),
    ).rejects.toMatchObject({
      code: 'TURN_CONFLICT',
      message: 'It is saved.',
      details: { reason: 'saved-answer' },
    });
    expect(applySavedAnswers).toHaveBeenCalledTimes(1);
    expect(admit).toHaveBeenCalledTimes(2);
  });
});

it('names a workflow record that does not read, and leaves no claim to look for', async () => {
  const engine = engineIn(join(tmpdir(), 'checkout'));
  const corrupt = Object.assign(new Error('SpecFlow cannot read x.json.'), {
    code: 'WORKFLOW_STATE_CORRUPT',
  });
  admit.mockRejectedValue(corrupt);

  await expect(createEngineSessionEffects(engine).admit(identityIn(engine))).rejects.toMatchObject({
    code: 'TURN_CONFLICT',
    message: corrupt.message,
    details: { reason: 'workflow-record-unreadable' },
  });
  expect(admit).toHaveBeenCalledTimes(1);
});

describe('a control lock another operation holds', () => {
  it('is asked for again until it is free, with what the Turn is for checked in each section', async () => {
    const engine = engineIn(join(tmpdir(), 'checkout'));
    const stillHolds = vi.fn(() => Promise.resolve());
    admit.mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy());
    admit.mockImplementationOnce(async (_engine, _intent, _target, options) => {
      await options?.admissible?.();

      return { phase: 'admitted', workspace: { root: engine.workspace.root } } as Awaited<
        ReturnType<typeof admitWorkspaceExecution>
      >;
    });

    await expect(
      createEngineSessionEffects(engine).admit(identityIn(engine), { admissible: stillHolds }),
    ).resolves.toMatchObject({ workspace: engine.workspace.root });
    expect(admit).toHaveBeenCalledTimes(3);
    expect(stillHolds).toHaveBeenCalledTimes(1);
    expect(flush).not.toHaveBeenCalled();
  });

  it('refuses the Turn once the wait is over', async () => {
    const engine = engineIn(join(tmpdir(), 'checkout'));
    admit.mockRejectedValue(busy());

    await expect(
      createEngineSessionEffects(engine, { admissionWaitMs: 400 }).admit(identityIn(engine)),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT', details: { reason: 'project-busy' } });
    expect(admit.mock.calls.length).toBeGreaterThan(1);
  });

  it('is not asked for again after the Turn was stopped', async () => {
    const engine = engineIn(join(tmpdir(), 'checkout'));
    const stop = new AbortController();
    admit.mockImplementation(() => {
      setTimeout(() => stop.abort(), 10);

      return Promise.reject(busy());
    });

    await expect(
      createEngineSessionEffects(engine).admit(identityIn(engine), { signal: stop.signal }),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
    expect(admit).toHaveBeenCalledTimes(1);
  });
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
    createEngineSessionEffects(engine, { admissionWaitMs: 0 }),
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
