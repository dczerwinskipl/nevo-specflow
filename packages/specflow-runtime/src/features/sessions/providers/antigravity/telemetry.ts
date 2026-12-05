import { createHash, randomUUID } from 'node:crypto';
import {
  TELEMETRY_MODEL_GROUP_PATTERN,
  type TelemetryLimitWindow,
} from '@nevo/specflow-contracts/sessions';
import { createInvocationScope, launchOwnedProcess } from '../process';
import { validateDriverFact } from '../facts';
import { nativeDecimal } from '../decimal';
import { compareVersions } from '../executable/version';
import { SessionError } from '../../errors';
import { ProviderObservationUnavailable } from '../driver';
import { prepareAntigravityProfile, type AntigravityInstallation } from './installation';

/** The first Antigravity CLI with `agy usage --json` (1.5.22). */
export const ANTIGRAVITY_USAGE_MIN_VERSION = '1.5.22';
/** The whole answer of one usage read (one JSON object, about 2 KB on 1.5.25). */
const MAX_ANSWER_BYTES = 256 * 1024;
const MAX_GROUPS = 8;
const MAX_BUCKETS = 8;
const WINDOWS: Readonly<Record<string, number>> = { '5h': 18000, weekly: 604800 };
const MODEL_GROUP = new RegExp(TELEMETRY_MODEL_GROUP_PATTERN);

/**
 * The installed Antigravity CLI does not answer `agy usage --json` as this adapter expects: the
 * answer is not JSON, has another shape, or reports a conversation or a Turn. The read is then
 * unavailable for that installation; it is never a provider or Session failure.
 */
export class AntigravityUsageUnsupported extends Error {
  constructor() {
    super('Antigravity does not support the read-only usage command.');
    this.name = 'AntigravityUsageUnsupported';
  }
}

/**
 * Whether a CLI of this version has the usage command. An unknown version is never asked: an
 * older CLI could read `usage` as something else than the command.
 */
export function antigravityUsageSupported(version: string | undefined): boolean {
  try {
    return version !== undefined && compareVersions(version, ANTIGRAVITY_USAGE_MIN_VERSION) >= 0;
  } catch {
    return false;
  }
}

/** The opaque identity of an Antigravity quota bucket (`gemini-5h`, `3p-weekly`, ...). */
export function antigravityLimitWindowId(bucketId: string): string {
  return createHash('sha256')
    .update('antigravity:' + bucketId)
    .digest('hex');
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AntigravityUsageUnsupported();
  }

  return value as Record<string, unknown>;
}

/**
 * The used percentage of a native remaining fraction (0 to 1): `100 - remaining`, in exact
 * decimal arithmetic on the fraction's shortest text, never binary-float arithmetic. The fraction
 * is truncated at its twelfth fractional digit (below the precision of the native double, the
 * tenth of the percentage), so the used share is never understated. Published as `used`, the
 * direction every provider reports, so a reader needs no provider-specific logic.
 */
function usedPercent(remainingFraction: number): string {
  const [whole, decimals = ''] = nativeDecimal(remainingFraction).split('.');
  // The remaining percentage in units of 1e-10 percent (the fraction in units of 1e-12).
  const remaining = BigInt(whole! + decimals.slice(0, 12).padEnd(12, '0'));
  const used = (100n * 10n ** 10n - remaining).toString().padStart(11, '0');
  const fraction = used.slice(-10).replace(/0+$/, '');

  return String(BigInt(used.slice(0, -10))) + (fraction ? '.' + fraction : '');
}

/** A native reset time; the Unix epoch (and anything before it) means "no reset known". */
function resetTime(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const at = Date.parse(value);
  if (!Number.isFinite(at) || at <= 0 || at > 253402300799000) {
    return undefined;
  }

  // Whole seconds, as the CLI reports them, so an unchanged window stays equal.
  return new Date(Math.floor(at / 1000) * 1000).toISOString();
}

/**
 * The quota windows of an `agy usage --json` answer, read from its structured
 * `command.data.groups[].buckets[]` (never the tab-separated `response` text). Each bucket is one
 * window of its model group (`scope: 'model'`, the group's name in `modelGroup`), measured as the
 * used percentage (100 minus the remaining fraction, exact decimal). A window of unknown length (`window` other than `5h` or `weekly`) and a
 * bucket without a remaining fraction are skipped: unknown now, never zero. An answer that reports a
 * conversation or a Turn, or of another shape, is {@link AntigravityUsageUnsupported}. `[]`: no
 * reading now.
 */
export function antigravityUsageWindows(payload: unknown): TelemetryLimitWindow[] {
  const answer = record(payload);
  // The read is admitted only while the CLI shows it started nothing: no conversation, no Turn.
  if (
    (answer.conversation_id !== undefined && answer.conversation_id !== '') ||
    (answer.num_turns !== undefined && answer.num_turns !== 0)
  ) {
    throw new AntigravityUsageUnsupported();
  }

  const command = record(answer.command);
  if (command.name !== 'usage') {
    throw new AntigravityUsageUnsupported();
  }

  const groups = record(command.data).groups;
  if (!Array.isArray(groups) || groups.length > MAX_GROUPS) {
    throw new AntigravityUsageUnsupported();
  }

  const windows: TelemetryLimitWindow[] = [];
  const seen = new Set<string>();
  for (const rawGroup of groups) {
    const group = record(rawGroup);
    const name = group.name;
    const buckets = group.buckets;
    if (typeof name !== 'string' || !Array.isArray(buckets) || buckets.length > MAX_BUCKETS) {
      throw new AntigravityUsageUnsupported();
    }

    // A label the contract cannot carry (too long, control or invisible formatting characters) is
    // dropped: the windows stay readable without it.
    const label = name.trim();
    const modelGroup = MODEL_GROUP.test(label) ? label : undefined;

    for (const rawBucket of buckets) {
      const bucket = record(rawBucket);
      const id = bucket.id;
      if (
        typeof id !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id) ||
        seen.has(id)
      ) {
        throw new AntigravityUsageUnsupported();
      }

      seen.add(id);
      const windowSeconds = typeof bucket.window === 'string' ? WINDOWS[bucket.window] : undefined;
      const fraction = bucket.remaining_fraction;
      if (fraction !== undefined && fraction !== null) {
        if (
          typeof fraction !== 'number' ||
          !Number.isFinite(fraction) ||
          fraction < 0 ||
          fraction > 1
        ) {
          throw new AntigravityUsageUnsupported();
        }
      }

      if (windowSeconds === undefined || typeof fraction !== 'number') {
        continue; // A window of unknown length, or no value now.
      }

      const resetsAt = resetTime(bucket.reset_time);
      windows.push({
        windowId: antigravityLimitWindowId(id),
        scope: 'model',
        ...(modelGroup ? { modelGroup } : {}),
        unit: 'percent',
        used: usedPercent(fraction),
        windowSeconds,
        ...(resetsAt ? { resetsAt } : {}),
      });
    }
  }

  if (windows.length) {
    validateDriverFact({
      kind: 'measurement',
      metric: 'limits',
      sampleId: 'validation',
      value: { windows },
    });
  }

  return windows;
}

/**
 * Reads the plan limits with the unmodified CLI's own `agy usage --json`, headless: a separate
 * process in a disposable private profile (as discovery runs, with the updater off), from an empty
 * folder, read to its end and disposed with its process tree. It starts no conversation and no
 * Turn, and sends no prompt. A non-zero exit or a `status` other than `SUCCESS` is a failed read;
 * an answer this adapter cannot read is {@link AntigravityUsageUnsupported}.
 */
export async function readAntigravityLimits(
  options: {
    installation: AntigravityInstallation;
    temporaryRoot: string;
    signal: AbortSignal;
  },
  launch: typeof launchOwnedProcess = launchOwnedProcess,
): Promise<TelemetryLimitWindow[]> {
  options.signal.throwIfAborted();
  const profileScope = await createInvocationScope(options.installation.homeRoot, randomUUID());
  // No process started (yet) is a settled one; a launched process is settled once disposed.
  let stopped = true;
  let result: TelemetryLimitWindow[] | undefined;
  let failure: Error | undefined;
  try {
    const profile = await prepareAntigravityProfile(options.installation, {
      home: profileScope.directory,
    });
    const invocationId = randomUUID();
    const scope = await createInvocationScope(options.temporaryRoot, invocationId);
    const owner = await launch({
      invocationId,
      scope,
      executable: options.installation.executable,
      args: ['usage', '--json'],
      // An empty folder of its own: the command reads no project.
      cwd: scope.directory,
      environment: profile.environment,
      signal: options.signal,
      maxFrameBytes: MAX_ANSWER_BYTES,
    });
    stopped = false;
    try {
      let text = '';
      for await (const line of owner.lines()) {
        if (Buffer.byteLength(text) + Buffer.byteLength(line) + 1 > MAX_ANSWER_BYTES) {
          // Too large, as a single line over the frame bound: a failed read, retried with backoff.
          throw new SessionError('PROVIDER_UNAVAILABLE', 'Antigravity usage answer is too large.');
        }

        text += line + '\n';
      }

      if ((await owner.done).code !== 0) {
        throw new SessionError('PROVIDER_UNAVAILABLE', 'Antigravity could not read its usage.');
      }

      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new AntigravityUsageUnsupported();
      }

      if (record(payload).status !== 'SUCCESS') {
        // The CLI answered, but could not read the plan (for example offline): a failed read.
        throw new SessionError('PROVIDER_UNAVAILABLE', 'Antigravity could not read its usage.');
      }

      result = antigravityUsageWindows(payload);
    } catch (error) {
      failure =
        error instanceof AntigravityUsageUnsupported || error instanceof SessionError
          ? error
          : new SessionError('PROVIDER_UNAVAILABLE', 'Antigravity usage read failed.');
    } finally {
      stopped = await owner.dispose().then(
        (value) => value.process.state === 'stopped',
        () => false,
      );
    }
  } catch (error) {
    failure ??=
      error instanceof SessionError
        ? error
        : new SessionError('PROVIDER_UNAVAILABLE', 'Antigravity usage read failed.');
  } finally {
    // A process of unknown settlement keeps its private profile for diagnosis.
    await profileScope.close(stopped);
  }

  if (!stopped) {
    throw new SessionError(
      'PROVIDER_UNAVAILABLE',
      'Antigravity usage read process settlement is unknown.',
    );
  }

  if (failure) {
    throw failure;
  }

  if (!result?.length) {
    throw new ProviderObservationUnavailable(); // No reading now: not a failed read.
  }

  return result;
}
