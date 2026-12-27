import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createSessionCoordinator, type SessionCoordinator } from './coordinator';
import { openSessionStore, type SessionStore } from '../persistence/store';
import type { SessionEffects, SessionEffectIdentity } from './effects';
import type { SessionDriver, Invocation, EmitFact } from '../providers/driver';
import { createMockDriver } from '../providers/mock';
import { SessionError } from '../errors';
import type { EventPublisher } from '../../../events';
import type { SessionEvents } from '../events';
import type { SessionLog } from './log';
import type { TurnOutcome } from '@nevo/specflow-contracts/sessions';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { captureProcessIdentity } from '../providers/process/native-stop';
import type { NativeProcessIdentity } from '../providers/process/process-identity';

const lostStop = { by: 'provider' as const, detail: 'The process ended.', lastMethod: 'item/x' };
let root = '',
  runtime: SessionCoordinator | undefined;
afterEach(async () => {
  await runtime?.close();
  runtime = undefined;
  if (root) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
});
/**
 * `lostProcess`: the driver records this native process and dispatches, then loses the agent (as a
 * Runtime crash does), leaving the Turn and its claim unknown. `failedAdmissions`: that many claim
 * admissions fail as an Engine error that is no refusal, with no claim. `recovery.gate`: the
 * Engine's reconcile waits for it (`entered` resolves once one waits); `recovery.fails`: it fails.
 */
async function fixture(
  failTerminal = false,
  lostProcess?: NativeProcessIdentity,
  failedAdmissions = 0,
  recovery: {
    /** Holds the admission of the claim. */
    admission?: Promise<void>;
    gate?: Promise<void>;
    fails?: boolean;
    log?: SessionLog;
    /** The Engine's answers to the next settlements: the native result, then each recovery. */
    refusals?: Error[];
    events?: EventPublisher<SessionEvents>;
  } = {},
) {
  const entered = Promise.withResolvers<void>();
  let reconciles = 0;
  let settlements = 0;
  root = await mkdtemp(join(tmpdir(), 'managed-effects-'));
  let phase = 'admitted',
    receipt: TurnOutcome = 'completed',
    owner: SessionEffectIdentity | undefined;
  let scope = 'account-a';
  const result = { kind: 'outcome' as const, outcome: 'completed' as const };
  const effects: SessionEffects = {
    async admit(identity) {
      await recovery.admission;
      if (failedAdmissions > 0) {
        failedAdmissions--;

        return Promise.reject(
          new SessionError(
            'SESSION_RECOVERY_REQUIRED',
            'Engine execution evidence could not be confirmed.',
          ),
        );
      }

      owner = identity;
      phase = 'admitted';

      return Promise.resolve({
        workspace: identity.workspace,
        dispatch: () => {
          phase = 'dispatched';

          return Promise.resolve();
        },
        abandon: () => {
          phase = 'settled';

          return Promise.resolve();
        },
        unknown: () => {
          if (phase !== 'settled') {
            phase = 'unknown';
          }

          return Promise.resolve();
        },
        settle: () => {
          const refusal = recovery.refusals?.shift();
          if (refusal) {
            return Promise.reject(refusal);
          }

          phase = 'settled';

          return Promise.resolve();
        },
      });
    },
    async reconcile(identity) {
      reconciles++;
      entered.resolve();
      await recovery.gate;
      if (recovery.fails) {
        throw new SessionError(
          'SESSION_RECOVERY_REQUIRED',
          'Engine execution evidence could not be confirmed.',
        );
      }

      // As the Engine does: a claim that was never admitted (or only admitted) and no native
      // dispatch is admitted under the lock and retired as not dispatched.
      if (!identity.nativeDispatched && (owner === undefined || phase === 'admitted')) {
        owner = identity;
        phase = 'not-dispatched';
      }

      if (phase === 'not-dispatched' && owner?.binding === identity.binding) {
        return identity.nativeDispatched
          ? undefined
          : { process: 'stopped', outcome: 'interrupted', source: 'not-dispatched' };
      }

      return phase === 'settled' && owner?.binding === identity.binding
        ? { process: 'stopped', outcome: receipt, source: 'native-result' }
        : undefined;
    },
    settleStopped(identity) {
      // The claim lifecycle: only an unsettled, dispatched claim of the same binding settles.
      if (owner?.binding !== identity.binding || !['dispatched', 'unknown'].includes(phase)) {
        return Promise.reject(new SessionError('SESSION_RECOVERY_REQUIRED', 'Refused.'));
      }

      const refusal = recovery.refusals?.shift();
      if (refusal) {
        return Promise.reject(refusal);
      }

      settlements++;
      phase = 'settled';
      receipt = 'interrupted';

      return Promise.resolve();
    },
  };
  const start = vi.fn((invocation: Invocation, emit: EmitFact) => {
    if (lostProcess) {
      const done = (async () => {
        await invocation.recordProcess!(lostProcess);
        await invocation.beforeDispatch!();
        await emit({ kind: 'lost', message: 'The Runtime lost the agent.', stop: lostStop });
      })();

      return {
        done,
        settlement: done.then(() => ({
          process: 'unknown' as const,
          source: 'unverified' as const,
          stop: lostStop,
        })),
        respond: () => Promise.resolve({ deliveredKeys: [] }),
      };
    }

    const done = (async () => {
      expect(invocation.executionContext.kind).toBe('workspace-write');
      await invocation.recordProcess!(
        recovery.refusals ? await endedProcess() : { platform: 'posix', groupId: 4242 },
      );
      await invocation.beforeDispatch!();
      await emit({
        kind: 'correlation',
        providerSessionId: invocation.providerContext!.nativeSessionId,
      });
      await emit(result);
    })();

    return {
      done,
      settlement: done.then(() => ({
        process: 'stopped' as const,
        source: 'native-result' as const,
        result,
      })),
      respond: () => Promise.resolve({ deliveredKeys: [] }),
    };
  });
  const driver: SessionDriver = {
    ...createMockDriver(),
    supportsManagedWrites: true,
    describe: () => ({
      ...createMockDriver().describe(),
      providerId: 'controlled',
      modes: ['read-only', 'workspace-write'],
    }),
    validate: () => undefined,
    contextScope: () => scope,
    start,
  };
  const context = {
    kind: 'read-only' as const,
    workspace: root,
    temporaryRoot: root,
    workspaceIdentity: '1'.repeat(64),
  };
  let store = await openSessionStore({ directory: root, projectId: 'project' });
  const wrapped: SessionStore = {
    ...store,
    call(command) {
      if (failTerminal && command.op === 'reconcile-effect') {
        return Promise.reject(
          new SessionError('SESSION_STORE_UNAVAILABLE', 'Injected terminal persistence failure.'),
        );
      }

      return store.call(command);
    },
  };
  runtime = createSessionCoordinator(
    wrapped,
    driver,
    'project',
    true,
    context,
    effects,
    undefined,
    undefined,
    undefined,
    recovery.log,
    recovery.events,
  );
  const { sessionId } = await runtime.create('actor', {
    requestId: randomUUID(),
    providerId: 'controlled',
    mode: 'workspace-write',
    providerModeId: 'acceptEdits',
  });

  return {
    sessionId,
    start,
    entered: entered.promise,
    reconciles: () => reconciles,
    settlements: () => settlements,
    phase: () => phase,
    scope: (value: string) => {
      scope = value;
    },
    async reopen(identity = context.workspaceIdentity) {
      await runtime!.close();
      store = await openSessionStore({ directory: root, projectId: 'project' });
      runtime = createSessionCoordinator(
        store,
        driver,
        'project',
        true,
        { ...context, workspaceIdentity: identity },
        effects,
      );
    },
  };
}

it('commits a writable outcome only after effect settlement and never reruns an admitted request', async () => {
  const f = await fixture();
  const input = { requestId: randomUUID(), message: 'Write once' };
  const admitted = await runtime!.start('actor', f.sessionId, input);
  await runtime!.turnEnded(admitted.turnId);
  expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn).toBeUndefined();
  expect(f.phase()).toBe('settled');
  expect(f.start).toHaveBeenCalledTimes(1);
  expect(await runtime!.start('actor', f.sessionId, input)).toEqual(admitted);
  expect(f.start).toHaveBeenCalledTimes(1);
});
it.each(['same-binding', 'changed-account', 'changed-workspace'])(
  'recovers an Engine-proven outcome after restart without redispatch: %s',
  async (change) => {
    const f = await fixture(true);
    const input = { requestId: randomUUID(), message: 'Do not resend' };
    const admitted = await runtime!.start('actor', f.sessionId, input);
    // The Turn's end, its settlement included, not a wall-clock window: on a slow runner the chain
    // of durable writes before it can take longer than any fixed poll allows.
    await runtime!.turnEnded(admitted.turnId);
    expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn?.state).toBe('unknown');
    expect(f.phase()).toBe('settled');
    await f.reopen(change === 'changed-workspace' ? '2'.repeat(64) : undefined);
    if (change === 'changed-account') {
      f.scope('account-b');
    }

    await runtime!.recoverEffects();
    const snapshot = await runtime!.snapshot(f.sessionId, 'actor');
    expect(snapshot.activeTurn).toBeUndefined();
    expect(snapshot.entries.at(-1)?.text.text).toBe('completed');
    expect(
      snapshot.entries.some(
        (entry) => entry.kind === 'commentary' && entry.text.text.includes('recovered'),
      ),
    ).toBe(true);
    expect(f.start).toHaveBeenCalledTimes(1);
    expect(await runtime!.start('actor', f.sessionId, input)).toEqual(admitted);
    if (change !== 'same-binding') {
      await expect(
        runtime!.start('actor', f.sessionId, { requestId: randomUUID(), message: 'New intent' }),
      ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
    }

    expect(f.start).toHaveBeenCalledTimes(1);
  },
  // Includes two cold SQLite Workers, shutdown and restart. Windows CI can
  // exceed Vitest's five-second unit-test budget without a lifecycle failure.
  20000,
);

// Dogfood 5b N1: an Engine error at claim admission (three agents started at once) left the Turn
// "outcome unknown" for three hours, though no provider process was ever started, until the owner
// pressed Check outcome. The same positive evidence settles it as soon as the Turn detaches.
it('settles a Turn whose claim admission failed as not started, without a click or a restart', async () => {
  const f = await fixture(false, undefined, 1);
  const { turnId } = await runtime!.start('actor', f.sessionId, {
    requestId: randomUUID(),
    message: 'Write',
  });
  await runtime!.turnEnded(turnId);
  const snapshot = await runtime!.snapshot(f.sessionId, 'actor');
  expect(snapshot.entries.at(-1)).toMatchObject({ kind: 'outcome', text: { text: 'interrupted' } });
  expect(
    snapshot.entries.some(
      (entry) => entry.kind === 'commentary' && entry.text.text.includes('never reached provider'),
    ),
  ).toBe(true);
  expect(f.phase()).toBe('not-dispatched');
  expect(f.start).not.toHaveBeenCalled();
}, 20000);

it('keeps the Turn unknown and reports why when the settlement at its end fails', async () => {
  const warn = vi.fn();
  const f = await fixture(false, undefined, 1, { fails: true, log: { warn } });
  const { turnId } = await runtime!.start('actor', f.sessionId, {
    requestId: randomUUID(),
    message: 'Write',
  });
  await runtime!.turnEnded(turnId);
  expect(warn).toHaveBeenCalledWith(
    expect.objectContaining({ sessionId: f.sessionId }),
    'A Turn with an unknown outcome could not be settled when it ended.',
  );
  expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn?.state).toBe('unknown');
  // The failure that ended it unknown was reported too, with what the Engine said.
  expect(warn).toHaveBeenCalledWith(
    expect.objectContaining({ err: expect.any(SessionError) as unknown, driverInvoked: false }),
    expect.stringContaining('An agent Turn ended with an unknown outcome') as string,
  );
  expect(f.start).not.toHaveBeenCalled();
}, 20000);

it('settles once when Check outcome races the settlement at the end of the Turn', async () => {
  const warn = vi.fn();
  const gate = Promise.withResolvers<void>();
  const emit = vi.fn();
  const f = await fixture(false, undefined, 1, {
    gate: gate.promise,
    log: { warn },
    events: { emit },
  });
  await runtime!.start('actor', f.sessionId, { requestId: randomUUID(), message: 'Write' });
  // The settlement at the Turn's end waits in the Engine; the owner presses Check outcome now.
  await f.entered;
  const turnId = (await runtime!.snapshot(f.sessionId, 'actor')).activeTurn!.turnId;
  const checked = runtime!.reconcile('actor', f.sessionId, turnId, randomUUID());
  // Both ask the Engine before either settles the Turn.
  await vi.waitFor(() => expect(f.reconciles()).toBe(2));
  gate.resolve();
  await expect(checked).resolves.toMatchObject({ outcome: 'interrupted' });
  await runtime!.turnEnded(turnId);
  expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn).toBeUndefined();
  const snapshot = await runtime!.snapshot(f.sessionId, 'actor');
  expect(snapshot.entries.filter((entry) => entry.kind === 'outcome')).toHaveLength(1);
  expect(emit.mock.calls).toEqual([
    ['session.turn-started', { sessionId: f.sessionId, turnId }],
    ['session.turn-ended', { sessionId: f.sessionId, turnId, outcome: 'interrupted' }],
  ]);
  expect(warn).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.stringContaining('could not be settled') as string,
  );
}, 20000);

it.each([0, 1])(
  'says that a Turn holds its checkout only after its claim was decided (refused: %i)',
  async (refused) => {
    const admission = Promise.withResolvers<void>();
    const f = await fixture(false, undefined, refused, { admission: admission.promise });
    const { turnId } = await runtime!.start('actor', f.sessionId, {
      requestId: randomUUID(),
      message: 'Write',
    });
    const admitted = vi.fn();
    const waiting = runtime!.turnAdmitted(turnId).then(admitted);
    await runtime!.snapshot(f.sessionId, 'actor');
    expect(admitted).not.toHaveBeenCalled();
    admission.resolve();
    await waiting;
    await runtime!.turnEnded(turnId);
    await runtime!.turnAdmitted(turnId);
  },
  20000,
);

it('says once that a Turn ended when the same Check outcome is sent twice at once', async () => {
  const emit = vi.fn();
  const gate = Promise.withResolvers<void>();
  const recovery: Parameters<typeof fixture>[3] = { fails: true, events: { emit } };
  const f = await fixture(false, undefined, 1, recovery);
  const { turnId } = await runtime!.start('actor', f.sessionId, {
    requestId: randomUUID(),
    message: 'Write',
  });
  await runtime!.turnEnded(turnId);
  emit.mockClear();
  Object.assign(recovery, { fails: false, gate: gate.promise });
  const asked = f.reconciles();
  const requestId = randomUUID();
  const both = [1, 2].map(() => runtime!.reconcile('actor', f.sessionId, turnId, requestId));
  // Neither found the other's answer when it began.
  await vi.waitFor(() => expect(f.reconciles()).toBe(asked + 2));
  gate.resolve();
  const answer = { turnId, outcome: 'interrupted', reconciled: true };
  expect(await Promise.all(both)).toEqual([answer, answer]);
  // A second event would first read the Specification of the Session: the store answers in order.
  await runtime!.snapshot(f.sessionId, 'actor');
  expect(emit.mock.calls).toEqual([
    ['session.turn-ended', { sessionId: f.sessionId, turnId, outcome: 'interrupted' }],
  ]);
}, 20000);

it('closes promptly while a settlement at the end of a Turn still waits, and says nothing of it', async () => {
  const warn = vi.fn();
  const gate = Promise.withResolvers<void>();
  const f = await fixture(false, undefined, 1, { gate: gate.promise, log: { warn } });
  await runtime!.start('actor', f.sessionId, { requestId: randomUUID(), message: 'Write' });
  await f.entered;
  const closing = Date.now();
  await runtime!.close();
  expect(Date.now() - closing).toBeLessThan(4000);
  runtime = undefined;
  gate.resolve();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(warn).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.stringContaining('could not be settled') as string,
  );
}, 20000);

/** The Engine's answer while another operation holds the project control lock (`guarded`). */
const busy = () => engineError('CONTROL_LOCK_BUSY');
/** Its answer while the holder of that lock can be proven neither running nor gone. */
const unjudgedCode = 'CONTROL_LOCK_RECOVERY_REQUIRED';
const unjudged = () => engineError(unjudgedCode);
const engineError = (code: string) =>
  new SessionError(
    'SESSION_RECOVERY_REQUIRED',
    'Engine execution evidence could not be confirmed.',
    undefined,
    { cause: Object.assign(new Error(code), { code }) },
  );

describe('a settlement the busy project refused', () => {
  const write = (sessionId: string) =>
    runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Write' });
  const outcomes = async (sessionId: string) =>
    (await runtime!.snapshot(sessionId, 'actor')).entries.filter(
      (entry) => entry.kind === 'outcome',
    );
  const paused = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('is made by itself once the project is free, and then reported as a change', async () => {
    const emit = vi.fn();
    const ends = () =>
      (emit.mock.calls as [string, object][]).filter(([type]) => type === 'session.turn-ended');
    // The native result, the try at the end of the Turn and the first one after it.
    const refusals = [busy(), busy(), busy()];
    const f = await fixture(false, undefined, 0, { refusals, events: { emit } });
    const { turnId } = await write(f.sessionId);
    await runtime!.turnEnded(turnId);
    // Unknown and holding the checkout meanwhile; what reads the Turn is told so at once.
    expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn?.state).toBe('unknown');
    expect(f.phase()).toBe('unknown');
    expect(ends()).toEqual([
      ['session.turn-ended', { sessionId: f.sessionId, turnId, outcome: 'unknown' }],
    ]);
    emit.mockClear();

    await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(1), { timeout: 10_000 });
    expect(ends()).toEqual([
      ['session.turn-ended', { sessionId: f.sessionId, turnId, outcome: 'interrupted' }],
    ]);
    expect(refusals).toHaveLength(0);
    expect(f.phase()).toBe('settled');
    expect(f.settlements()).toBe(1);
    expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn).toBeUndefined();
    expect(await outcomes(f.sessionId)).toHaveLength(1);
    expect(f.start).toHaveBeenCalledTimes(1);
  }, 20000);

  it.each([
    ['from the start', [unjudged(), unjudged(), unjudged(), unjudged()]],
    ['during the wait', [busy(), busy(), unjudged(), unjudged()]],
  ])(
    'is made by itself, and logged once, when the holder of the lock cannot be judged %s',
    async (_when, refusals) => {
      const warn = vi.fn();
      const f = await fixture(false, undefined, 0, { refusals, log: { warn } });
      const { turnId } = await write(f.sessionId);
      await runtime!.turnEnded(turnId);
      await vi.waitFor(
        async () =>
          expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn).toBeUndefined(),
        { timeout: 10_000 },
      );
      expect(refusals).toHaveLength(0);
      expect(f.settlements()).toBe(1);
      const retrying = (warn.mock.calls as [{ retrying?: boolean; cause?: { code: string } }][])
        .map(([details]) => details)
        .filter((details) => details.retrying && details.cause?.code === unjudgedCode);
      expect(retrying).toHaveLength(1);
    },
    20000,
  );

  it('is not asked for again after any other error', async () => {
    const f = await fixture(false, undefined, 0, {
      refusals: [busy(), engineError('CONTROL_LOCK_CORRUPT')],
    });
    const { turnId } = await write(f.sessionId);
    await runtime!.turnEnded(turnId);
    const asked = f.reconciles();
    await paused(1200);
    expect(f.reconciles()).toBe(asked);
    expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn?.state).toBe('unknown');
  }, 20000);

  it('stops being waited for when the Runtime closes', async () => {
    const warn = vi.fn();
    const f = await fixture(false, undefined, 0, { refusals: [busy(), busy()], log: { warn } });
    const { turnId } = await write(f.sessionId);
    await runtime!.turnEnded(turnId);
    const asked = f.reconciles();
    warn.mockClear();
    const closing = Date.now();
    await runtime!.close();
    expect(Date.now() - closing).toBeLessThan(4000);
    runtime = undefined;
    await paused(1200);
    expect(f.reconciles()).toBe(asked);
    expect(f.phase()).toBe('unknown');
    expect(warn).not.toHaveBeenCalled();
  }, 20000);

  it('is made once when Check outcome settles the Turn during the wait', async () => {
    const warn = vi.fn();
    const emit = vi.fn();
    const f = await fixture(false, undefined, 0, {
      refusals: [busy(), busy()],
      log: { warn },
      events: { emit },
    });
    const { turnId } = await write(f.sessionId);
    await runtime!.turnEnded(turnId);
    warn.mockClear();
    emit.mockClear();
    await expect(
      runtime!.reconcile('actor', f.sessionId, turnId, randomUUID()),
    ).resolves.toMatchObject({ outcome: 'interrupted' });
    const asked = f.reconciles();
    await paused(1200);
    expect(f.reconciles()).toBe(asked);
    expect(f.settlements()).toBe(1);
    expect(await outcomes(f.sessionId)).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
    // Whoever settles it says so, and nobody else.
    expect(emit.mock.calls).toEqual([
      ['session.turn-ended', { sessionId: f.sessionId, turnId, outcome: 'interrupted' }],
    ]);
  }, 20000);

  it('is waited for at startup too', async () => {
    const refusals = [busy(), engineError('OTHER')];
    const f = await fixture(false, undefined, 0, { refusals });
    const { turnId } = await write(f.sessionId);
    await runtime!.turnEnded(turnId);
    await f.reopen();
    refusals.push(busy());
    await runtime!.recoverEffects();
    expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn?.state).toBe('unknown');
    await vi.waitFor(
      async () =>
        expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn).toBeUndefined(),
      { timeout: 10_000 },
    );
    expect(f.settlements()).toBe(1);
  }, 20000);
});

/** The identity of a process that has ended, as an agent's is once its Turn ended. */
async function endedProcess() {
  const agent = await agentProcess();
  await agent.stop();

  return agent.identity;
}

/** A real process standing in for the agent, with the identity a launch records for it. */
async function agentProcess() {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    detached: process.platform !== 'win32',
    stdio: 'ignore',
  });
  await once(child, 'spawn');
  const identity = captureProcessIdentity(
    child.pid!,
    process.platform === 'win32' ? 'Local\\NevoSession-' + randomUUID() : undefined,
  )!;

  return {
    identity,
    async stop() {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGKILL');
        await exited;
      }
    },
  };
}

it('settles a lost Turn and its claim as interrupted on native-stop evidence, never while the process runs', async () => {
  const agent = await agentProcess();
  try {
    const f = await fixture(false, agent.identity);
    const started = await runtime!.start('actor', f.sessionId, {
      requestId: randomUUID(),
      message: 'Write',
    });
    await runtime!.turnEnded(started.turnId);
    expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn?.state).toBe('unknown');
    expect(f.phase()).toBe('unknown');

    // Startup recovery: the recorded process still runs, so the Turn and the claim stay held.
    await f.reopen();
    await runtime!.recoverEffects();
    const turnId = (await runtime!.snapshot(f.sessionId, 'actor')).activeTurn!.turnId;
    expect((await runtime!.snapshot(f.sessionId, 'actor')).activeTurn?.state).toBe('unknown');
    expect(f.phase()).toBe('unknown');
    await expect(
      runtime!.reconcile('actor', f.sessionId, turnId, randomUUID()),
    ).rejects.toMatchObject({
      code: 'SESSION_RECOVERY_REQUIRED',
      // Linux and Windows compare the start time and see the process alive; elsewhere (macOS) a
      // live group without a start time cannot be told apart from a reused id: fail closed either way.
      message: expect.stringContaining(
        process.platform === 'linux' || process.platform === 'win32'
          ? 'still running'
          : 'cannot be established',
      ) as string,
    });
    expect(f.phase()).toBe('unknown');

    // Check outcome once it stopped: the claim settles first, then the Turn.
    await agent.stop();
    await expect(
      runtime!.reconcile('actor', f.sessionId, turnId, randomUUID()),
    ).resolves.toMatchObject({ outcome: 'interrupted', reconciled: true });
    const snapshot = await runtime!.snapshot(f.sessionId, 'actor');
    expect(snapshot.activeTurn).toBeUndefined();
    expect(snapshot.entries.at(-1)).toMatchObject({
      kind: 'outcome',
      text: { text: 'interrupted' },
      // What the driver recorded when it lost the agent survives restart and recovery.
      error: { code: 'PROCESS_STOPPED', stop: lostStop },
    });
    expect(f.phase()).toBe('settled');
    expect(f.start).toHaveBeenCalledTimes(1);
  } finally {
    await agent.stop();
  }
}, 20000);

type CheckoutLock = NonNullable<
  Awaited<ReturnType<NonNullable<SessionEffects['checkoutWriteLock']>>>
>;
const ANOTHER_AGENT: CheckoutLock = {};
const MERGE: CheckoutLock = { gitOperation: { kind: 'merge', startedBy: 'specflow' } };

describe('per-turn read-only conversation while checkout write lock is active', () => {
  async function lockedSetup(options: {
    modes: readonly ('read-only' | 'workspace-write' | 'unrestricted')[];
    locked: () => CheckoutLock | false;
    /** How each Turn ends, by its index; `uncorrelated` fails before the provider confirms its context. */
    ends?: readonly ('completed' | 'failed' | 'uncorrelated')[];
    /** The provider assigns this conversation id instead of taking the reserved one. */
    assigned?: string;
  }) {
    root = await mkdtemp(join(tmpdir(), 'nevo-session-readonly-fallback-'));
    const observed: {
      mode: string;
      providerModeId?: string;
      contextKind: string;
      nativeSessionId?: string;
      resume?: boolean;
    }[] = [];
    const messages: string[] = [];
    const admit = vi.fn(() =>
      Promise.resolve({
        workspace: root,
        dispatch: () => Promise.resolve(),
        abandon: () => Promise.resolve(),
        unknown: () => Promise.resolve(),
        settle: () => Promise.resolve(),
      }),
    );
    const driver: SessionDriver = {
      ...createMockDriver(),
      supportsManagedWrites: true,
      contextScope: () => 'account-1',
      ...(options.assigned ? { nativeContextMode: 'provider-assigned' as const } : {}),
      describe: () => ({
        providerId: 'claude',
        title: 'Claude Code',
        readiness: 'ready',
        modes: [...options.modes],
        providerModes: [
          {
            modeId: 'auto',
            nativeMode: 'auto',
            title: 'Auto',
            mode: 'workspace-write',
            readiness: 'ready',
          },
          ...(options.modes.includes('read-only')
            ? [
                {
                  modeId: 'plan',
                  nativeMode: 'plan',
                  title: 'Plan',
                  mode: 'read-only' as const,
                  readiness: 'ready' as const,
                },
              ]
            : []),
        ],
        models: [],
        capabilities: {
          questions: true,
          permissions: true,
          cancel: true,
          resume: true,
          modelOverride: false,
          effortOverride: false,
        },
      }),
      validate: (selection) => {
        if (!options.modes.includes(selection.mode)) {
          throw new SessionError('CAPABILITY_UNSUPPORTED', 'Mode unsupported.');
        }
      },
      start(invocation, emit) {
        const end = options.ends?.[messages.length] ?? 'completed';
        const outcome = {
          kind: 'outcome' as const,
          outcome: end === 'completed' ? ('completed' as const) : ('failed' as const),
        };
        messages.push(invocation.request.message);
        observed.push({
          mode: invocation.selection.mode,
          ...(invocation.selection.providerModeId
            ? { providerModeId: invocation.selection.providerModeId }
            : {}),
          contextKind: invocation.executionContext.kind,
          ...(invocation.providerContext
            ? {
                nativeSessionId: invocation.providerContext.nativeSessionId,
                resume: invocation.providerContext.resume,
              }
            : {}),
        });

        return {
          done: (async () => {
            if (end !== 'uncorrelated') {
              await emit({
                kind: 'correlation',
                providerSessionId:
                  options.assigned ?? invocation.providerContext?.nativeSessionId ?? 'native-1',
              });
            }

            await invocation.recordProcess?.({ platform: 'posix', groupId: 4242 });
            await invocation.beforeDispatch!();
            await emit({ kind: 'text', key: 'answer', channel: 'answer', text: 'Done' });
            await emit(outcome);
          })(),
          settlement: Promise.resolve({
            process: 'stopped',
            source: 'native-result',
            result: outcome,
          }),
          respond: () => Promise.resolve({ deliveredKeys: [] }),
        };
      },
    };
    const effects: SessionEffects = {
      admit,
      checkoutWriteLock: () => Promise.resolve(options.locked() || undefined),
      reconcile: () => Promise.resolve(undefined),
      settleStopped: () => Promise.resolve(),
    };
    const open = async () => {
      await runtime?.close();
      runtime = createSessionCoordinator(
        await openSessionStore({ directory: root, projectId: 'project' }),
        driver,
        'project',
        true,
        {
          kind: 'read-only',
          workspace: root,
          temporaryRoot: root,
          workspaceIdentity: 'a'.repeat(64),
        },
        effects,
      );
    };

    await open();
    const { sessionId } = await runtime!.create('actor', {
      requestId: randomUUID(),
      providerId: 'claude',
      mode: 'workspace-write',
      providerModeId: 'auto',
    });

    /** Sends a message, waits for the end of its Turn and returns the Turn's entries. */
    const say = async (message: string) => {
      const { turnId } = await runtime!.start('actor', sessionId, {
        requestId: randomUUID(),
        message,
      });
      await runtime!.turnEnded(turnId);
      await vi.waitFor(async () =>
        expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn).toBeUndefined(),
      );

      return (await runtime!.snapshot(sessionId, 'actor')).entries.filter(
        (entry) => entry.turnId === turnId,
      );
    };

    return { sessionId, observed, messages, admit, say, restart: open };
  }

  it('falls back to a per-turn read-only Turn for regular conversation while locked, preserves native session id across all 3 turns, and restores writes once released', async () => {
    let locked: CheckoutLock | false = false;
    const { sessionId, observed, admit } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => locked,
    });

    // Turn 1: initial workspace-write turn establishes the native session id.
    await runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Initial edit' });
    await vi.waitFor(
      async () => expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn).toBeUndefined(),
      { timeout: 5000 },
    );
    expect(admit).toHaveBeenCalledTimes(1);
    const nativeId = observed[0]!.nativeSessionId;
    expect(nativeId).toBeDefined();
    expect(observed[0]).toMatchObject({
      mode: 'workspace-write',
      providerModeId: 'auto',
      contextKind: 'workspace-write',
      resume: false,
    });

    // Another writer acquires the checkout lock.
    locked = ANOTHER_AGENT;
    const whileLocked = await runtime!.snapshot(sessionId, 'actor');
    expect(whileLocked.checkoutWriteLock).toEqual({ active: true, readOnlyFallback: true });
    expect(whileLocked.session.mode).toBe('workspace-write');

    // Turn 2: regular conversation resumes the same native session in read-only without taking a write claim.
    const lockedRequest = { requestId: randomUUID(), message: 'How is it going?' };
    const turn2 = await runtime!.start('actor', sessionId, lockedRequest);
    await vi.waitFor(
      async () => expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn).toBeUndefined(),
      { timeout: 5000 },
    );
    expect(admit).toHaveBeenCalledTimes(1);
    expect(observed[1]).toEqual({
      mode: 'read-only',
      providerModeId: 'plan',
      contextKind: 'read-only',
      nativeSessionId: nativeId,
      resume: true,
    });
    expect((await runtime!.snapshot(sessionId, 'actor')).session.mode).toBe('workspace-write');
    expect((await runtime!.snapshot(sessionId, 'actor')).session.providerModeId).toBe('auto');

    // Once the lock clears, replaying the same requestId is still idempotent and Turn 3 resumes the same native session in workspace-write.
    locked = false;
    const afterRelease = await runtime!.snapshot(sessionId, 'actor');
    expect(afterRelease.checkoutWriteLock).toBeUndefined();
    expect(await runtime!.start('actor', sessionId, lockedRequest)).toEqual(turn2);
    expect(observed).toHaveLength(2);

    await runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Now edit it.' });
    await vi.waitFor(
      async () => expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn).toBeUndefined(),
      { timeout: 5000 },
    );
    expect(admit).toHaveBeenCalledTimes(2);
    expect(observed[2]).toEqual({
      mode: 'workspace-write',
      providerModeId: 'auto',
      contextKind: 'workspace-write',
      nativeSessionId: nativeId,
      resume: true,
    });
  });

  it('is read-only in the middle of a Git operation, which it names, and writes again after it', async () => {
    let locked: CheckoutLock | false = MERGE;
    const { sessionId, observed, messages, admit, say } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => locked,
    });
    const preferred = { mode: 'workspace-write', providerModeId: 'auto' };

    expect(await runtime!.snapshot(sessionId, 'actor')).toMatchObject({
      checkoutWriteLock: { active: true, readOnlyFallback: true, ...MERGE },
      session: preferred,
    });
    await say('What is in conflict?');
    expect(observed.at(-1)?.mode).toBe('read-only');
    expect(messages[0]).toContain('read-only, because a merge in this checkout is not finished');
    expect(admit).not.toHaveBeenCalled();
    expect((await runtime!.snapshot(sessionId, 'actor')).session).toMatchObject(preferred);

    locked = false;
    await say('Edit the file.');
    expect(observed.at(-1)).toMatchObject(preferred);
  });

  it('lets only the resolver of the branch update write in the middle of its merge', async () => {
    const { sessionId, observed, admit } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => MERGE,
    });
    const start = (options: Parameters<SessionCoordinator['start']>[3]) =>
      runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Work.' }, options);

    await expect(start({ mustWrite: true })).rejects.toMatchObject({
      code: 'TURN_CONFLICT',
      details: { reason: 'git-operation-in-progress' },
    });
    expect(admit).not.toHaveBeenCalled();

    const { turnId } = await start({ branchUpdate: { operationId: randomUUID() } });
    await runtime!.turnEnded(turnId);
    expect(admit).toHaveBeenCalledOnce();
    expect(observed).toMatchObject([{ mode: 'workspace-write' }]);
  });

  it('starts nothing for a Turn that must write while another agent has the checkout', async () => {
    const { sessionId, observed, admit } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => ANOTHER_AGENT,
    });

    await expect(
      runtime!.start(
        'actor',
        sessionId,
        { requestId: randomUUID(), message: 'Carry it out.' },
        { mustWrite: true },
      ),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
    expect(admit).not.toHaveBeenCalled();
    expect(observed).toEqual([]);
  });

  it('proves that no agent ran for a Turn its admission refused, and only for that one', async () => {
    const { sessionId, observed, admit } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => false,
    });
    const admissible = vi.fn(() =>
      Promise.reject(new SessionError('TURN_CONFLICT', 'The decision changed.')),
    );
    (admit as unknown as MockInstance<SessionEffects['admit']>).mockImplementationOnce(
      async (_identity, options) => {
        await options!.admissible!();

        throw new Error('Admitted.');
      },
    );
    const run = async (options: Parameters<SessionCoordinator['start']>[3]) => {
      const { turnId } = await runtime!.start(
        'actor',
        sessionId,
        { requestId: randomUUID(), message: 'Carry it out.' },
        options,
      );
      await runtime!.turnEnded(turnId);

      return (await runtime!.turnEnding(sessionId, turnId)).ending;
    };

    expect(await run({ mustWrite: true, admissible })).toEqual({
      outcome: 'failed',
      error: { code: 'TURN_CONFLICT', message: 'The decision changed.' },
      neverDispatched: true,
    });
    expect(admissible).toHaveBeenCalledOnce();
    expect(observed).toEqual([]);

    expect(await run({ mustWrite: true })).toEqual({ outcome: 'completed' });
    expect(observed).toHaveLength(1);
  });

  it('tells the agent, not the owner record, that a fallback Turn is read-only, and once that writing is back', async () => {
    let locked: CheckoutLock | false = ANOTHER_AGENT;
    const { messages, say } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => locked,
    });
    const first = await say('Edit the file.');
    expect(messages[0]).toContain('This Turn is read-only, because another Session is writing');
    expect(messages[0]).toMatch(/\n\nEdit the file\.$/);
    // The owner's message is stored as they wrote it; the note is SpecFlow's own entry.
    expect(
      first.filter((entry) => entry.kind === 'request').map((entry) => entry.text.text),
    ).toEqual(['Edit the file.']);
    expect(
      first.some(
        (entry) =>
          entry.kind === 'commentary' &&
          entry.text.text.startsWith('SpecFlow told the agent: This Turn is read-only'),
      ),
    ).toBe(true);

    locked = false;
    await say('Now edit it.');
    expect(messages[1]).toContain('Writing is available again in this Turn.');
    expect(messages[1]).not.toContain('This Turn is read-only');
    await say('And another.');
    expect(messages[2]).toBe('And another.');
  }, 20000);

  it('keeps the read-only notes right over a restart and failed Turns', async () => {
    let locked: CheckoutLock | false = ANOTHER_AGENT;
    const { messages, say, restart } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => locked,
      ends: ['failed', 'completed', 'failed'],
    });
    const restored = 'Writing is available again in this Turn.';
    await say('One.');
    await restart();
    await say('Two.');
    expect(messages[1]).toContain('This Turn is read-only');

    // The fallback is remembered over a restart.
    await restart();
    locked = false;
    await say('Three.');
    expect(messages[2]).toContain(restored);
    // That Turn failed, perhaps before the provider took its input: the note is repeated.
    await say('Four.');
    expect(messages[3]).toContain(restored);
    await say('Five.');
    expect(messages[4]).toBe('Five.');
  }, 30000);

  it('says nothing of an earlier read-only Turn in a new provider conversation', async () => {
    let locked: CheckoutLock | false = ANOTHER_AGENT;
    const { observed, messages, say } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => locked,
      ends: ['uncorrelated'],
    });
    await say('One.');
    locked = false;
    await say('Two.');
    expect(observed[1]).toMatchObject({ mode: 'workspace-write', resume: false });
    expect(messages[1]).toBe('Two.');
  }, 20000);

  it('never carries the note into a new provider conversation of the Session', async () => {
    let locked: CheckoutLock | false = ANOTHER_AGENT;
    const { observed, messages, say, restart } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => locked,
      ends: ['uncorrelated', 'failed'],
    });
    await say('One.');
    locked = false;
    // A new native conversation, whose first writing Turn fails after the provider confirmed it.
    await say('Two.');
    await restart();
    await say('Three.');
    expect(observed[1]!.nativeSessionId).not.toBe(observed[0]!.nativeSessionId);
    expect(observed[2]).toMatchObject({
      nativeSessionId: observed[1]!.nativeSessionId,
      resume: true,
    });
    expect(messages.slice(1)).toEqual(['Two.', 'Three.']);
  }, 20000);

  it('binds the note to the conversation id a provider assigns', async () => {
    let locked: CheckoutLock | false = ANOTHER_AGENT;
    const { observed, messages, say } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => locked,
      assigned: 'provider-thread',
    });
    await say('One.');
    locked = false;
    await say('Two.');
    expect(observed[1]).toMatchObject({ nativeSessionId: 'provider-thread', resume: true });
    expect(messages[1]).toContain('Writing is available again in this Turn.');
  }, 20000);

  it('persists resolved mode without stale workspace-write providerModeId on explicit read-only override', async () => {
    const { sessionId, observed, admit } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => false,
    });

    const { turnId } = await runtime!.start('actor', sessionId, {
      requestId: randomUUID(),
      message: 'Just answer without editing',
      mode: 'read-only',
    });
    await vi.waitFor(
      async () => expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn).toBeUndefined(),
      { timeout: 5000 },
    );
    expect(admit).not.toHaveBeenCalled();
    expect(observed[0]).toMatchObject({ mode: 'read-only', contextKind: 'read-only' });
    expect(observed[0]!.providerModeId).toBeUndefined();

    const page = await runtime!.store.call<{
      turn: { turnId: string; mode?: string; providerModeId?: string };
    }>({ op: 'work', sessionId, turnId, actor: 'actor', limit: 10 });
    expect(page.turn.mode).toBe('read-only');
    expect(page.turn.providerModeId).toBeUndefined();
  });

  it('never downgrades a workflow agent attempt Turn to read-only when locked', async () => {
    const { sessionId, admit } = await lockedSetup({
      modes: ['read-only', 'workspace-write'],
      locked: () => ANOTHER_AGENT,
    });
    admit.mockRejectedValueOnce(
      new SessionError(
        'TURN_CONFLICT',
        'An unfinished writer of this checkout prevents agent execution.',
      ),
    );

    await runtime!.start(
      'actor',
      sessionId,
      { requestId: randomUUID(), message: 'Run workflow step' },
      { agentAttempt: { attemptId: randomUUID() } },
    );
    await vi.waitFor(
      async () => expect((await runtime!.snapshot(sessionId, 'actor')).activeTurn).toBeUndefined(),
      { timeout: 5000 },
    );
    expect(admit).toHaveBeenCalledTimes(1);
    const snap = await runtime!.snapshot(sessionId, 'actor');
    expect(snap.entries.at(-1)?.error?.code).toBe('TURN_CONFLICT');
  });

  it('fails closed when the checkout is locked and the provider does not support read-only mode', async () => {
    const { sessionId, admit } = await lockedSetup({
      modes: ['workspace-write'],
      locked: () => ANOTHER_AGENT,
    });

    const snap = await runtime!.snapshot(sessionId, 'actor');
    expect(snap.checkoutWriteLock).toEqual({ active: true, readOnlyFallback: false });

    await expect(
      runtime!.start('actor', sessionId, { requestId: randomUUID(), message: 'Hello?' }),
    ).rejects.toMatchObject({
      code: 'TURN_CONFLICT',
      details: { reason: 'checkout-write-locked-no-readonly' },
    });
    expect(admit).not.toHaveBeenCalled();
  });
});
