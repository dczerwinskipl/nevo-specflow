import { randomUUID } from 'node:crypto';

import { BranchUpdateError, type BranchUpdateOperationView } from '@nevo/specflow-engine';
import { describe, expect, it, vi } from 'vitest';

import { SessionError } from '../../sessions';

import {
  createBranchUpdateResolver,
  type BranchUpdateEnginePort,
  type BranchUpdateSessions,
} from './resolver';

const specId = randomUUID();
const operationId = randomUUID();
const operation = {
  operationId,
  specId,
  occupants: [specId],
  stage: 'conflicts',
  branch: 'feat/x',
  head: 'a'.repeat(40),
  integration: {
    branch: 'main',
    source: 'configured',
    remote: 'origin',
    commit: 'b'.repeat(40),
  },
  base: 'git',
  conflicts: [
    { path: 'src/a.ts', kind: 'content' },
    { path: 'logo.png', kind: 'binary' },
  ],
  resolvers: [],
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
} as BranchUpdateOperationView;

type Holder = Awaited<ReturnType<BranchUpdateEnginePort['turn']>>;

function port(overrides: Partial<BranchUpdateEnginePort> = {}) {
  const calls: string[] = [];
  const value: BranchUpdateEnginePort = {
    status: vi.fn(() => Promise.resolve({ kind: 'operation' as const, operation })),
    checkResolver: vi.fn(() => {
      calls.push('check');

      return Promise.resolve();
    }),
    recordResolver: vi.fn(() => {
      calls.push('record');

      return Promise.resolve(operation);
    }),
    turn: vi.fn(() => Promise.resolve(undefined)),
    briefContext: vi.fn(() =>
      Promise.resolve({
        specDirectory: 'specs/active/branch-update',
        incoming: [{ shortSha: 'abc1234', subject: 'Add the parser' }],
        incomingTotal: 3,
      }),
    ),
    abort: vi.fn(() => {
      calls.push('abort');

      return Promise.resolve({
        operation: { ...operation, stage: 'aborted' as const },
        headRestored: true,
        mergeStateCleared: true,
        untrackedLeft: [],
        modifiedLeft: [],
      });
    }),
    ...overrides,
  };

  return { port: value, calls };
}

function sessions(calls: string[], overrides: Partial<BranchUpdateSessions> = {}) {
  const known = new Map<string, string>();
  const value = {
    provider: vi.fn(() => undefined),
    validate: vi.fn(() => Promise.resolve(undefined)),
    assertStartable: vi.fn(() => Promise.resolve(undefined)),
    hasTurn: vi.fn(() => Promise.resolve(false)),
    create: vi.fn((_actor: string, _input: unknown, association: unknown, options: unknown) => {
      const { sessionId } = options as { sessionId: string };
      known.set(sessionId, (association as { specId: string }).specId);
      calls.push('create');

      return Promise.resolve({ sessionId });
    }),
    start: vi.fn((_actor: string, _sessionId: string, _input: unknown, options: unknown) => {
      calls.push('start');

      return Promise.resolve({ turnId: (options as { ids: { turnId: string } }).ids.turnId });
    }),
    cancel: vi.fn((_actor: string, _sessionId: string, turnId: string) => {
      calls.push('cancel');

      return Promise.resolve({ turnId });
    }),
    snapshot: vi.fn(() => Promise.resolve({ session: { providerId: 'codex' } })),
    hasSession: vi.fn((sessionId: string) => Promise.resolve(known.has(sessionId))),
    homeSpecOf: vi.fn((sessionId: string) => Promise.resolve(known.get(sessionId))),
    turnEnded: vi.fn(() => undefined),
    ...overrides,
  };

  return { value: value as unknown as BranchUpdateSessions, known };
}

describe('Resolve with agent', () => {
  it('refuses a provider its own limit stops before anything is written, and answers a repeated request', async () => {
    const engine = port();
    const s = sessions(engine.calls, {
      assertStartable: () =>
        Promise.reject(new SessionError('PROVIDER_UNAVAILABLE', 'This agent is unavailable now.')),
    });
    const resolver = createBranchUpdateResolver({ port: engine.port, sessions: () => s.value });
    const asked = { specId, operationId, principal: 'owner', requestId: randomUUID() };
    s.known.set('reused', specId);

    for (const session of [
      { kind: 'fresh' as const },
      { kind: 'reuse' as const, sessionId: 'reused' },
    ]) {
      await expect(
        resolver.resolveWithAgent({ ...asked, session, provider: 'codex' }),
      ).rejects.toMatchObject({
        code: 'BRANCH_UPDATE_UNAVAILABLE',
        message:
          'The agent cannot run: This agent is unavailable now. Choose another provider or model.',
      });
    }

    expect(engine.calls).toEqual([]);

    vi.mocked(s.value.hasTurn).mockResolvedValue(true);
    await expect(
      resolver.resolveWithAgent({ ...asked, session: { kind: 'fresh' }, provider: 'codex' }),
    ).resolves.toMatchObject({ session: 'fresh' });
  });

  it('creates a Session of the Specification, records it as resolver, then starts the bound Turn', async () => {
    const engine = port();
    const s = sessions(engine.calls);
    const resolver = createBranchUpdateResolver({ port: engine.port, sessions: () => s.value });
    const result = await resolver.resolveWithAgent({
      specId,
      operationId,
      principal: 'owner',
      requestId: randomUUID(),
      session: { kind: 'fresh' },
      provider: 'codex',
      model: 'model-a',
    });

    expect(engine.calls).toEqual(['check', 'create', 'record', 'start']);
    expect(result.session).toBe('fresh');
    expect(vi.mocked(s.value.create).mock.calls[0]![1]).toMatchObject({
      providerId: 'codex',
      modelId: 'model-a',
      mode: 'workspace-write',
      title: 'Resolve conflicts: origin/main into feat/x',
    });
    expect(vi.mocked(s.value.create).mock.calls[0]![2]).toEqual({
      specId,
      taskIds: [],
      origin: 'user',
    });
    const [, sessionId, input, options] = vi.mocked(s.value.start).mock.calls[0]!;
    expect(sessionId).toBe(result.sessionId);
    expect(options).toMatchObject({
      branchUpdate: { operationId },
      ids: { turnId: result.turnId },
    });
    const { message } = input as { message: string };
    expect(message).toContain('SpecFlow is merging `origin/main` at');
    expect(message).toContain('`src/a.ts` (content)');
    expect(message).toContain('`logo.png` (binary)');
    expect(message).toMatch(/git commit/u);
    expect(message).toMatch(/no `git add` \(of any path\), `git rm`, `git restore --staged`/u);
    expect(message).toContain('`specs/active/branch-update/`');
    expect(message).toContain('abc1234 Add the parser');
    expect(message).toContain('and 2 more');
    expect(message).toContain("Base: Git's merge base of H and T.");
    expect(message).toMatch(/owner reviews your result and concludes it/u);
  });

  it('refuses before any change a new Session without a provider, or a Session of another Specification', async () => {
    const engine = port();
    const s = sessions(engine.calls);
    const resolver = createBranchUpdateResolver({ port: engine.port, sessions: () => s.value });
    const base = { specId, operationId, principal: 'owner', requestId: randomUUID() };
    await expect(
      resolver.resolveWithAgent({ ...base, session: { kind: 'fresh' } }),
    ).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_INVALID',
      details: { reason: 'provider-required' },
    });
    s.known.set('other', randomUUID());
    await expect(
      resolver.resolveWithAgent({ ...base, session: { kind: 'reuse', sessionId: 'other' } }),
    ).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_INVALID',
      details: { reason: 'session-not-of-specification' },
    });
    expect(engine.calls).toEqual([]);
  });

  it('creates no Session when the update refuses the resolver', async () => {
    const engine = port({
      checkResolver: vi.fn(() =>
        Promise.reject(
          new BranchUpdateError('BRANCH_UPDATE_BUSY', 'An agent is still working.', {
            reason: 'turn-running',
          }),
        ),
      ),
    });
    const s = sessions(engine.calls);
    const resolver = createBranchUpdateResolver({ port: engine.port, sessions: () => s.value });
    await expect(
      resolver.resolveWithAgent({
        specId,
        operationId,
        principal: 'owner',
        requestId: randomUUID(),
        session: { kind: 'fresh' },
        provider: 'codex',
      }),
    ).rejects.toMatchObject({ code: 'BRANCH_UPDATE_BUSY', details: { reason: 'turn-running' } });
    expect(s.value.create).not.toHaveBeenCalled();
    expect(engine.calls).toEqual([]);
  });

  it('refuses while the update does not wait for its conflicts', async () => {
    const engine = port({
      status: vi.fn(() =>
        Promise.resolve({
          kind: 'operation' as const,
          operation: { ...operation, stage: 'recovery-required' as const },
        }),
      ),
    });
    const s = sessions(engine.calls);
    const resolver = createBranchUpdateResolver({ port: engine.port, sessions: () => s.value });
    await expect(
      resolver.resolveWithAgent({
        specId,
        operationId,
        principal: 'owner',
        requestId: randomUUID(),
        session: { kind: 'fresh' },
        provider: 'codex',
      }),
    ).rejects.toMatchObject({ code: 'BRANCH_UPDATE_STATE_INVALID' });
  });
});

describe('Stop agent & abort', () => {
  const holder = (phase: 'dispatched' | 'unknown' = 'dispatched'): Holder => ({
    kind: 'external',
    operationId: randomUUID(),
    ownerId: 'resolver-session',
    phase,
  });

  it('stops the Turn, waits for its claim to be released, then aborts', async () => {
    let held: Holder = holder();
    const engine = port({ turn: vi.fn(() => Promise.resolve(held)) });
    const s = sessions(engine.calls, {
      snapshot: vi.fn(() =>
        Promise.resolve({
          session: { providerId: 'codex' },
          activeTurn: { turnId: 'turn-1', state: 'active' },
        }),
      ) as unknown as BranchUpdateSessions['snapshot'],
    });
    let slept = 0;
    const resolver = createBranchUpdateResolver({
      port: engine.port,
      sessions: () => s.value,
      sleep: () => {
        slept += 1;
        // While it stops, every change of the update is refused.
        expect(() => resolver.assertNotStopping(operationId)).toThrow(/being stopped/u);
        if (slept === 2) {
          held = undefined;
        }

        return Promise.resolve();
      },
      now: () => 0,
    });
    const report = await resolver.stopAndAbort({
      specId,
      operationId,
      principal: 'owner',
      requestId: randomUUID(),
      confirmDestructive: true,
    });

    expect(engine.calls).toEqual(['cancel', 'abort']);
    const { abort } = engine.port;
    expect(abort).toHaveBeenCalledWith({ specId, operationId, confirmDestructive: true });
    expect(report.operation.stage).toBe('aborted');
    expect(() => resolver.assertNotStopping(operationId)).not.toThrow();
  });

  it('leaves the update open when the Turn does not confirm that it stopped', async () => {
    const engine = port({ turn: vi.fn(() => Promise.resolve(holder())) });
    const s = sessions(engine.calls);
    let clock = 0;
    const resolver = createBranchUpdateResolver({
      port: engine.port,
      sessions: () => s.value,
      sleep: (ms) => {
        clock += ms;

        return Promise.resolve();
      },
      now: () => clock,
      stopWaitMs: 1000,
    });
    await expect(
      resolver.stopAndAbort({ specId, operationId, principal: 'owner', requestId: randomUUID() }),
    ).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_ABORT_BLOCKED',
      details: { reason: 'turn-not-stopped' },
    });
    expect(engine.calls).not.toContain('abort');
  });

  it('refuses a second request at once, before either one awaits', async () => {
    const engine = port();
    const s = sessions(engine.calls);
    const resolver = createBranchUpdateResolver({ port: engine.port, sessions: () => s.value });
    const request = { specId, operationId, principal: 'owner', requestId: randomUUID() };
    const first = resolver.stopAndAbort(request);
    await expect(resolver.stopAndAbort(request)).rejects.toMatchObject({
      code: 'BRANCH_UPDATE_BUSY',
      details: { reason: 'stopping' },
    });
    await first;
    expect(engine.calls).toEqual(['abort']);
  });

  it("stops nothing when the caller may not manage the holder's Session", async () => {
    const engine = port({ turn: vi.fn(() => Promise.resolve(holder())) });
    const s = sessions(engine.calls);
    const resolver = createBranchUpdateResolver({ port: engine.port, sessions: () => s.value });
    const authorizeHolder = vi.fn(() => Promise.reject(new Error('forbidden')));
    await expect(
      resolver.stopAndAbort({
        specId,
        operationId,
        principal: 'owner',
        requestId: randomUUID(),
        authorizeHolder,
      }),
    ).rejects.toThrow('forbidden');
    expect(authorizeHolder).toHaveBeenCalledWith('resolver-session');
    expect(engine.calls).toEqual([]);
    expect(() => resolver.assertNotStopping(operationId)).not.toThrow();
  });

  it('refuses at once a Turn whose outcome is unknown', async () => {
    const engine = port({ turn: vi.fn(() => Promise.resolve(holder('unknown'))) });
    const s = sessions(engine.calls);
    const resolver = createBranchUpdateResolver({ port: engine.port, sessions: () => s.value });
    await expect(
      resolver.stopAndAbort({ specId, operationId, principal: 'owner', requestId: randomUUID() }),
    ).rejects.toMatchObject({ details: { reason: 'turn-outcome-unknown' } });
    expect(engine.calls).toEqual([]);
  });
});
