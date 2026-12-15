import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { EmitFact, Invocation } from '../../src/features/sessions/providers/driver';
import { createClaudeDriver } from '../../src/features/sessions/providers/claude/driver';
import { createCodexDriver } from '../../src/features/sessions/providers/codex/driver';
import { SessionError } from '../../src/features/sessions/errors';
import type { DriverFact } from '../../src/features/sessions/persistence/protocol';

// Exercise real discovery/admission and late native facts without launching a CLI.
const native = vi.hoisted(() => ({
  operations: [] as {
    emit: EmitFact;
    launch(signal: AbortSignal): Promise<unknown>;
    dispatch?: () => Promise<void>;
    verifyInput?: () => Promise<void>;
  }[],
}));
vi.mock('../../src/features/sessions/providers/process', async (original) => ({
  ...(await original<typeof import('../../src/features/sessions/providers/process')>()),
  createInvocationScope: () => Promise.resolve({}),
  launchOwnedProcess: () => Promise.resolve({}),
}));
function operation(
  invocation: Invocation,
  emit: EmitFact,
  _signal: AbortSignal,
  options: {
    launch(signal: AbortSignal): Promise<unknown>;
    beforeInput?(signal: AbortSignal): Promise<void>;
    initialize?(payload: Record<string, unknown>): Promise<void>;
  },
) {
  native.operations.push({
    emit,
    launch: (signal) => options.launch(signal),
    dispatch: invocation.beforeDispatch,
    verifyInput: () =>
      options.beforeInput ? options.beforeInput(_signal) : options.initialize!({ models: [] }),
  });

  return { done: Promise.resolve(), respond: () => Promise.resolve({ deliveredKeys: [] }) };
}

vi.mock('../../src/features/sessions/providers/claude/operation', async (original) => ({
  ...(await original<typeof import('../../src/features/sessions/providers/claude/operation')>()),
  createClaudeOperation: (...args: Parameters<typeof operation>) => operation(...args),
}));
vi.mock('../../src/features/sessions/providers/codex/operation', () => ({
  createCodexOperation: (...args: Parameters<typeof operation>) => operation(...args),
}));

/** A real driver whose installation, probe and native process are controlled by the test. */
function controlledDriver(providerId: 'claude' | 'codex') {
  native.operations.length = 0;
  const login = { current: 'login-a' };
  const workspace = resolve('controlled-workspace');
  const inspect = vi.fn(() =>
    Promise.resolve({
      executable: resolve('controlled.exe'),
      home: resolve('private-home'),
      sha256: 'a'.repeat(64),
      fingerprint: login.current,
      authenticationFingerprint: login.current,
      version: '9.0.0',
      platform: 'win32' as const,
      architecture: 'x64' as const,
      accountScope: 'stable-account',
      secrets: [],
      environment: { values: {}, sources: {} },
    }),
  );
  const probe = vi.fn(() =>
    Promise.resolve({
      models: [] as { modelId: string; title: string; efforts: string[] }[],
      version: '9.0.0',
      modes: ['default', 'plan'],
      boundary: { readOnly: true, write: true },
    }),
  );
  const options = {
    workspace,
    temporaryRoot: resolve('temporary'),
    homeRoot: resolve('private-home'),
  };
  const driver =
    providerId === 'claude'
      ? createClaudeDriver(
          { ...options, environment: { values: {}, sources: {} } },
          { inspect, probe },
        )
      : createCodexDriver(options, { inspect, probe });
  const signal = new AbortController().signal;
  const selection = { providerId, mode: 'read-only' as const, providerModeId: 'plan' };
  async function launch(dispatch = true) {
    driver.start(
      {
        sessionId: 'session',
        turnId: 'turn',
        invocationId: 'invocation',
        selection,
        request: { requestId: 'request', message: 'Controlled request' },
        executionContext: { kind: 'read-only', workspace, temporaryRoot: options.temporaryRoot },
        providerContext: { nativeSessionId: 'native', resume: true, scope: 'stable-account' },
        beforeDispatch: () => Promise.resolve(),
      },
      () => Promise.resolve(),
      signal,
    );
    const entry = native.operations.at(-1)!;
    await entry.launch(signal);
    if (dispatch) {
      await entry.dispatch!();
    }

    return entry;
  }

  return { driver, inspect, probe, login, signal, selection, launch };
}

it.each(['claude', 'codex'] as const)(
  '%s rejects the launched login, preserves a newer login, and only recovers after external renewal',
  async (providerId) => {
    const { driver, inspect, probe, login, signal, selection, launch } =
      controlledDriver(providerId);
    await driver.validate(selection, signal);
    const old = await launch();
    login.current = 'login-b';
    expect((await driver.refresh!(signal, { recheck: true })).readiness).toBe('ready');
    const rejection = {
      kind: 'outcome' as const,
      outcome: 'failed' as const,
      error: { code: 'PROVIDER_AUTH_REQUIRED', message: 'Synthetic login rejected' },
    };
    await old.emit(rejection);
    expect((await driver.refresh!(signal, { recheck: true })).readiness).toBe('ready');
    const current = await launch();
    await current.emit(rejection);
    await old.emit(rejection); // A late second rejection cannot erase B's rejection.
    expect((await driver.refresh!(signal, { recheck: true })).readiness).toBe(
      'authenticationRequired',
    );
    await expect(driver.validate(selection, signal)).rejects.toMatchObject({
      code: 'PROVIDER_AUTH_REQUIRED',
    });
    expect(native.operations).toHaveLength(2);
    login.current = 'login-c';
    // A catalogue read serves the last answer; the owner's Check again reads the new login now.
    expect((await driver.refresh!(signal, { recheck: true })).readiness).toBe('ready');
    expect(driver.contextScope!()).toBe('stable-account');
    const preInput = await launch(false);
    inspect.mockRejectedValueOnce(
      new SessionError('PROVIDER_AUTH_REQUIRED', 'Source temporarily unavailable'),
    );
    await expect(preInput.verifyInput!()).rejects.toMatchObject({ code: 'PROVIDER_AUTH_REQUIRED' });
    await preInput.emit(rejection);
    expect((await driver.refresh!(signal, { recheck: true })).readiness).toBe('ready');
    expect(driver.contextScope!()).toBe('stable-account');
    expect(native.operations).toHaveLength(3); // Rechecking never starts another Turn.
    login.current = 'login-d';
    probe.mockRejectedValueOnce(new SessionError('PROVIDER_AUTH_REQUIRED', 'New login rejected'));
    expect((await driver.refresh!(signal, { recheck: true })).readiness).toBe(
      'authenticationRequired',
    );
    expect((await driver.refresh!(signal, { recheck: true })).readiness).toBe(
      'authenticationRequired',
    );
    login.current = 'login-e';
    expect((await driver.refresh!(signal, { recheck: true })).readiness).toBe('ready');
    expect(native.operations).toHaveLength(3);
    login.current = 'login-f';
    const stillValid = await inspect();
    inspect
      .mockResolvedValueOnce(stillValid)
      .mockRejectedValueOnce(
        new SessionError('PROVIDER_AUTH_REQUIRED', 'Source temporarily unreadable after probe'),
      );
    expect((await driver.refresh!(signal, { recheck: true })).readiness).toBe(
      'authenticationRequired',
    );
    expect((await driver.refresh!(signal, { recheck: true })).readiness).toBe('ready');
    expect(driver.contextScope!()).toBe('stable-account');
  },
);

const turnFailures: [providerId: 'claude' | 'codex', failure: string, fact: DriverFact][] = [
  [
    'claude',
    'lost process',
    { kind: 'lost', message: 'SpecFlow lost its connection to the Claude process.' },
  ],
  [
    'claude',
    'failed process',
    { kind: 'outcome', outcome: 'failed', error: { code: 'PROCESS_FAILED', message: 'Exit 1.' } },
  ],
  ['codex', 'lost process', { kind: 'lost', message: 'Codex app-server connection closed.' }],
  [
    'codex',
    'timed-out process',
    { kind: 'outcome', outcome: 'failed', error: { code: 'TIMEOUT', message: 'Late.' } },
  ],
];

it.each(turnFailures)(
  "%s keeps its readiness and models after one Turn's %s, and probes again before the next Turn",
  async (providerId, _failure, fact) => {
    const { driver, probe, signal, selection, launch } = controlledDriver(providerId);
    const models = [{ modelId: 'native-model', title: 'Native model', efforts: [] }];
    probe.mockResolvedValue({
      models,
      version: '9.0.0',
      modes: ['default', 'plan'],
      boundary: { readOnly: true, write: true },
    });
    await driver.validate(selection, signal);
    const turn = await launch();
    const probes = probe.mock.calls.length;

    await turn.emit(fact);

    // Every Session read projects this descriptor: no "not confirmed" and no raw model alias.
    expect(driver.describe()).toMatchObject({ readiness: 'ready', models });
    expect(driver.describe().reasonCode).toBeUndefined();
    await launch();
    expect(probe.mock.calls.length).toBeGreaterThan(probes);
  },
);
