import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TelemetrySnapshot } from '@nevo/specflow-contracts/sessions';
import { ClientRead, currentClientRead, runClientRead } from '@nevo/specflow-engine';
import { createSessionTelemetryService, TelemetryRateLimited } from './telemetry';
import type { SessionStore } from '../persistence/store';
import type { MeasurementFact, RecordedLimitStop, StoreCommand } from '../persistence/protocol';
import { SessionError } from '../errors';
import { createMockDriver } from '../providers/mock';
import { ProviderObservationUnavailable } from '../providers/driver';
import { LIMITS_REFRESH_START_DELAY_MS, type LimitsRefreshPlan } from './limits-refresh';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

const unavailable = {
  status: 'unavailable',
  freshness: 'unknown',
  reason: 'NOT_OBSERVED',
  refreshable: false,
} as const;
const measurement: MeasurementFact = {
  kind: 'measurement',
  metric: 'limits',
  sampleId: 'sample',
  value: { windows: [{ windowId: 'hour', scope: 'account', unit: 'requests', remaining: '9' }] },
};
const services: ReturnType<typeof createSessionTelemetryService>[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) {
    await service.close();
  }

  vi.restoreAllMocks();
  vi.useRealTimers();
});

function fixture(
  migrationFailure = false,
  refreshableGroups: ('limits' | 'context')[] = ['limits'],
  /** Automatic refresh: the store's plan of the mock provider's account. */
  plan?: () => LimitsRefreshPlan,
) {
  const commands: StoreCommand[] = [];
  const limitStops: RecordedLimitStop[] = [];
  const failObserve = { value: false };
  const snapshots: Omit<TelemetrySnapshot, 'accessRevision'>[] = [];
  const deadline = vi.fn((): Promise<number | undefined> => Promise.resolve(undefined));
  const expire = vi.fn(() => Promise.resolve());
  const refreshState = vi.fn((_command: Extract<StoreCommand, { op: 'telemetry-refresh-state' }>) =>
    Promise.resolve(),
  );
  const receipts = new Map<string, unknown>();
  const subscriptions = new Map<string, Set<() => void>>();
  const store: SessionStore = {
    call<T>(command: StoreCommand): Promise<T> {
      commands.push(command);
      if (command.op === 'telemetry-migrate' && migrationFailure) {
        return Promise.reject(new Error('Private migration diagnostic not for the DTO.'));
      }

      let result: unknown;
      if (command.op === 'telemetry-migrate') {
        result = { done: true };
      }

      if (command.op === 'telemetry-source') {
        result = { providerId: 'mock', nativeScope: 'account' };
      }

      if (command.op === 'provider-limits-plan') {
        result = plan?.();
      }

      if (command.op === 'provider-limits-read') {
        result = command.accounts.map(() => undefined);
      }

      if (command.op === 'limit-stops') {
        result = limitStops;
      }

      if (command.op === 'provider-limits-observe' && failObserve.value) {
        return Promise.reject(new Error('Controlled write failure.'));
      }

      if (command.op === 'telemetry-expiry-deadline') {
        return deadline() as Promise<T>;
      }

      if (command.op === 'telemetry-expire') {
        return expire() as Promise<T>;
      }

      if (command.op === 'telemetry-refresh-state') {
        return refreshState(command) as Promise<T>;
      }

      if (command.op === 'telemetry-refresh-replay') {
        result = receipts.get(command.input.requestId);
      }

      if (command.op === 'telemetry-refresh-admit') {
        const receipt = {
          requestId: command.input.requestId,
          acceptedGroups: command.input.groups,
          state: 'queued',
          telemetryRevision: 1,
        };
        receipts.set(command.input.requestId, receipt);
        result = { fresh: true, receipt };
      }

      if (command.op === 'telemetry') {
        result = {
          sessionId: command.sessionId,
          revision: 0,
          eventSeq: 0,
          usage: { session: { ...unavailable } },
          cost: { session: { ...unavailable } },
          limits: { ...unavailable },
          context: { ...unavailable },
          refresh: { state: 'idle', groups: [] },
        } satisfies Omit<TelemetrySnapshot, 'accessRevision'>;
      }

      if (command.op === 'telemetry' && snapshots.length) {
        result = snapshots.shift();
      }

      return Promise.resolve(result as T);
    },
    subscribe(sessionId, listener) {
      const set = subscriptions.get(sessionId) ?? new Set<() => void>();
      set.add(listener);
      subscriptions.set(sessionId, set);

      return () => {
        set.delete(listener);
      };
    },
    close: () => Promise.resolve(),
    abandon: () => Promise.resolve(),
    readMetrics: () => ({ rows: 0, contentBytes: 0 }),
  };
  const binding = vi.fn(() =>
    Promise.resolve({
      accountScope: 'account',
      credentialGeneration: 'generation',
    }),
  );
  const refresh = vi.fn((_request: unknown, _signal: AbortSignal): Promise<MeasurementFact[]> =>
    Promise.resolve([measurement]),
  );
  const checkedBinding = vi.fn(
    (): { accountScope: string; credentialGeneration: string } | undefined => ({
      accountScope: 'account',
      credentialGeneration: 'generation',
    }),
  );
  const readLimits = vi.fn((_binding: unknown, _signal: AbortSignal): Promise<MeasurementFact[]> =>
    Promise.resolve([measurement]),
  );
  const driver = {
    ...createMockDriver(),
    contextScope: () => 'account',
    telemetry: { refreshableGroups, binding, refresh, checkedBinding, readLimits },
  };
  const service = createSessionTelemetryService(
    store,
    () => driver,
    () => (plan ? ['mock'] : []),
  );
  services.push(service);
  const request = (sessionId = randomUUID()) =>
    service.refresh(sessionId, 'actor', {
      requestId: randomUUID(),
      groups: ['limits'],
    });

  return {
    service,
    request,
    commands,
    limitStops,
    binding,
    refresh,
    subscriptions,
    snapshots,
    deadline,
    expire,
    refreshState,
    driver,
    checkedBinding,
    readLimits,
    failObserve,
  };
}

describe('Session telemetry refresh lifecycle', () => {
  it.each([false, true])(
    'settles refresh after transient terminal store pressure (native failure: %s)',
    async (nativeFailure) => {
      const f = fixture();
      let state: 'idle' | 'queued' | 'running' = 'idle';
      let idleAttempts = 0;
      f.refreshState.mockImplementation((command) => {
        if (command.state === 'idle' && ++idleAttempts === 1) {
          return Promise.reject(
            new SessionError('SESSION_STORE_BUSY', 'Controlled store pressure.'),
          );
        }

        state = command.state;

        return Promise.resolve();
      });
      if (nativeFailure) {
        f.refresh.mockRejectedValue(new Error('Controlled native observation failure.'));
      }

      await f.request();
      await vi.waitFor(() => expect(state).toBe('idle'));
      expect(idleAttempts).toBe(2);
      expect(f.refresh).toHaveBeenCalledOnce();
      const idleWrites = f.refreshState.mock.calls
        .map(([command]) => command)
        .filter((command) => command.state === 'idle');
      expect(idleWrites.every((command) => !!command.failed === nativeFailure)).toBe(true);
    },
  );
  it('stores a refreshed reading with the stops its provider finds over in it', async () => {
    const f = fixture();
    const stop = { providerId: 'mock', at: '2026-12-24T11:00:00.000Z', resetsAt: '2099-01-01' };
    f.limitStops.push(
      { ...stop, turnId: 'over', limitId: 'hour' },
      { ...stop, turnId: 'other-limit', limitId: 'week' },
      { ...stop, turnId: 'unnamed' },
      { ...stop, turnId: 'other-provider', limitId: 'hour', providerId: 'another' },
    );
    Object.assign(f.driver, {
      limitHasRoom: (limitId: string, windows: { windowId: string }[]) =>
        windows.some((window) => window.windowId === limitId),
    });
    await f.request();
    await vi.waitFor(() =>
      expect(f.commands.find((command) => command.op === 'provider-limits-observe')).toMatchObject({
        endedLimitStops: ['over'],
      }),
    );
  });
  it('retries running-state admission without repeating the native read', async () => {
    const f = fixture();
    f.refreshState.mockRejectedValueOnce(
      new SessionError('SESSION_STORE_BUSY', 'Controlled pressure.'),
    );
    await f.request();
    await vi.waitFor(() =>
      expect(f.refreshState.mock.calls.some(([command]) => command.state === 'idle')).toBe(true),
    );
    expect(f.refreshState.mock.calls.map(([command]) => command.state)).toEqual([
      'running',
      'running',
      'idle',
    ]);
    expect(f.refresh).toHaveBeenCalledOnce();
    expect(
      f.refreshState.mock.calls.every(([command]) => command.expectedGeneration === 'generation'),
    ).toBe(true);
  });

  it('bounds terminal-state retries when the store remains busy', async () => {
    const f = fixture();
    f.refresh.mockRejectedValue(new Error('Controlled source failure.'));
    f.refreshState.mockImplementation((command) =>
      command.state === 'idle'
        ? Promise.reject(new SessionError('SESSION_STORE_BUSY', 'Controlled pressure.'))
        : Promise.resolve(),
    );
    await f.request();
    await vi.waitFor(() =>
      expect(
        f.refreshState.mock.calls.filter(([command]) => command.state === 'idle'),
      ).toHaveLength(3),
    );
    await f.service.close();
    expect(f.refreshState).toHaveBeenCalledTimes(4);
    expect(f.refresh).toHaveBeenCalledOnce();
  });

  it('interrupts a pending store retry when its owner stops', async () => {
    const f = fixture();
    f.refreshState.mockRejectedValue(
      new SessionError('SESSION_STORE_BUSY', 'Controlled pressure.'),
    );
    await f.request();
    await vi.waitFor(() => expect(f.refreshState).toHaveBeenCalledOnce());
    await f.service.close();
    // The Session's state is not retried after stop (the shared read writes the account itself).
    expect(f.refreshState).toHaveBeenCalledOnce();
  });

  it('rechecks the expiry deadline when a commit lands during the previous read', async () => {
    const f = fixture();
    const sessionId = randomUUID();
    const read = deferred<number | undefined>();
    f.deadline.mockReturnValueOnce(read.promise);
    const unwatch = f.service.watch(sessionId);
    await vi.waitFor(() => expect(f.deadline).toHaveBeenCalledOnce());
    f.deadline.mockResolvedValueOnce(Date.now() - 1);
    for (const listener of f.subscriptions.get(sessionId)!) {
      listener();
    }

    read.resolve(undefined);
    await vi.waitFor(() => expect(f.expire).toHaveBeenCalledOnce(), { timeout: 3000 });
    expect(f.deadline).toHaveBeenCalledTimes(2);
    unwatch();
  });

  it('watches a Session for every viewer, not for the one that opened it first', async () => {
    const f = fixture();
    let scope: ClientRead | undefined = new ClientRead();
    f.deadline.mockImplementation(() => {
      scope = currentClientRead();

      return Promise.resolve(undefined);
    });
    const unwatch = runClientRead(scope, () => f.service.watch(randomUUID()));
    await vi.waitFor(() => expect(f.deadline).toHaveBeenCalledOnce(), { timeout: 3000 });
    expect(scope).toBeUndefined();
    unwatch();
  });

  it('retries a busy store when an already-due observation needs SSE invalidation', async () => {
    const f = fixture();
    const sessionId = randomUUID();
    f.deadline.mockResolvedValueOnce(Date.now() - 1);
    f.expire.mockRejectedValueOnce(new SessionError('SESSION_STORE_BUSY', 'Controlled pressure.'));
    const unwatch = f.service.watch(sessionId);
    await vi.waitFor(() => expect(f.expire).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(f.commands).toContainEqual({ op: 'telemetry-expire', sessionId });
    expect(f.binding).not.toHaveBeenCalled();
    expect(f.refresh).not.toHaveBeenCalled();
    unwatch();
  });

  it('recovers a busy deadline read without waiting for another Session event', async () => {
    const f = fixture();
    f.deadline
      .mockRejectedValueOnce(new SessionError('SESSION_STORE_BUSY', 'Controlled pressure.'))
      .mockResolvedValueOnce(Date.now() - 1);
    const unwatch = f.service.watch(randomUUID());
    try {
      await vi.waitFor(() => expect(f.expire).toHaveBeenCalledOnce(), { timeout: 3000 });
      expect(f.deadline).toHaveBeenCalledTimes(2);
    } finally {
      unwatch();
    }
  });

  it('retires previous account observations on a confirmed external switch without rebinding or querying limits', async () => {
    const f = fixture();
    f.binding.mockResolvedValue({
      accountScope: 'changed-account',
      credentialGeneration: 'changed-login',
    });
    await expect(f.request()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(f.commands).toContainEqual(
      expect.objectContaining({
        op: 'telemetry-retire-observations',
        nativeScope: 'account',
        observedScope: 'changed-account',
        observedGeneration: 'changed-login',
      }),
    );
    expect(f.commands.some((command) => command.op === 'telemetry-refresh-admit')).toBe(false);
    expect(f.refresh).not.toHaveBeenCalled();
  });
  it('serves concurrent snapshots without expiry writes, migration work or provider reads', async () => {
    const f = fixture();
    await f.service.snapshot(randomUUID());
    f.commands.length = 0;
    await Promise.all(Array.from({ length: 32 }, () => f.service.snapshot(randomUUID())));
    expect(f.commands).toHaveLength(64);
    expect(
      f.commands.every(
        (command) => command.op === 'telemetry' || command.op === 'telemetry-source',
      ),
    ).toBe(true);
    expect(f.refresh).not.toHaveBeenCalled();
    expect(f.binding).not.toHaveBeenCalled();
  });

  it('exposes failed migration promptly without leaking its diagnostic or waiting for shutdown', async () => {
    const f = fixture(true);
    await vi.waitFor(() => expect(f.service.migrationStatus()).toBe('failed'));
    const value = await f.service.snapshot(randomUUID());
    expect(value.migration).toEqual({ status: 'failed' });
    expect(JSON.stringify(value)).not.toContain('Private migration diagnostic');
    services.splice(services.indexOf(f.service), 1);
    await expect(f.service.close()).rejects.toThrow('Private migration diagnostic');
  });
  it('reads snapshots without native discovery, refresh or prompt dispatch', async () => {
    const f = fixture();
    await f.service.snapshot(randomUUID());
    expect(f.binding).not.toHaveBeenCalled();
    expect(f.refresh).not.toHaveBeenCalled();
    expect(f.commands.some((command) => command.op === 'telemetry-refresh-admit')).toBe(false);
  });
  it('rejects context refresh before account binding even if a future driver advertises it', async () => {
    const f = fixture(false, ['context']);
    // This scheduler has account-only affinity; advertising another group cannot
    // accidentally share native-context data across Sessions on that account.
    await expect(
      f.service.refresh(randomUUID(), 'actor', {
        requestId: randomUUID(),
        groups: ['context'],
      }),
    ).rejects.toMatchObject({ code: 'CAPABILITY_UNSUPPORTED' });
    expect(f.binding).not.toHaveBeenCalled();
    expect(f.refresh).not.toHaveBeenCalled();
  });

  it('keeps scoped limits and telemetry revision at the same committed read boundary', async () => {
    const f = fixture();
    const initial = await f.service.snapshot(randomUUID());
    const updated: Omit<TelemetrySnapshot, 'accessRevision'> = {
      ...initial,
      revision: 3,
      eventSeq: 4,
      limits: {
        status: 'available',
        freshness: 'fresh',
        refreshable: false,
        value: measurement.metric === 'limits' ? measurement.value : { windows: [] },
      },
    };
    f.snapshots.push(updated);
    f.commands.length = 0;
    const result = await f.service.snapshot(initial.sessionId);
    expect(result.limits.status).toBe('available');
    expect(result.revision).toBe(3);
    expect(result.eventSeq).toBe(4);
    expect(f.commands.filter((command) => command.op === 'telemetry')).toHaveLength(1);
  });

  it('shares one unfinished native read and retains per-request Session publications', async () => {
    const f = fixture();
    const native = deferred<MeasurementFact[]>();
    f.refresh.mockImplementation(() => native.promise);
    const first = await f.request();
    const second = await f.request();
    expect(first.requestId).not.toBe(second.requestId);
    expect(f.refresh).toHaveBeenCalledTimes(1);
    native.resolve([measurement]);
    // One verified write of the account's limits; each request's Session settles on its own.
    await vi.waitFor(() =>
      expect(
        f.refreshState.mock.calls.filter(([command]) => command.state === 'idle'),
      ).toHaveLength(2),
    );
    expect(f.commands.filter((command) => command.op === 'provider-limits-observe')).toHaveLength(
      1,
    );
    // Within the account cooldown a request joins the completed read: no new native read.
    const third = await f.request();
    expect(third.state).toBe('queued');
    await vi.waitFor(() =>
      expect(
        f.refreshState.mock.calls.filter(([command]) => command.state === 'idle'),
      ).toHaveLength(3),
    );
    expect(f.commands.filter((command) => command.op === 'provider-limits-observe')).toHaveLength(
      1,
    );
    expect(f.refresh).toHaveBeenCalledTimes(1);
  });

  it('times out a source ignoring abort and never publishes its late result', async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new Error('Controlled timeout.')), milliseconds);

      return controller.signal;
    });
    const f = fixture();
    const native = deferred<MeasurementFact[]>();
    f.refresh.mockImplementation(() => native.promise);
    await f.request();
    const signal = f.refresh.mock.calls[0]![1];
    await vi.advanceTimersByTimeAsync(10000);
    expect(signal.aborted).toBe(true);
    await vi.waitFor(() =>
      expect(
        f.commands.some((command) => command.op === 'telemetry-refresh-state' && command.failed),
      ).toBe(true),
    );
    native.resolve([measurement]);
    await Promise.resolve();
    await Promise.resolve();
    expect(f.commands.some((command) => command.op === 'provider-limits-observe')).toBe(false);
  });

  it('does no native work or refresh journal writes for open streams and unsubscribes the last viewer', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const sessionId = randomUUID();
    const stops = Array.from({ length: 32 }, () => f.service.watch(sessionId));
    await vi.advanceTimersByTimeAsync(90000);
    expect(f.binding).not.toHaveBeenCalled();
    expect(f.refresh).not.toHaveBeenCalled();
    for (const stop of stops) {
      stop();
    }

    expect(f.subscriptions.get(sessionId)?.size).toBe(0);
    expect(f.commands.some((command) => command.op === 'telemetry-refresh-admit')).toBe(false);
    await vi.advanceTimersByTimeAsync(90000);
    expect(f.binding).not.toHaveBeenCalled();
  });

  it('fences a changed account generation before publishing the refreshed observation', async () => {
    const f = fixture();
    f.refresh.mockImplementation(() => {
      f.binding.mockResolvedValue({
        accountScope: 'account',
        credentialGeneration: 'new-generation',
      });

      return Promise.resolve([measurement]);
    });
    await f.request();
    await vi.waitFor(() =>
      expect(
        f.commands.some((command) => command.op === 'telemetry-refresh-state' && command.failed),
      ).toBe(true),
    );
    expect(f.commands.some((command) => command.op === 'provider-limits-observe')).toBe(false);
  });

  it('keeps the account cooldown when credentials rotate and accepts the request without a read', async () => {
    const f = fixture();
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    await f.request();
    await vi.waitFor(() =>
      expect(f.commands).toContainEqual(
        expect.objectContaining({ op: 'telemetry-refresh-state', state: 'idle' }),
      ),
    );
    f.binding.mockResolvedValue({
      accountScope: 'account',
      credentialGeneration: 'renewed',
    });
    f.refreshState.mockClear();
    // The Session sees the account's shared limits as they are: admitted, settled, never failed.
    await expect(f.request()).resolves.toMatchObject({ state: 'queued' });
    await vi.waitFor(() =>
      expect(f.refreshState.mock.calls.map(([command]) => command)).toEqual([
        expect.objectContaining({ state: 'idle', expectedGeneration: 'renewed' }),
      ]),
    );
    expect(f.refreshState.mock.calls[0]![0].failed).toBeUndefined();
    expect(f.refresh).toHaveBeenCalledOnce();
    now += 30_000;
    await f.request();
    expect(f.refresh).toHaveBeenCalledTimes(2);
  });

  it('signals the cooldown instead of sharing a failed read of the account', async () => {
    const f = fixture();
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    f.refresh.mockRejectedValue(new Error('Controlled native failure.'));
    await f.request();
    await vi.waitFor(() =>
      expect(f.refreshState.mock.calls.some(([command]) => command.failed)).toBe(true),
    );
    now += 10_000;
    await expect(f.request()).rejects.toMatchObject({ retryAfterSeconds: 20 });
    // Nor after a credential renewal: there is no successful account state to show.
    f.binding.mockResolvedValue({ accountScope: 'account', credentialGeneration: 'renewed' });
    await expect(f.request()).rejects.toMatchObject({ retryAfterSeconds: 20 });
    expect(f.refresh).toHaveBeenCalledOnce();
  });

  it('stamps a refresh observation when the read is requested, not when it completes', async () => {
    const f = fixture();
    const native = deferred<MeasurementFact[]>();
    let requestedAt = '';
    f.refresh.mockImplementation(() => {
      requestedAt = new Date().toISOString();

      return native.promise;
    });
    await f.request();
    await vi.waitFor(() => expect(requestedAt).not.toBe(''));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const completedAt = new Date().toISOString();
    native.resolve([measurement]);
    await vi.waitFor(() =>
      expect(f.commands.some((command) => command.op === 'provider-limits-observe')).toBe(true),
    );
    const published = f.commands.find((command) => command.op === 'provider-limits-observe');
    expect(published?.op === 'provider-limits-observe' && published.observedAt).toBeTruthy();
    if (published?.op === 'provider-limits-observe') {
      expect(published.observedAt <= requestedAt).toBe(true);
      expect(published.observedAt < completedAt).toBe(true);
    }
  });

  it('rejects a generation change before durable admission without starting a native read', async () => {
    const f = fixture();
    f.binding.mockResolvedValueOnce({
      accountScope: 'account',
      credentialGeneration: 'generation',
    });
    f.binding.mockResolvedValue({
      accountScope: 'account',
      credentialGeneration: 'new-generation',
    });
    await expect(f.request()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(f.commands.some((command) => command.op === 'telemetry-refresh-admit')).toBe(false);
    expect(f.refresh).not.toHaveBeenCalled();
  });

  it('rechecks the generation when a completed native read waits to publish', async () => {
    const f = fixture();
    let generation = 'generation';
    let calls = 0;
    f.binding.mockImplementation(() => {
      const result = { accountScope: 'account', credentialGeneration: generation };
      // Rotate after admission, before the read's one verification before publication.
      if (++calls === 2) {
        generation = 'new-generation';
      }

      return Promise.resolve(result);
    });
    await f.request();
    await vi.waitFor(() =>
      expect(
        f.commands.some((command) => command.op === 'telemetry-refresh-state' && command.failed),
      ).toBe(true),
    );
    expect(f.refresh).toHaveBeenCalledTimes(1);
    expect(f.commands.some((command) => command.op === 'provider-limits-observe')).toBe(false);
  });

  it('bounds binding discovery before admitting more native reads', async () => {
    const f = fixture();
    const binding = deferred<{ accountScope: string; credentialGeneration: string }>();
    f.binding.mockImplementation(() => binding.promise);
    const started = Array.from({ length: 64 }, () => f.request().catch((error: unknown) => error));
    await vi.waitFor(() => expect(f.binding).toHaveBeenCalledTimes(64));
    await expect(f.request()).rejects.toBeInstanceOf(TelemetryRateLimited);
    expect(f.binding).toHaveBeenCalledTimes(64);
    await f.service.close();
    await Promise.all(started);
    expect(f.refresh).not.toHaveBeenCalled();
  });

  it('replays an accepted receipt while the new-request budget is exhausted', async () => {
    const f = fixture();
    const sessionId = randomUUID();
    const input = { requestId: randomUUID(), groups: ['limits' as const] };
    const receipt = await f.service.refresh(sessionId, 'actor', input);
    await vi.waitFor(() =>
      expect(f.commands.some((command) => command.op === 'provider-limits-observe')).toBe(true),
    );
    f.binding.mockClear();
    const blocked = deferred<{ accountScope: string; credentialGeneration: string }>();
    f.binding.mockReturnValue(blocked.promise);
    const pending = Array.from({ length: 64 }, () => f.request().catch((error: unknown) => error));
    await vi.waitFor(() => expect(f.binding).toHaveBeenCalledTimes(64));
    await expect(f.request()).rejects.toBeInstanceOf(TelemetryRateLimited);
    await expect(f.service.refresh(sessionId, 'actor', input)).resolves.toEqual(receipt);
    await f.service.close();
    await Promise.all(pending);
  });
});

describe('automatic account limits refresh', () => {
  const due = (): LimitsRefreshPlan => ({ eligible: true, active: true, windows: [] });
  const ops = (f: ReturnType<typeof fixture>, op: StoreCommand['op']) =>
    f.commands.filter((command) => command.op === op);
  function begin(plan: () => LimitsRefreshPlan = due) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

    return fixture(false, ['limits'], plan);
  }

  async function started(plan: () => LimitsRefreshPlan = due) {
    const f = begin(plan);
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);

    return f;
  }

  it('reads with the checked binding, inspects once and publishes a full snapshot', async () => {
    const f = await started();
    expect(f.readLimits).toHaveBeenCalledOnce();
    expect(f.readLimits.mock.calls[0]![0]).toEqual({
      accountScope: 'account',
      credentialGeneration: 'generation',
    });
    // Exactly one full inspection of the account, before publication; no explicit refresh path.
    expect(f.binding).toHaveBeenCalledOnce();
    expect(f.refresh).not.toHaveBeenCalled();
    expect(ops(f, 'provider-limits-observe')).toEqual([
      {
        op: 'provider-limits-observe',
        providerId: 'mock',
        account: 'account',
        measurements: [measurement],
        observedAt: new Date(Date.now()).toISOString(),
      },
    ]);
    // No Session is involved: no refresh state, no per-Session observation.
    expect(f.refreshState).not.toHaveBeenCalled();
    // Open telemetry views are passed to the plan (the active cadence).
    const unwatch = f.service.watch('viewed-session');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ops(f, 'provider-limits-plan').at(-1)).toMatchObject({ watched: ['viewed-session'] });
    unwatch();
  });

  it('is not a part of the picker read that woke it up', async () => {
    const plan = vi.fn(() => currentClientRead());
    const f = begin(() => {
      plan();

      return { eligible: false, active: false, windows: [] };
    });
    // The fake timers run a callback without the scope of who set it, which real ones keep.
    const fake = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((run: () => void, ms?: number) =>
      fake(AsyncLocalStorage.bind(run), ms),
    );
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);
    plan.mockClear();

    await runClientRead(new ClientRead(), () => f.service.providerLimits({ viewer: true }));
    // The plan it asked for, and the one after that.
    await vi.advanceTimersByTimeAsync(61_000);
    expect(plan.mock.results.map(({ value }) => value as unknown)).toEqual([undefined, undefined]);
  });

  it('makes the account of an open agent picker eligible at the active cadence until it closes', async () => {
    // No Session could show the account: only the picker makes it eligible.
    const f = await started(() => ({ eligible: false, active: false, windows: [] }));
    // A caller who cannot see the values is no viewer.
    await f.service.providerLimits({ viewer: false });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(f.readLimits).not.toHaveBeenCalled();

    // Opening the picker plans again at once; the read itself is never synchronous.
    await f.service.providerLimits({ viewer: true });
    expect(f.readLimits).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(f.readLimits).toHaveBeenCalledOnce();
    // While it stays open (renewed reads, also within the cooldown) the active cadence holds: one
    // read per 5 minutes, never one per picker read.
    for (let minute = 0; minute < 5; minute++) {
      await f.service.providerLimits({ viewer: true });
      await vi.advanceTimersByTimeAsync(60_000);
    }

    expect(f.readLimits).toHaveBeenCalledTimes(2);
    // Closed: its lease ends on its own and the store's rules apply again (not eligible).
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(f.readLimits).toHaveBeenCalledTimes(2);
  });

  it('reads nothing when no Session could show the account', async () => {
    const f = await started(() => ({ eligible: false, active: false, windows: [] }));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(ops(f, 'provider-limits-plan').length).toBeGreaterThan(10);
    expect(f.readLimits).not.toHaveBeenCalled();
    expect(f.binding).not.toHaveBeenCalled();
  });

  it('marks the account failed, keeps its data and backs off when the read fails', async () => {
    const f = begin();
    f.readLimits.mockRejectedValue(new Error('Controlled native failure.'));
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);
    expect(ops(f, 'provider-limits-failed')).toEqual([
      { op: 'provider-limits-failed', providerId: 'mock', account: 'account' },
    ]);
    expect(ops(f, 'provider-limits-observe')).toEqual([]);
    await vi.advanceTimersByTimeAsync(58_000);
    expect(f.readLimits).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(f.readLimits).toHaveBeenCalledTimes(2);
  });

  it('treats no reading now as neither an observation nor a failure', async () => {
    const f = begin();
    f.readLimits.mockRejectedValue(new ProviderObservationUnavailable());
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);
    expect(f.readLimits).toHaveBeenCalledOnce();
    expect(ops(f, 'provider-limits-failed')).toEqual([]);
    expect(ops(f, 'provider-limits-observe')).toEqual([]);
    // Next attempt one cadence interval later (active: 5 minutes).
    await vi.advanceTimersByTimeAsync(4 * 60_000 + 58_000);
    expect(f.readLimits).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(f.readLimits).toHaveBeenCalledTimes(2);
  });

  it('joins an explicit refresh of the account instead of reading it again', async () => {
    const f = begin();
    const read = deferred<MeasurementFact[]>();
    f.refresh.mockReturnValueOnce(read.promise);
    await f.request();
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);
    read.resolve([measurement]);
    await vi.advanceTimersByTimeAsync(0);
    // One shared read, verified and written once; the scheduler starts no second read, and none
    // within the account cooldown either.
    expect(f.refresh).toHaveBeenCalledOnce();
    expect(f.readLimits).not.toHaveBeenCalled();
    expect(ops(f, 'provider-limits-observe')).toHaveLength(1);
    expect(f.binding).toHaveBeenCalledTimes(3); // Admission (2) and the one verification.
  });

  it('fails the shared refresh for every joiner when the login changes before publication', async () => {
    const f = begin();
    const read = deferred<MeasurementFact[]>();
    f.refresh.mockReturnValueOnce(read.promise);
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS - 1_000);
    await f.request();
    // The scheduler joins the explicit refresh's read.
    await vi.advanceTimersByTimeAsync(1_000);
    f.binding.mockResolvedValue({ accountScope: 'account', credentialGeneration: 'renewed' });
    read.resolve([measurement]);
    await vi.advanceTimersByTimeAsync(0);
    // Nothing is written; the explicit refresh failed; the automatic one is not a failure.
    expect(ops(f, 'provider-limits-observe')).toEqual([]);
    expect(f.refreshState.mock.calls.some(([command]) => command.failed)).toBe(true);
    expect(ops(f, 'provider-limits-failed')).toEqual([]);
    // Not a success for the cooldown: a request within it gets no shared state.
    f.binding.mockResolvedValue({ accountScope: 'account', credentialGeneration: 'generation' });
    await expect(f.request()).rejects.toBeInstanceOf(TelemetryRateLimited);
    expect(f.readLimits).not.toHaveBeenCalled();
  });

  it('fails the shared refresh when its write fails', async () => {
    const f = begin();
    f.failObserve.value = true;
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);
    expect(f.readLimits).toHaveBeenCalledOnce();
    expect(ops(f, 'provider-limits-failed')).toHaveLength(1);
    await expect(f.request()).rejects.toBeInstanceOf(TelemetryRateLimited);
    expect(f.refresh).not.toHaveBeenCalled();
  });

  it('defers a switched account and publishes nothing after a credential change', async () => {
    const f = begin();
    f.checkedBinding.mockReturnValue({ accountScope: 'other', credentialGeneration: 'generation' });
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);
    // No inspection and no read for an account other than the planned one.
    expect(f.readLimits).not.toHaveBeenCalled();
    expect(f.binding).not.toHaveBeenCalled();
    // Deferred by one interval, not retried every cooldown.
    f.checkedBinding.mockReturnValue({
      accountScope: 'account',
      credentialGeneration: 'generation',
    });
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(f.readLimits).not.toHaveBeenCalled();
    // A renewed login found by the one inspection before publication fences the result: nothing
    // is written and nothing is marked failed.
    f.binding.mockResolvedValue({ accountScope: 'account', credentialGeneration: 'renewed' });
    await vi.advanceTimersByTimeAsync(62_000);
    expect(f.readLimits).toHaveBeenCalledOnce();
    expect(f.binding).toHaveBeenCalledOnce();
    expect(ops(f, 'provider-limits-observe')).toEqual([]);
    expect(ops(f, 'provider-limits-failed')).toEqual([]);
  });

  it('cancels its in-flight read when the Runtime stops', async () => {
    const f = begin();
    let aborted = false;
    f.readLimits.mockImplementationOnce(
      (_binding, signal) =>
        new Promise<MeasurementFact[]>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('Aborted read.'));
          });
        }),
    );
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS);
    expect(f.readLimits).toHaveBeenCalledOnce();
    await f.service.close();
    expect(aborted).toBe(true);
    expect(ops(f, 'provider-limits-observe')).toEqual([]);
    expect(ops(f, 'provider-limits-failed')).toEqual([]);
  });

  it('starts no read while the driver cannot read its limits', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const f = fixture(false, [], due);
    await vi.advanceTimersByTimeAsync(LIMITS_REFRESH_START_DELAY_MS + 10 * 60_000);
    expect(ops(f, 'provider-limits-plan')).toEqual([]);
    expect(f.readLimits).not.toHaveBeenCalled();
  });
});

describe('account limits without a Session', () => {
  it('reads the current account of each enabled provider from the store only', async () => {
    const commands: StoreCommand[] = [];
    const reading = {
      status: 'available',
      freshness: 'stale',
      observedAt: '2026-12-05T12:00:00.000Z',
      staleAt: '2026-12-05T12:05:00.000Z',
      source: 'provider-reported',
      refreshable: false,
      reason: 'REFRESH_FAILED',
      value: { windows: [{ windowId: 'five', scope: 'account', unit: 'percent', used: '40' }] },
    } as const;
    const store = {
      call<T>(command: StoreCommand): Promise<T> {
        commands.push(command);

        return Promise.resolve(
          (command.op === 'telemetry-migrate'
            ? { done: true }
            : command.op === 'provider-limits-read'
              ? [
                  {
                    reading,
                    allowed: { at: '2026-12-05T12:00:00.000Z', until: '2026-12-05T17:00:00.000Z' },
                  },
                  undefined,
                  { reading: { ...unavailable } },
                ]
              : undefined) as T,
        );
      },
      subscribe: () => () => undefined,
      close: () => Promise.resolve(),
      abandon: () => Promise.resolve(),
      readMetrics: () => ({ rows: 0, contentBytes: 0 }),
    } satisfies SessionStore;
    const binding = vi.fn();
    const readLimits = vi.fn();
    const refresh = vi.fn();
    const telemetry = { refreshableGroups: ['limits'] as const, binding, refresh, readLimits };
    const drivers = {
      claude: {
        ...createMockDriver(),
        telemetryGroups: ['usage', 'limits'] as const,
        telemetry,
        contextScope: () => 'account-a',
      },
      // Checked, but never ran: no account now.
      codex: {
        ...createMockDriver(),
        telemetryGroups: ['usage', 'limits'] as const,
        telemetry,
        contextScope: () => '',
      },
      // Declares no limits (an Antigravity CLI without the usage command).
      antigravity: {
        ...createMockDriver(),
        telemetryGroups: ['usage'] as const,
        contextScope: () => 'account-g',
      },
    };
    const service = createSessionTelemetryService(
      store,
      (id) => drivers[id as keyof typeof drivers],
      () => Object.keys(drivers),
    );
    services.push(service);
    await expect(service.providerLimits()).resolves.toEqual([
      {
        providerId: 'claude',
        limits: reading,
        allowed: { at: '2026-12-05T12:00:00.000Z', until: '2026-12-05T17:00:00.000Z' },
      },
      { providerId: 'codex', limits: { ...unavailable } },
      { providerId: 'antigravity', limits: { ...unavailable, reason: 'NOT_SUPPORTED' } },
    ]);
    expect(commands.filter((command) => command.op === 'provider-limits-read')).toEqual([
      {
        op: 'provider-limits-read',
        accounts: [
          { providerId: 'claude', account: 'account-a' },
          { providerId: 'codex', account: undefined },
          // Read whatever the provider can read now: a stored reading stays visible.
          { providerId: 'antigravity', account: 'account-g' },
        ],
      },
    ]);
    // No provider is asked, nothing is planned or written for the read.
    expect(binding).not.toHaveBeenCalled();
    expect(readLimits).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(commands.map((command) => command.op)).not.toContain('provider-limits-plan');
  });

  it.each([
    ['an answer outside the contract stopped the read', ['usage', 'limits'] as const],
    ['the CLI is known to lack the usage command', ['usage'] as const],
  ])('shows a Session and the picker the same stored reading when %s', async (_name, groups) => {
    const stale: TelemetrySnapshot['limits'] = {
      status: 'available',
      freshness: 'stale',
      observedAt: '2026-12-05T12:00:00.000Z',
      staleAt: '2026-12-05T12:05:00.000Z',
      source: 'provider-reported',
      refreshable: false,
      reason: 'REFRESH_FAILED',
      value: {
        windows: [{ windowId: 'g5', scope: 'model', modelGroup: 'G', unit: 'percent', used: '3' }],
      },
    };
    let stored: TelemetrySnapshot['limits'] = structuredClone(stale);
    const store = {
      call<T>(command: StoreCommand): Promise<T> {
        const result =
          command.op === 'telemetry-migrate'
            ? { done: true }
            : command.op === 'telemetry-source'
              ? { providerId: 'antigravity' }
              : command.op === 'provider-limits-read'
                ? [{ reading: structuredClone(stored) }]
                : command.op === 'telemetry'
                  ? {
                      sessionId: command.sessionId,
                      revision: 0,
                      eventSeq: 0,
                      usage: { session: { ...unavailable } },
                      cost: { session: { ...unavailable } },
                      limits: structuredClone(stored),
                      context: { ...unavailable },
                      refresh: { state: 'idle', groups: [] },
                    }
                  : undefined;

        return Promise.resolve(result as T);
      },
      subscribe: () => () => undefined,
      close: () => Promise.resolve(),
      abandon: () => Promise.resolve(),
      readMetrics: () => ({ rows: 0, contentBytes: 0 }),
    } satisfies SessionStore;
    const driver = {
      ...createMockDriver(),
      telemetryGroups: groups,
      // The read stopped: nothing is refreshable.
      telemetry: { refreshableGroups: [] as const, binding: vi.fn(), refresh: vi.fn() },
      contextScope: () => 'account-g',
    };
    const service = createSessionTelemetryService(
      store,
      () => driver,
      () => ['antigravity'],
    );
    services.push(service);
    const session = async () => (await service.snapshot('session')).limits;
    const picker = async () => (await service.providerLimits())[0]!.limits;
    expect(await session()).toEqual(stale);
    expect(await picker()).toEqual(stale);
    // Without a stored reading both explain it the same way.
    stored = { ...unavailable };
    expect(await picker()).toEqual(await session());
  });
});
