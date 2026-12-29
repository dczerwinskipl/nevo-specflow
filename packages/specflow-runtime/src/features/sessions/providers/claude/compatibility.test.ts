import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import {
  CLAUDE_MODE_RETRY_MS,
  CLAUDE_PROBE_REFRESH_MS,
  CLAUDE_REVALIDATE_MS,
  createClaudeDriver,
} from './driver';
import type { probeClaude } from './probe';
import { ProviderUnavailableError } from '../unavailable';
import { bundledClaudeBuild } from '../compatibility/catalogue';
import type { inspectClaudeInstallation } from './installation';
import type { DriverFact } from '../../persistence/protocol';
import { SessionError } from '../../errors';
import type { createInvocationScope, launchOwnedProcess } from '../process';
import { ClaudeUsageUnsupported, type readClaudeLimits } from './telemetry';

const boundary = vi.hoisted(() => ({
  allocate: vi.fn<typeof createInvocationScope>(() =>
    Promise.reject(new Error('Unexpected invocation allocation')),
  ),
  launch: vi.fn<typeof launchOwnedProcess>(() => Promise.reject(new Error('Unexpected launch'))),
}));
vi.mock('../process', async (original) => ({
  ...(await original<typeof import('../process')>()),
  createInvocationScope: boundary.allocate,
  launchOwnedProcess: boundary.launch,
}));

type Installation = Awaited<ReturnType<typeof inspectClaudeInstallation>>;
const models = [{ modelId: 'default', title: 'Native default', efforts: ['low'] }];
function fixture(managedWrites = false, now?: () => number, readLimits?: typeof readClaudeLimits) {
  let installation: Installation = {
    executable: resolve('claude.exe'),
    sha256: bundledClaudeBuild.sha256,
    fingerprint: 'original',
    platform: 'win32',
    architecture: 'x64',
    accountScope: 'account',
    authenticationFingerprint: 'synthetic-login',
    secrets: [],
  };
  const inspect = vi.fn(() => Promise.resolve(installation));
  const probe = vi.fn<typeof probeClaude>().mockResolvedValue({ models, version: '2.1.296' });
  const logModeFailure = vi.fn();
  const driver = createClaudeDriver(
    {
      logModeFailure,
      workspace: resolve('workspace'),
      temporaryRoot: resolve('temporary'),
      environment: { values: {}, sources: {} },
      managedWrites,
    },
    { inspect, probe, ...(now ? { now } : {}), ...(readLimits ? { readLimits } : {}) },
  );

  return {
    driver,
    inspect,
    probe,
    logModeFailure,
    change: (next: Partial<Installation>) => {
      installation = { ...installation, ...next };
    },
  };
}

it('discovers native writable modes independently and uses the native default model without inventing an alias', async () => {
  const f = fixture(true);
  f.probe.mockImplementation((options) =>
    options.selection?.providerModeId === 'auto'
      ? Promise.reject(new ProviderUnavailableError('PROTOCOL_UNSUPPORTED', 'Unsupported mode.'))
      : Promise.resolve({
          models: [{ modelId: 'haiku', title: 'Haiku', efforts: [] }],
          version: '2.1.296',
        }),
  );
  await f.driver.validate({
    providerId: 'claude',
    mode: 'workspace-write',
    providerModeId: 'acceptEdits',
  });
  expect(f.driver.describe()).toMatchObject({
    modes: ['read-only', 'workspace-write', 'unrestricted'],
  });
  expect(f.driver.describe().defaultModeId).toBeUndefined();
  expect(f.driver.describe().providerModes).toContainEqual(
    expect.objectContaining({ modeId: 'auto', readiness: 'unavailable' }),
  );
  await expect(
    f.driver.validate({ providerId: 'claude', mode: 'workspace-write', providerModeId: 'auto' }),
  ).rejects.toThrow('unavailable');
  await expect(
    f.driver.validate({ providerId: 'claude', mode: 'read-only', providerModeId: 'acceptEdits' }),
  ).rejects.toThrow('matching effect authority');
  expect(f.probe).toHaveBeenCalledTimes(6);
});
it('refuses before launch a model that has no native auto mode, and defaults a writable Turn to acceptEdits', async () => {
  const f = fixture(true);
  f.probe.mockImplementation((options) =>
    Promise.resolve({
      models:
        options.selection?.providerModeId === 'auto'
          ? [{ modelId: 'haiku', title: 'Haiku', efforts: [] }]
          : [
              { modelId: 'haiku', title: 'Haiku', efforts: [] },
              { modelId: 'claude-haiku-4-5-20251001', title: 'Haiku 4.5', efforts: [] },
            ],
      version: '2.1.312',
    }),
  );
  const auto = { providerId: 'claude', mode: 'workspace-write', providerModeId: 'auto' } as const;
  await f.driver.validate({ ...auto, modelId: 'haiku' });
  await expect(
    f.driver.validate({ ...auto, modelId: 'claude-haiku-4-5-20251001' }),
  ).rejects.toThrow('no auto mode for this model');
  await expect(
    f.driver.validate({ ...auto, modelId: 'claude-haiku-4-5-20251001' }),
  ).rejects.toMatchObject({
    code: 'MODEL_UNSUPPORTED',
    details: { reason: 'mode-model-unsupported', field: 'providerModeId' },
  });
  // The catalogue names the models auto runs, so a client offers no pair validate refuses.
  const modes = f.driver.describe().providerModes;
  expect(modes?.find((mode) => mode.modeId === 'auto')?.modelIds).toEqual(['haiku']);
  expect(modes?.find((mode) => mode.modeId === 'acceptEdits')?.modelIds).toBeUndefined();
  await f.driver.validate({
    providerId: 'claude',
    mode: 'workspace-write',
    modelId: 'claude-haiku-4-5-20251001',
  });
});
it('requires external login when a writable-mode probe rejects authentication after Plan initialized', async () => {
  const f = fixture(true);
  f.probe.mockImplementation(({ selection }) =>
    selection
      ? Promise.reject(new SessionError('PROVIDER_AUTH_REQUIRED', 'External login expired'))
      : Promise.resolve({ models, version: '2.1.296' }),
  );
  expect(await f.driver.refresh!(new AbortController().signal)).toMatchObject({
    readiness: 'authenticationRequired',
    reasonCode: 'AUTHENTICATION_REQUIRED',
  });
});
afterEach(() => {
  vi.useRealTimers();
  boundary.allocate.mockClear();
});

it.each(['2.1.296', '2.1.297', '9.0.0', undefined])(
  'allows compatible unlisted %s without a catalogue or network service',
  async (version) => {
    const f = fixture();
    f.change({ sha256: 'a'.repeat(64), fingerprint: 'new' });
    f.probe.mockResolvedValue({ models, ...(version ? { version } : {}) });
    await f.driver.validate({ providerId: 'claude', mode: 'read-only' });
    expect(f.driver.describe()).toMatchObject({
      readiness: 'ready',
      compatibility: { classification: 'provisional' },
    });
  },
);

it('labels only the known build with matching integration evidence as tested', async () => {
  const f = fixture();
  await f.driver.refresh!(new AbortController().signal);
  expect(f.driver.describe().compatibility?.classification).toBe('tested');
  f.probe.mockResolvedValue({ models });
  f.change({ fingerprint: 'recheck' });
  // The read answers at once with what it knew; the changed installation is probed behind it.
  const served = await f.driver.refresh!(new AbortController().signal);
  expect(served.compatibility?.classification).toBe('tested');
  await vi.waitFor(() =>
    expect(f.driver.describe().compatibility?.classification).toBe('provisional'),
  );
});

it('reprobes changed binary or profile configuration instead of trusting a fresh cache', async () => {
  const f = fixture();
  await f.driver.validate({ providerId: 'claude', mode: 'read-only' });
  await f.driver.validate({ providerId: 'claude', mode: 'read-only' });
  expect(f.probe).toHaveBeenCalledTimes(1);
  f.change({ fingerprint: 'updated', sha256: 'b'.repeat(64) });
  await f.driver.validate({ providerId: 'claude', mode: 'read-only' });
  expect(f.probe).toHaveBeenCalledTimes(2);
  f.change({ fingerprint: 'different-policy' });
  await f.driver.validate({ providerId: 'claude', mode: 'read-only' });
  expect(f.probe).toHaveBeenCalledTimes(3);
});

it('discards a successful probe if the installation changes during it', async () => {
  const f = fixture();
  f.probe.mockImplementationOnce(() => {
    f.change({ fingerprint: 'updated-mid-probe', sha256: 'c'.repeat(64) });

    return Promise.resolve({
      models: [{ modelId: 'stale', title: 'Stale', efforts: [] }],
      version: '2.1.296',
    });
  });
  await f.driver.validate({ providerId: 'claude', mode: 'read-only' });
  expect(f.probe).toHaveBeenCalledTimes(2);
  expect(f.driver.describe().models).toEqual(models);
  expect(f.driver.describe().compatibility?.classification).toBe('provisional');
});

it.each(['model', 'effort'] as const)(
  'revalidates %s selection after an update between admission and launch',
  async (changed) => {
    const f = fixture();
    const selection = { providerId: 'claude', mode: 'read-only' as const, effort: 'low' };
    await f.driver.validate(selection);
    f.change({ fingerprint: 'new-build', sha256: 'd'.repeat(64) });
    f.probe.mockResolvedValue({
      version: '9.0.0',
      models:
        changed === 'model'
          ? [{ modelId: 'other', title: 'Other model', efforts: ['low'] }]
          : [{ modelId: 'default', title: 'Default', efforts: [] }],
    });
    const facts: DriverFact[] = [];
    const dispatch = vi.fn(() => Promise.resolve());
    const operation = f.driver.start(
      {
        sessionId: randomUUID(),
        turnId: randomUUID(),
        invocationId: randomUUID(),
        request: { requestId: randomUUID(), message: 'Must not dispatch' },
        selection,
        executionContext: {
          kind: 'read-only',
          workspace: resolve('workspace'),
          temporaryRoot: resolve('temporary'),
        },
        providerContext: { nativeSessionId: randomUUID(), resume: true, scope: 'account' },
        beforeDispatch: dispatch,
      },
      (fact) => {
        facts.push(fact);

        return Promise.resolve();
      },
      new AbortController().signal,
    );
    await operation.done;
    expect(f.probe).toHaveBeenCalledTimes(2);
    expect(boundary.allocate).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect(facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'failed' });
  },
);

it('launches a Turn with its artifact tools and accepts exactly them', async () => {
  const f = fixture();
  const names = ['publish_artifact', 'list_artifacts', 'read_artifact', 'view_artifact'].map(
    (tool) => `mcp__specflow-artifacts__${tool}`,
  );
  const session_id = randomUUID();
  const lines: string[] = [];
  let wake = Promise.withResolvers<void>();
  const push = (frame: object) => {
    lines.push(JSON.stringify(frame));
    wake.resolve();
  };

  boundary.allocate.mockResolvedValueOnce({} as never);
  boundary.launch.mockImplementationOnce(() =>
    Promise.resolve({
      done: Promise.resolve({ code: 0, signal: null }),
      endedMidLine: () => false,
      write(line: string) {
        const frame = JSON.parse(line) as { type: string; request_id?: string };
        if (frame.type === 'control_request') {
          push({
            type: 'control_response',
            response: {
              subtype: 'success',
              request_id: frame.request_id,
              response: {
                claude_code_version: '2.1.296',
                models: [{ value: 'default', displayName: 'Native default' }],
              },
            },
          });
        } else {
          push({
            type: 'system',
            subtype: 'init',
            session_id,
            claude_code_version: '2.1.296',
            cwd: resolve('workspace'),
            permissionMode: 'plan',
            tools: ['Read', 'Glob', 'Grep', 'AskUserQuestion', ...names],
            mcp_servers: [{ name: 'specflow-artifacts', status: 'connected', source: 'sdk' }],
          });
          push({
            type: 'result',
            session_id,
            subtype: 'success',
            is_error: false,
            result: 'Answer',
          });
        }

        return Promise.resolve();
      },
      async *lines() {
        for (;;) {
          await wake.promise;
          wake = Promise.withResolvers<void>();
          yield* lines.splice(0);
        }
      },
      endInput: () => Promise.resolve(),
      dispose: () =>
        Promise.resolve({ process: { state: 'stopped', reason: 'tree-killed' }, cleanup: [] }),
    } as Awaited<ReturnType<typeof launchOwnedProcess>>),
  );
  const facts: DriverFact[] = [];
  const operation = f.driver.start(
    {
      sessionId: randomUUID(),
      turnId: randomUUID(),
      invocationId: randomUUID(),
      request: { requestId: randomUUID(), message: 'Hello' },
      selection: { providerId: 'claude', mode: 'read-only' },
      executionContext: {
        kind: 'read-only',
        workspace: resolve('workspace'),
        temporaryRoot: resolve('temporary'),
      },
      providerContext: { nativeSessionId: session_id, resume: false, scope: 'account' },
      beforeDispatch: () => Promise.resolve(),
      artifacts: { publish: vi.fn(), list: vi.fn(), read: vi.fn(), view: vi.fn() },
    },
    (fact) => {
      facts.push(fact);

      return Promise.resolve();
    },
    new AbortController().signal,
  );
  await operation.done;
  expect(boundary.launch.mock.calls[0]![0].args).toContain(names.join(','));
  expect(facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'completed' });
});

it.each(['PROTOCOL_UNSUPPORTED', 'RESTRICTION_UNSUPPORTED'] as const)(
  'blocks an actually failed %s check with a structural reason',
  async (reasonCode) => {
    const f = fixture();
    f.probe.mockRejectedValue(new ProviderUnavailableError(reasonCode, 'Required check failed.'));
    await expect(f.driver.validate({ providerId: 'claude', mode: 'read-only' })).rejects.toThrow();
    expect(f.driver.describe()).toMatchObject({
      readiness: 'unavailable',
      reasonCode,
      compatibility: { classification: 'unsupported' },
    });
  },
);

it('keeps a cancelled probe unavailable without inventing tested or unsupported status', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.probe.mockImplementation(
    ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('Private native detail')), {
          once: true,
        });
      }),
  );
  const controller = new AbortController();
  const result = f.driver.refresh!(controller.signal);
  await vi.waitFor(() => expect(f.probe).toHaveBeenCalledOnce());
  controller.abort();
  expect(await result).toMatchObject({ readiness: 'unavailable', reasonCode: 'PROBE_FAILED' });
  expect(f.driver.describe().compatibility).toBeUndefined();
  expect(JSON.stringify(f.driver.describe())).not.toContain('Private native detail');
});

it('answers a catalogue read at once after the first probe and probes again only behind it', async () => {
  const clock = { now: 1_000_000 };
  const f = fixture(false, () => clock.now);
  const signal = new AbortController().signal;
  // The first read after start waits for the first probe.
  expect((await f.driver.refresh!(signal)).readiness).toBe('ready');
  expect(f.probe).toHaveBeenCalledTimes(1);

  // Unchanged and fresh: a read checks the installation in the background, and probes nothing.
  clock.now += CLAUDE_REVALIDATE_MS;
  await f.driver.refresh!(signal);
  await vi.waitFor(() => expect(f.inspect.mock.calls.length).toBeGreaterThan(2));
  expect(f.probe).toHaveBeenCalledTimes(1);

  // The binary changed: the read does not wait for the probe it starts.
  let release!: () => void;
  f.probe.mockImplementationOnce(
    () =>
      new Promise((done) => {
        release = () => done({ models: [], version: '2.1.297' });
      }),
  );
  f.change({ fingerprint: 'updated', sha256: 'b'.repeat(64) });
  clock.now += CLAUDE_REVALIDATE_MS;
  const served = await f.driver.refresh!(signal);
  expect(served).toMatchObject({ readiness: 'ready', models });
  await vi.waitFor(() => expect(f.probe).toHaveBeenCalledTimes(2));
  release();
  await vi.waitFor(() => expect(f.driver.describe().models).toEqual([]));

  // An old probe is refreshed behind a read, never before it.
  const calls = f.probe.mock.calls.length;
  clock.now += CLAUDE_PROBE_REFRESH_MS;
  expect((await f.driver.refresh!(signal)).models).toEqual([]);
  await vi.waitFor(() => expect(f.probe.mock.calls.length).toBeGreaterThan(calls));

  // Check again is the owner's: it probes now and is awaited.
  await vi.waitFor(() => expect(f.driver.describe().models).toEqual(models));
  f.probe.mockResolvedValueOnce({ models: [], version: '2.1.296' });
  f.change({ fingerprint: 'rechecked' });
  expect((await f.driver.refresh!(signal, { recheck: true })).models).toEqual([]);
});

it('checks a native mode that failed again on its own, later each time it fails', async () => {
  const clock = { now: 1_000_000 };
  const f = fixture(true, () => clock.now);
  const auto = { providerId: 'claude', mode: 'workspace-write', providerModeId: 'auto' } as const;
  let failure: Error | undefined = new ProviderUnavailableError('PROBE_FAILED', 'No answer.');
  f.probe.mockImplementation(({ selection }) =>
    failure && selection?.providerModeId === 'auto'
      ? Promise.reject(failure)
      : Promise.resolve({ models, version: '2.1.296' }),
  );
  await expect(f.driver.validate(auto)).rejects.toThrow('unavailable');
  expect(f.logModeFailure.mock.calls).toEqual([['auto', 'PROBE_FAILED: No answer.']]);
  const first = f.probe.mock.calls.length;

  // Not before its time; then that mode alone. An unclassified error is logged by its kind only.
  clock.now += CLAUDE_MODE_RETRY_MS - 1;
  await expect(f.driver.validate(auto)).rejects.toThrow('unavailable');
  expect(f.probe).toHaveBeenCalledTimes(first);
  failure = Object.assign(new Error('spawn C:/Users/private'), { code: 'EBUSY' });
  clock.now += 1;
  await expect(f.driver.validate(auto)).rejects.toThrow('unavailable');
  expect(f.probe).toHaveBeenCalledTimes(first + 1);
  expect(f.logModeFailure).toHaveBeenLastCalledWith('auto', 'Error EBUSY');

  // The second failure waits twice as long.
  failure = undefined;
  clock.now += CLAUDE_MODE_RETRY_MS;
  await expect(f.driver.validate(auto)).rejects.toThrow('unavailable');
  clock.now += CLAUDE_MODE_RETRY_MS;
  await f.driver.validate(auto);
  expect(f.probe).toHaveBeenCalledTimes(first + 2);
  expect(f.driver.describe()).toMatchObject({ readiness: 'ready', models });
  const mode = f.driver.describe().providerModes?.find(({ modeId }) => modeId === 'auto');
  expect(mode).toMatchObject({ readiness: 'ready' });
  expect(mode).not.toHaveProperty('reason');

  // Every mode is ready: nothing is repeated any more.
  clock.now += CLAUDE_MODE_RETRY_MS;
  await f.driver.validate(auto);
  expect(f.probe).toHaveBeenCalledTimes(first + 2);
});

it('keeps the modes that work ready, and their Turns unhindered, while the retry of another hangs', async () => {
  const clock = { now: 1_000_000 };
  const f = fixture(true, () => clock.now);
  const auto = { providerId: 'claude', mode: 'workspace-write', providerModeId: 'auto' } as const;
  const plan = { providerId: 'claude', mode: 'read-only' } as const;
  let hangs = false;
  f.probe.mockImplementation(({ selection, signal }) =>
    selection?.providerModeId !== 'auto'
      ? Promise.resolve({ models, version: '2.1.296' })
      : hangs
        ? new Promise((_done, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')));
          })
        : Promise.reject(new ProviderUnavailableError('PROBE_FAILED', 'No answer.')),
  );
  await f.driver.validate(plan);
  const before = f.driver.describe();
  const probes = f.probe.mock.calls.length;

  hangs = true;
  clock.now += CLAUDE_MODE_RETRY_MS;
  await f.driver.validate(plan);
  await f.driver.validate(plan);
  expect(f.probe).toHaveBeenCalledTimes(probes + 1);
  // Only a Turn in that mode waits for it.
  const waiting = vi.fn();
  const turn = Promise.resolve(f.driver.validate(auto)).catch(waiting);
  await new Promise((done) => setTimeout(done, 20));
  expect(waiting).not.toHaveBeenCalled();

  await f.driver.close!();
  await turn;
  expect(waiting).toHaveBeenCalledOnce();
  expect(f.driver.describe()).toEqual(before);
});

it('aborts an in-flight probe at close and resolves only once it settled', async () => {
  const f = fixture();
  const events: string[] = [];
  f.probe.mockImplementationOnce(
    (options) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          // The probe disposes its process tree before it settles.
          setTimeout(() => {
            events.push('probe settled');
            reject(new Error('aborted'));
          }, 20);
        });
      }),
  );
  const reading = f.driver.refresh!(new AbortController().signal);
  await vi.waitFor(() => expect(f.probe).toHaveBeenCalledTimes(1));

  await f.driver.close!().then(() => events.push('closed'));

  expect(events).toEqual(['probe settled', 'closed']);
  await reading;
  // After close a read starts no probe.
  await f.driver.refresh!(new AbortController().signal);
  expect(f.probe).toHaveBeenCalledTimes(1);
});

it('reads account limits only from the checked installation and stops asking a CLI that refuses', async () => {
  const reading = {
    windows: [
      { windowId: 'five', scope: 'account' as const, unit: 'percent' as const, used: '20' },
    ],
    extraUsage: 'off' as const,
  };
  const readLimits = vi.fn<typeof readClaudeLimits>(() => Promise.resolve(reading));
  const f = fixture(false, undefined, readLimits);
  f.probe.mockResolvedValue({ models, version: '2.1.312' });
  const telemetry = f.driver.telemetry!;
  const signal = AbortSignal.timeout(5000);
  // Before its check, Claude is not asked.
  await expect(telemetry.binding(signal)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  await f.driver.refresh!(signal);
  const binding = await telemetry.binding(signal);
  expect(binding).toEqual({ accountScope: 'account', credentialGeneration: 'synthetic-login' });
  await expect(telemetry.refresh({ groups: ['limits'], binding }, signal)).resolves.toEqual([
    {
      kind: 'measurement',
      metric: 'limits',
      sampleId: 'claude-account-limits',
      // A partial answer must never drop a window: get_usage reads are window updates.
      windowUpdate: true,
      value: reading,
    },
  ]);
  // Another account's binding is never read.
  await expect(
    telemetry.refresh(
      { groups: ['limits'], binding: { ...binding, accountScope: 'other' } },
      signal,
    ),
  ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  expect(readLimits).toHaveBeenCalledOnce();

  // The automatic read uses the checked installation: no inspection, no credential read.
  expect(telemetry.checkedBinding!()).toEqual(binding);
  const inspections = f.inspect.mock.calls.length;
  await expect(telemetry.readLimits!(binding, signal)).resolves.toHaveLength(1);
  expect(f.inspect.mock.calls.length).toBe(inspections);
  await expect(
    telemetry.readLimits!({ ...binding, credentialGeneration: 'other' }, signal),
  ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });

  // Claude Code renewed its access token: the check is renewed instead of failing every read.
  const probes = f.probe.mock.calls.length;
  f.change({ fingerprint: 'rotated', authenticationFingerprint: 'renewed-login' });
  await expect(telemetry.binding(signal)).resolves.toEqual({
    accountScope: 'account',
    credentialGeneration: 'renewed-login',
  });
  expect(f.probe.mock.calls.length).toBeGreaterThan(probes);
  expect(telemetry.checkedBinding!()).toEqual({
    accountScope: 'account',
    credentialGeneration: 'renewed-login',
  });
  // Another account is never renewed into: the read fails until a full check.
  f.change({ fingerprint: 'switched', accountScope: 'other-account' });
  await expect(telemetry.binding(signal)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  f.change({ fingerprint: 'rotated', accountScope: 'account' });

  // A CLI that refuses the experimental request: no Claude failure, the read is no longer offered,
  // also after a login renewal (the executable is the same).
  readLimits.mockRejectedValueOnce(new ClaudeUsageUnsupported());
  const renewed = { accountScope: 'account', credentialGeneration: 'renewed-login' };
  await expect(
    telemetry.refresh({ groups: ['limits'], binding: renewed }, signal),
  ).rejects.toMatchObject({ code: 'CAPABILITY_UNSUPPORTED' });
  expect(telemetry.refreshableGroups).toEqual([]);
  expect(f.driver.describe().readiness).toBe('ready');
  f.change({ fingerprint: 'rotated-again', authenticationFingerprint: 'third-login' });
  await telemetry.binding(signal);
  expect(telemetry.refreshableGroups).toEqual([]);
});
