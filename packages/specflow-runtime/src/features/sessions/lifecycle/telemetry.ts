import { setTimeout as delay } from 'node:timers/promises';
import type {
  ProviderLimits,
  RefreshTelemetry,
  RefreshTelemetryReceipt,
  TelemetryGroup,
  TelemetryLimitsUsage,
  TelemetryReading,
  TelemetrySnapshot,
} from '@nevo/specflow-contracts/sessions';
import { runSharedWork } from '@nevo/specflow-engine';
import type { SessionStore } from '../persistence/store';
import {
  ProviderObservationUnavailable,
  type ProviderTelemetry,
  type ProviderTelemetryBinding,
  type SessionDriver,
} from '../providers/driver';
import { validateDriverFact } from '../providers/facts';
import { SessionError } from '../errors';
import type {
  AccountLimitsReading,
  MeasurementFact,
  StoredAccountLimits,
} from '../persistence/protocol';
import { limitStopsWithRoom } from './limit-stops';
import {
  createLimitsRefreshScheduler,
  LIMITS_PICKER_LEASE_MS,
  type LimitsReadOutcome,
  type LimitsRefreshPlan,
} from './limits-refresh';

const REFRESH_INTERVAL_MS = 30000;
const REFRESH_TIMEOUT_MS = 10000;
const MAX_BINDINGS = 64;
const MAX_WATCHES = 32;
const MAX_REFRESH_REQUESTS = 64;
const EXPIRY_COALESCE_MS = 500;
const STORE_BUSY_RETRY_MS = 250;
const MAX_STORE_BUSY_ATTEMPTS = 3;

/** The binding changed between a read and its publication: nothing is written. */
class BindingChanged extends Error {
  constructor() {
    super('Telemetry account binding changed before publication.');
    this.name = 'BindingChanged';
  }
}

export class TelemetryRateLimited extends Error {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super('Telemetry refresh is rate limited.');
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * The one reason projection of the Session and picker reads: an unavailable reading of a group the
 * driver declares it never reports is `NOT_SUPPORTED`, of one it reports `NOT_OBSERVED`. A stored
 * reading (also stale or `REFRESH_FAILED`) is never replaced by it.
 */
function explainUnobserved<R extends Pick<TelemetryReading<unknown>, 'status' | 'reason'>>(
  driver: SessionDriver | undefined,
  group: TelemetryGroup,
  reading: R,
): R {
  if (
    driver?.telemetryGroups &&
    reading.status === 'unavailable' &&
    (reading.reason === 'NOT_SUPPORTED' || reading.reason === 'NOT_OBSERVED')
  ) {
    reading.reason = driver.telemetryGroups.includes(group) ? 'NOT_OBSERVED' : 'NOT_SUPPORTED';
  }

  return reading;
}

/** Read-only provider refresh and materialized reads; never dispatches a Turn. */
export function createSessionTelemetryService(
  store: SessionStore,
  driverFor: (providerId: string) => SessionDriver | undefined,
  /** The providers whose account limits are refreshed automatically (none by default). */
  providers: () => readonly string[] = () => [],
) {
  interface Source {
    providerId: string;
    nativeScope?: string;
    observationFence?: { scope: string; generation: string };
  }
  interface Job {
    at: number;
    promise: Promise<MeasurementFact[]>;
    controller: AbortController;
    running: boolean;
    /** The read settled without an observation: there is nothing to share from it. */
    failed?: boolean;
    observedAt?: string;
    accountKey: string;
    generation: string;
  }
  const jobs = new Map<string, Job>();
  const completions = new Set<Promise<void>>();
  let admissions = Promise.resolve();
  let queued = 0;
  let requests = 0;
  const watches = new Map<
    string,
    {
      consumers: number;
      expiry?: ReturnType<typeof setTimeout>;
      pending: boolean;
      dirty: boolean;
      unsubscribe: () => void;
    }
  >();
  const shutdown = new AbortController();
  /**
   * Open agent pickers: when each provider's picker lease ends. An authorized limits read renews
   * the lease of every provider it shows; at most one entry per enabled provider, kept in memory.
   */
  const pickerLeases = new Map<string, number>();
  let stopped = false;
  let migrationStatus: 'running' | 'completed' | 'failed' = 'running';
  const migration = (async () => {
    while (!stopped) {
      try {
        if ((await store.call<{ done: boolean }>({ op: 'telemetry-migrate' })).done) {
          migrationStatus = 'completed';

          return;
        }

        await delay(0, undefined, { signal: shutdown.signal });
      } catch (error) {
        if (stopped) {
          return;
        }

        if (!(error instanceof SessionError) || error.code !== 'SESSION_STORE_BUSY') {
          throw error;
        }

        await delay(100, undefined, { signal: shutdown.signal });
      }
    }
  })();
  // Failures are visible during normal operation, not only at close(). Never
  // publish raw SQLite errors or private filesystem paths in this diagnostic.
  void migration.catch(() => {
    migrationStatus = 'failed';
  });

  const source = (sessionId: string) => store.call<Source>({ op: 'telemetry-source', sessionId });

  async function snapshot(sessionId: string): Promise<Omit<TelemetrySnapshot, 'accessRevision'>> {
    const info = await source(sessionId);
    const driver = driverFor(info.providerId);
    const result = await store.call<Omit<TelemetrySnapshot, 'accessRevision'>>({
      op: 'telemetry',
      sessionId,
      expectedScope: driver?.contextScope?.(),
    });
    for (const group of ['cost', 'usage', 'context', 'limits'] as const) {
      const readings =
        group === 'usage' || group === 'cost'
          ? [result[group].session, result[group].turn?.reading]
          : [result[group]];
      for (const reading of readings) {
        if (reading) {
          explainUnobserved(driver, group, reading);
        }
      }
    }

    const supported =
      driver?.describe().readiness === 'ready' ? (driver.telemetry?.refreshableGroups ?? []) : [];
    result.limits.refreshable = supported.includes('limits');
    result.context.refreshable = false;

    return { ...result, migration: { status: migrationStatus } };
  }

  /**
   * The shared account limits of each enabled provider's current account, without a Session (the
   * agent picker): the reading a Session of that account shows, under the same freshness and
   * failure rules, never refreshable from here. It reads the store only: no provider is asked
   * (the current account is the one of the provider's last check), and reading is no viewer of
   * the automatic refresh. Authorization is the caller's.
   */
  async function providerLimits(
    options: { viewer?: boolean } = {},
  ): Promise<ProviderLimits['items']> {
    if (options.viewer && !stopped) {
      const now = Date.now();
      let opened = false;
      for (const providerId of providers()) {
        opened ||= (pickerLeases.get(providerId) ?? 0) <= now;
        pickerLeases.set(providerId, now + LIMITS_PICKER_LEASE_MS);
      }

      if (opened) {
        // A newly open picker: its accounts may be due now. The timer goes on after this read.
        runSharedWork(() => scheduler.wake());
      }
    }

    const accounts = providers().map((providerId) => {
      // An empty scope: the provider has no checked account now. As the Session read, the stored
      // account reading is projected whatever the provider can read now.
      const account = driverFor(providerId)?.contextScope?.();

      return { providerId, account: account === '' ? undefined : account };
    });
    const stored = await store.call<(StoredAccountLimits | undefined)[]>({
      op: 'provider-limits-read',
      accounts,
    });

    return accounts.map(({ providerId }, index) => {
      const allowed = stored[index]?.allowed;
      const limits: TelemetryReading<TelemetryLimitsUsage> = stored[index]?.reading ?? {
        status: 'unavailable',
        freshness: 'unknown',
        reason: 'NOT_OBSERVED',
        refreshable: false,
      };

      return {
        providerId,
        limits: explainUnobserved(driverFor(providerId), 'limits', limits),
        ...(allowed ? { allowed } : {}),
      };
    });
  }

  async function within<T>(run: () => Promise<T>, signal: AbortSignal): Promise<T> {
    signal.throwIfAborted();
    let rejectAbort!: (error: unknown) => void;
    const aborted = new Promise<never>((_resolve, reject) => {
      rejectAbort = reject;
    });
    const cancel = () => rejectAbort(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      return await Promise.race([run(), aborted]);
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }

  async function serialize<T>(action: () => Promise<T>): Promise<T> {
    if (queued >= 64) {
      throw new TelemetryRateLimited(1);
    }

    queued++;
    const before = admissions;
    let release!: () => void;
    admissions = new Promise<void>((resolve) => {
      release = resolve;
    });
    await before;
    try {
      return await action();
    } finally {
      queued--;
      release();
    }
  }

  /** Forgets settled reads whose cooldown is over. */
  function pruneJobs(now: number) {
    for (const [cachedKey, previous] of jobs) {
      if (!previous.running && previous.at + REFRESH_INTERVAL_MS <= now) {
        jobs.delete(cachedKey);
      }
    }
  }

  /**
   * Starts the one shared refresh of a binding; explicit and automatic refreshes join it. It
   * succeeds only once its observation is verified and persisted: `read` performs the native
   * read, then one full inspection (`provider.binding`) confirms the binding, and the account's
   * shared limits are written. A changed binding ({@link BindingChanged}) or a failed write fails
   * it for every joiner and for the account cooldown.
   */
  function startRead(
    key: string,
    accountKey: string,
    providerId: string,
    binding: ProviderTelemetryBinding,
    provider: ProviderTelemetry,
    groups: readonly TelemetryGroup[],
    controller: AbortController,
    signal: AbortSignal,
    read: () => Promise<MeasurementFact[]>,
  ): Job {
    const created: Job = {
      at: Date.now(),
      controller,
      running: true,
      promise: Promise.resolve([]),
      accountKey,
      generation: binding.credentialGeneration,
    };
    created.promise = within(async () => {
      // Stamped when the read is requested, never when it completes or is written: providers
      // report no observation time, and a slow read must not overwrite a native event that
      // arrived while it was in flight.
      const requestedAt = new Date().toISOString();
      const measurements = await read();
      signal.throwIfAborted();
      for (const measurement of measurements) {
        validateDriverFact(measurement);
        if (!groups.includes(measurement.metric)) {
          throw new SessionError('SESSION_INPUT_INVALID', 'Unexpected telemetry group.');
        }
      }

      if (!groups.every((group) => measurements.some((item) => item.metric === group))) {
        throw new SessionError(
          'PROVIDER_UNAVAILABLE',
          'Requested telemetry observation is unavailable.',
        );
      }

      await serialize(async () => {
        if (stopped) {
          throw new SessionError('SESSION_STORE_UNAVAILABLE', 'Session Runtime is stopping.');
        }

        if (!sameBinding(await within(() => provider.binding(signal), signal), binding)) {
          throw new BindingChanged();
        }

        const endedLimitStops = await limitStopsWithRoom(
          store,
          providerId,
          driverFor(providerId),
          measurements,
        );
        await store.call({
          op: 'provider-limits-observe',
          providerId,
          account: binding.accountScope,
          measurements,
          observedAt: requestedAt,
          ...(endedLimitStops.length ? { endedLimitStops } : {}),
        });
      });
      created.observedAt = requestedAt;

      return measurements;
    }, signal)
      .catch((error: unknown) => {
        created.failed = true;

        throw error;
      })
      .finally(() => {
        created.running = false;
      });
    void created.promise.catch(() => undefined);
    jobs.set(key, created);

    return created;
  }

  /** Whether `current` is still the binding a read was fenced with. */
  function sameBinding(current: ProviderTelemetryBinding, binding: ProviderTelemetryBinding) {
    return (
      current.accountScope === binding.accountScope &&
      current.credentialGeneration === binding.credentialGeneration
    );
  }

  /**
   * One automatic read of an account's limits (the scheduler's). It is fenced by the provider's
   * last checked binding, read without an inspection, and verified by exactly one full inspection
   * of the account, before publication. It joins a running read of the same binding and starts
   * none within the account's cooldown. Its result is a full snapshot of the shared account
   * limits; a failure marks the account's stale reading `REFRESH_FAILED`.
   */
  async function refreshAccount(providerId: string, account: string): Promise<LimitsReadOutcome> {
    const driver = driverFor(providerId);
    const provider = driver?.telemetry;
    const readLimits = provider?.readLimits?.bind(provider);
    const binding = provider?.checkedBinding?.();
    if (
      stopped ||
      !provider ||
      !readLimits ||
      !provider.refreshableGroups.includes('limits') ||
      driver?.describe().readiness !== 'ready'
    ) {
      return 'skipped';
    }

    if (binding?.accountScope !== account) {
      return 'deferred'; // The account changed: the next plan reads the current one.
    }

    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      shutdown.signal,
      AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    ]);
    const key = JSON.stringify([providerId, binding.accountScope, binding.credentialGeneration]);
    const accountKey = JSON.stringify([providerId, binding.accountScope]);
    let read: { job: Job; joined: boolean } | undefined;
    try {
      read = await serialize((): Promise<{ job: Job; joined: boolean } | undefined> => {
        const now = Date.now();
        pruneJobs(now);
        const existing = jobs.get(key);
        if (existing?.running) {
          return Promise.resolve({ job: existing, joined: true });
        }

        const values = [...jobs.values()];
        if (
          values.some(
            (job) => job.accountKey === accountKey && job.at + REFRESH_INTERVAL_MS > now,
          ) ||
          values.filter((job) => job.running).length >= 8 ||
          jobs.size >= MAX_BINDINGS
        ) {
          return Promise.resolve(undefined); // Within the account cooldown, or at capacity.
        }

        return Promise.resolve({
          job: startRead(
            key,
            accountKey,
            providerId,
            binding,
            provider,
            ['limits'],
            controller,
            signal,
            () => readLimits(binding, signal),
          ),
          joined: false,
        });
      });
    } catch {
      return 'skipped'; // The admission queue is full: the next plan asks again.
    }

    if (!read) {
      return 'skipped';
    }

    const { job, joined } = read;
    try {
      await job.promise;

      return 'observed'; // Verified and persisted, whichever refresh started it.
    } catch (error) {
      if (stopped || error instanceof BindingChanged) {
        // A renewed login (or another account) writes nothing and fails nothing: the next plan
        // reads with the renewed check.
        return 'skipped';
      }

      if (error instanceof ProviderObservationUnavailable) {
        return 'deferred'; // No reading now: not a failure, the last observation stays.
      }

      if (!joined) {
        await retryStoreBusy(
          () => store.call({ op: 'provider-limits-failed', providerId, account }),
          () => !stopped,
        ).catch(() => undefined);
      }

      return 'failed';
    }
  }

  /**
   * The provider's own answer about its current account's limits for the owner's check: read now, by
   * the same read as the automatic refresh, or the one of the account's cooldown. It is stored, and
   * ends the stops it shows to be over, before this returns. `undefined`: no answer.
   */
  async function readAccountLimits(
    providerId: string,
  ): Promise<(AccountLimitsReading & { readonly observedAt: string }) | undefined> {
    const account = driverFor(providerId)?.contextScope?.();
    if (!account) {
      return undefined;
    }

    await refreshAccount(providerId, account);
    const accountKey = JSON.stringify([providerId, account]);
    const job = [...jobs.values()]
      .filter((entry) => entry.accountKey === accountKey && entry.observedAt !== undefined)
      .sort((left, right) => right.at - left.at)[0];
    if (job?.observedAt === undefined) {
      return undefined;
    }

    const value = (await job.promise).find((entry) => entry.metric === 'limits')?.value;

    return value && { ...value, observedAt: job.observedAt };
  }

  const scheduler = createLimitsRefreshScheduler({
    accounts: () =>
      providers().flatMap((providerId) => {
        const driver = driverFor(providerId);
        const account = driver?.contextScope?.();

        return driver?.telemetry?.readLimits &&
          driver.telemetry.refreshableGroups.includes('limits') &&
          driver.describe().readiness === 'ready' &&
          account
          ? [{ providerId, account }]
          : [];
      }),
    plan: async (providerId, account) => {
      const plan = await store.call<LimitsRefreshPlan>({
        op: 'provider-limits-plan',
        providerId,
        account,
        // An open telemetry view of a Session makes its account's cadence the active one.
        watched: [...watches.keys()],
      });
      // An open agent picker makes the provider's current account eligible, at the active cadence,
      // even without a Session; once its lease ends the store's own rules apply again.
      const leased = (pickerLeases.get(providerId) ?? 0) > Date.now();

      return leased ? { ...plan, eligible: true, active: true } : plan;
    },
    read: refreshAccount,
  });
  scheduler.start();

  async function refresh(
    sessionId: string,
    actor: string,
    input: RefreshTelemetry,
  ): Promise<RefreshTelemetryReceipt> {
    if (stopped) {
      throw new SessionError('SESSION_STORE_UNAVAILABLE', 'Session Runtime is stopping.');
    }

    // The store bounds the cheap replay lookup independently of provider work.
    const replay = await store.call<RefreshTelemetryReceipt | undefined>({
      op: 'telemetry-refresh-replay',
      sessionId,
      actor,
      input,
    });
    if (replay) {
      return replay;
    }

    if (requests + completions.size >= MAX_REFRESH_REQUESTS) {
      throw new TelemetryRateLimited(1);
    }

    requests++;
    try {
      const info = await source(sessionId);
      const driver = driverFor(info.providerId);
      const provider = driver?.telemetry;
      for (const group of input.groups) {
        // Shared refresh jobs currently have account affinity only. Context and
        // Turn observations require a different binding; do not admit them into
        // this account-scoped cache even if a future driver advertises them.
        if (group !== 'limits' || !provider?.refreshableGroups.includes(group)) {
          throw new SessionError('CAPABILITY_UNSUPPORTED', 'Telemetry group cannot be refreshed.', {
            capability: group,
          });
        }
      }

      if (!provider || !driver) {
        throw new SessionError('PROVIDER_UNAVAILABLE', 'Telemetry source is unavailable.');
      }

      const controller = new AbortController();
      const signal = AbortSignal.any([
        controller.signal,
        shutdown.signal,
        AbortSignal.timeout(REFRESH_TIMEOUT_MS),
      ]);
      // Bound binding discovery as well as the native read. No inference is permitted here.
      const binding = await within(() => provider.binding(signal), signal);
      signal.throwIfAborted();
      if (info.nativeScope && info.nativeScope !== binding.accountScope) {
        // A confirmed external account switch retires the old gauges and fences
        // any unfinished publication. Do not rebind the native Session, issue a
        // request on the new account or leave old limits looking current.
        await serialize(async () => {
          const current = await within(() => provider.binding(signal), signal);
          if (
            current.accountScope !== binding.accountScope ||
            current.credentialGeneration !== binding.credentialGeneration
          ) {
            throw new SessionError(
              'PROVIDER_UNAVAILABLE',
              'Telemetry account changed before retirement.',
            );
          }

          await store.call({
            op: 'telemetry-retire-observations',
            sessionId,
            nativeScope: info.nativeScope!,
            observedScope: binding.accountScope,
            observedGeneration: binding.credentialGeneration,
            expectedFence: info.observationFence,
          });
        });

        throw new SessionError('PROVIDER_UNAVAILABLE', 'Session provider account binding changed.');
      }

      const key = JSON.stringify([
        info.providerId,
        binding.accountScope,
        binding.credentialGeneration,
      ]);
      const accountKey = JSON.stringify([info.providerId, binding.accountScope]);

      return await serialize(async () => {
        if (stopped) {
          throw new SessionError('SESSION_STORE_UNAVAILABLE', 'Session Runtime is stopping.');
        }

        const replayed = await store.call<RefreshTelemetryReceipt | undefined>({
          op: 'telemetry-refresh-replay',
          sessionId,
          actor,
          input,
        });
        if (replayed) {
          return replayed;
        }

        const verified = await within(() => provider.binding(signal), signal);
        if (
          verified.accountScope !== binding.accountScope ||
          verified.credentialGeneration !== binding.credentialGeneration
        ) {
          throw new SessionError(
            'PROVIDER_UNAVAILABLE',
            'Telemetry account changed before admission.',
          );
        }

        const now = Date.now();
        let cooldownUntil = now;
        // A successful read of the account within the cooldown: its observation is shared state.
        let sharedRead = false;
        pruneJobs(now);
        for (const previous of jobs.values()) {
          const expiresAt = previous.at + REFRESH_INTERVAL_MS;
          if (
            previous.accountKey === accountKey &&
            previous.generation !== binding.credentialGeneration
          ) {
            sharedRead ||= !previous.running && !previous.failed;
            previous.controller.abort();
            cooldownUntil = Math.max(cooldownUntil, expiresAt);
          }
        }

        // Within the account cooldown no new native read starts: the request joins the read of
        // this binding, or, after a credential renewal, sees the account's shared limits as they are.
        // A failed read shares nothing: the request gets the cooldown signal instead.
        let job = jobs.get(key);
        if (job && !job.running && job.failed) {
          throw new TelemetryRateLimited(
            Math.max(1, Math.ceil((REFRESH_INTERVAL_MS - now + job.at) / 1000)),
          );
        }

        if (!job && cooldownUntil > now && !sharedRead) {
          throw new TelemetryRateLimited(Math.ceil((cooldownUntil - now) / 1000));
        }

        const shared = !job && cooldownUntil > now;
        if (
          !job &&
          !shared &&
          (jobs.size >= MAX_BINDINGS ||
            [...jobs.values()].filter((value) => value.running).length >= 8)
        ) {
          throw new TelemetryRateLimited(1);
        }

        const admitted = await store.call<{ fresh: boolean; receipt: RefreshTelemetryReceipt }>({
          op: 'telemetry-refresh-admit',
          sessionId,
          actor,
          input,
          binding,
        });
        if (!admitted.fresh) {
          return admitted.receipt;
        }

        if (!job && !shared) {
          job = startRead(
            key,
            accountKey,
            info.providerId,
            binding,
            provider,
            input.groups,
            controller,
            signal,
            () => provider.refresh({ groups: input.groups, binding }, signal),
          );
        }

        const read = job;
        const promise = (async () => {
          try {
            if (read) {
              await publish(read);
            }

            await retryStoreBusy(
              () =>
                store.call({
                  op: 'telemetry-refresh-state',
                  sessionId,
                  state: 'idle',
                  groups: [],
                  expectedGeneration: binding.credentialGeneration,
                }),
              () => !stopped,
            );
          } catch (error) {
            if (!stopped) {
              await retryStoreBusy(
                () =>
                  store.call({
                    op: 'telemetry-refresh-state',
                    sessionId,
                    state: 'idle',
                    groups: input.groups,
                    // No reading now is not a failed refresh: the last observation stays.
                    failed: !(error instanceof ProviderObservationUnavailable),
                    expectedGeneration: binding.credentialGeneration,
                  }),
                () => !stopped,
              );
            }
          }
        })();
        completions.add(promise);
        void promise.finally(() => completions.delete(promise)).catch(() => undefined);

        return admitted.receipt;

        /** Shows the shared refresh as running for this Session until it settles. */
        async function publish(read: Job) {
          await retryStoreBusy(
            () =>
              store.call({
                op: 'telemetry-refresh-state',
                sessionId,
                state: 'running',
                groups: input.groups,
                expectedGeneration: binding.credentialGeneration,
              }),
            () => !stopped,
          );
          // Its observation is verified and written to the account's shared limits by the read.
          await read.promise;
        }
      });
    } catch (error) {
      if (error instanceof SessionError || error instanceof TelemetryRateLimited) {
        throw error;
      }

      throw new SessionError('PROVIDER_UNAVAILABLE', 'Telemetry source is unavailable.');
    } finally {
      requests--;
    }
  }

  async function retryStoreBusy<T>(run: () => Promise<T>, isRelevant: () => boolean) {
    for (let attempt = 1; attempt <= MAX_STORE_BUSY_ATTEMPTS && isRelevant(); attempt++) {
      try {
        return await run();
      } catch (error) {
        if (
          !(error instanceof SessionError) ||
          error.code !== 'SESSION_STORE_BUSY' ||
          attempt === MAX_STORE_BUSY_ATTEMPTS
        ) {
          throw error;
        }

        await delay(STORE_BUSY_RETRY_MS, undefined, { signal: shutdown.signal });
      }
    }
  }

  async function scheduleExpiry(sessionId: string) {
    const watch = watches.get(sessionId);
    if (!watch || stopped) {
      return;
    }

    watch.dirty = true;
    if (watch.pending) {
      return;
    }

    const isWatching = () => !stopped && watches.get(sessionId) === watch;
    watch.pending = true;
    try {
      while (watch.dirty && isWatching()) {
        // Transcript and telemetry commits share the wakeup channel.
        await delay(EXPIRY_COALESCE_MS, undefined, { signal: shutdown.signal });
        if (!isWatching()) {
          return;
        }

        watch.dirty = false;
        const deadline = await retryStoreBusy(
          () => store.call<number | undefined>({ op: 'telemetry-expiry-deadline', sessionId }),
          isWatching,
        );
        if (!isWatching()) {
          continue;
        }

        clearTimeout(watch.expiry);
        if (deadline !== undefined) {
          watch.expiry = setTimeout(
            () =>
              void retryStoreBusy(
                () => store.call({ op: 'telemetry-expire', sessionId }),
                isWatching,
              ).catch(() => undefined),
            Math.max(1, deadline - Date.now()),
          );
          watch.expiry.unref();
        }
      }
    } finally {
      watch.pending = false;
      if (watch.dirty && isWatching()) {
        void scheduleExpiry(sessionId).catch(() => undefined);
      }
    }
  }

  function watch(sessionId: string): () => void {
    let current = watches.get(sessionId);
    if (!current) {
      if (stopped || watches.size >= MAX_WATCHES) {
        return () => undefined;
      }

      current = {
        consumers: 0,
        pending: false,
        dirty: false,
        unsubscribe: store.subscribe(sessionId, () => {
          void scheduleExpiry(sessionId).catch(() => undefined);
        }),
      };
      watches.set(sessionId, current);
      // Every viewer of the Session shares it, also after this one left.
      void runSharedWork(() => scheduleExpiry(sessionId)).catch(() => undefined);
    }

    current.consumers++;
    let released = false;

    return () => {
      if (released || watches.get(sessionId) !== current) {
        return;
      }

      released = true;
      if (--current.consumers === 0) {
        current.unsubscribe();
        clearTimeout(current.expiry);
        watches.delete(sessionId);
      }
    };
  }

  return {
    migrationStatus: () => migrationStatus,
    snapshot,
    providerLimits,
    readAccountLimits,
    refresh,
    watch,
    async close() {
      stopped = true;
      shutdown.abort();
      const scheduled = scheduler.stop();
      for (const value of watches.values()) {
        value.unsubscribe();
        clearTimeout(value.expiry);
      }

      watches.clear();
      for (const job of jobs.values()) {
        job.controller.abort();
      }

      await Promise.allSettled([...jobs.values()].map((job) => job.promise));
      await Promise.allSettled(completions);
      await scheduled;
      await migration;
    },
  };
}
