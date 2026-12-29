import { randomUUID } from 'node:crypto';
import type { TelemetryLimitWindow } from '@nevo/specflow-contracts/sessions';
import { createInvocationScope, launchOwnedProcess, type ProviderEnvironment } from '../process';
import type { AccountLimitsReading } from '../../persistence/protocol';
import { validateDriverFact } from '../facts';
import { nativeDecimal } from '../decimal';
import { SessionError } from '../../errors';
import { ProviderObservationUnavailable } from '../driver';
import { claudeArguments } from './discovery';
import { claudeAnswers, claudeLimitWindowId, object } from './protocol';

/**
 * The installed Claude does not answer the experimental usage read as this adapter expects: the
 * request is unknown, refused in its context, or its answer has another shape. The read is then
 * unavailable for that installation; it is never a provider or Session failure.
 */
export class ClaudeUsageUnsupported extends Error {
  constructor() {
    super('Claude does not support the read-only usage request.');
    this.name = 'ClaudeUsageUnsupported';
  }
}

const WINDOWS = [
  ['five_hour', 18000],
  ['seven_day', 604800],
] as const;

/** A percentage the shared account limits accept: 0 to 100, at most 12 fractional digits. */
function percent(value: unknown): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    return undefined;
  }

  const text = nativeDecimal(value);

  // At most 10 fractional digits: what `rate_limit_event` yields from a fraction with 12, so both
  // sources write the same canonical value for the same reading.
  return /^(0|[1-9][0-9]{0,2})(\.[0-9]{1,10})?$/.test(text) ? text : undefined;
}

/**
 * The plan windows of a `get_usage` answer, mapped to the windows of Claude's native
 * `rate_limit_event` (same identity, unit and length) so both sources update one account window.
 * Only `five_hour` and `seven_day` are read; model-scoped and other rows are ignored. `[]`: the
 * answer carried no reading now (`rate_limits` is null, for example before the account's first
 * request), never zero usage.
 */
export function claudeUsageWindows(payload: unknown): TelemetryLimitWindow[] {
  let limits: Record<string, unknown> | null;
  try {
    const answer = object(payload);
    if (!('rate_limits' in answer)) {
      throw new ClaudeUsageUnsupported();
    }

    limits = answer.rate_limits === null ? null : object(answer.rate_limits);
  } catch {
    throw new ClaudeUsageUnsupported();
  }

  if (!limits) {
    return [];
  }

  const windows: TelemetryLimitWindow[] = [];
  for (const [type, windowSeconds] of WINDOWS) {
    const raw = limits[type];
    if (raw === undefined || raw === null) {
      continue;
    }

    if (typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ClaudeUsageUnsupported();
    }

    const native = raw as Record<string, unknown>;
    // `utilization` alone says whether the limit is reached. Agent SDK 0.3.358 (`sdk.d.ts`,
    // `SDKControlGetUsageResponse`) on `utilization_precise`: "To tell whether the limit is reached,
    // use utilization: a blocked account can read just under 100 here."
    const rounded = percent(native.utilization);
    const used = rounded === '100' ? rounded : (percent(native.utilization_precise) ?? rounded);
    if (used === undefined) {
      continue; // Unknown now: no reading of this window, never zero.
    }

    const window: TelemetryLimitWindow = {
      windowId: claudeLimitWindowId(type),
      scope: 'account',
      unit: 'percent',
      used,
      windowSeconds,
    };
    if (typeof native.resets_at === 'string') {
      const at = Date.parse(native.resets_at);
      if (Number.isFinite(at) && at >= 0 && at <= 253402300799000) {
        // Whole seconds, as `rate_limit_event` reports it, so an unchanged window stays equal.
        window.resetsAt = new Date(Math.floor(at / 1000) * 1000).toISOString();
      }
    }

    windows.push(window);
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
 * Whether Claude says that extra usage (bought beyond the plan) would be used now: `extra_usage` of
 * the same answer. `is_enabled` is false while the account has it off or has no credits left; a
 * reached spend limit stops it as well. `undefined`: the answer does not say.
 */
export function claudeExtraUsage(payload: unknown): AccountLimitsReading['extraUsage'] {
  const { is_enabled: enabled, spend_limit_reached: spent } =
    (payload as { rate_limits?: { extra_usage?: Record<string, unknown> | null } | null })
      .rate_limits?.extra_usage ?? {};
  if (typeof enabled !== 'boolean') {
    return undefined;
  }

  return enabled && spent !== true ? 'on' : 'off';
}

/**
 * Reads the plan limits with Claude Code's experimental `get_usage` control request (the Agent
 * SDK's `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`): a separate stream-json
 * process, initialized without a prompt, asked once with `skip_behaviors` (no scan of local
 * transcripts) and disposed. No Turn, prompt or model request; no transcript is written.
 * Availability is probed by asking: an error answer (an older or restricted CLI) is
 * {@link ClaudeUsageUnsupported}.
 */
export async function readClaudeLimits(
  options: {
    executable: string;
    workspace: string;
    temporaryRoot: string;
    environment: ProviderEnvironment;
    secrets: readonly string[];
    signal: AbortSignal;
    /** The Runtime log: a frame SpecFlow does not know came before an answer (its kind only). */
    onIgnored?: (kind: string) => void;
  },
  launch: typeof launchOwnedProcess = launchOwnedProcess,
): Promise<AccountLimitsReading> {
  const invocationId = randomUUID();
  const scope = await createInvocationScope(options.temporaryRoot, invocationId);
  const owner = await launch({
    ...options,
    invocationId,
    scope,
    args: claudeArguments(),
    cwd: options.workspace,
  });
  const initialize = randomUUID();
  const usage = randomUUID();
  const answerOf = claudeAnswers(options.onIgnored);
  let waitingFor = initialize;
  let result: AccountLimitsReading | undefined;
  let failure: Error | undefined;
  try {
    await owner.write(
      JSON.stringify({
        type: 'control_request',
        request_id: initialize,
        request: { subtype: 'initialize' },
      }) + '\n',
    );
    for await (const line of owner.lines()) {
      const response = answerOf(line, waitingFor);
      if (!response) {
        continue; // Nothing else is read; the process is disposed after the answer.
      }

      if (waitingFor === initialize) {
        if (response.subtype !== 'success') {
          throw new SessionError('PROVIDER_UNAVAILABLE', 'Claude did not initialize.');
        }

        waitingFor = usage;
        await owner.write(
          JSON.stringify({
            type: 'control_request',
            request_id: usage,
            request: { subtype: 'get_usage', skip_behaviors: true },
          }) + '\n',
        );
        continue;
      }

      if (response.subtype !== 'success') {
        // Only an unknown request or a context that refuses it means the CLI cannot answer; any
        // other error (network, server, rate limit) is a failed read. The text is never shown.
        throw typeof response.error === 'string' &&
          /Unsupported control request subtype|is not supported in this context/.test(
            response.error,
          )
          ? new ClaudeUsageUnsupported()
          : new SessionError('PROVIDER_UNAVAILABLE', 'Claude could not read its plan usage.');
      }

      const windows = claudeUsageWindows(response.response);
      const extraUsage = claudeExtraUsage(response.response);
      result = { windows, ...(extraUsage ? { extraUsage } : {}) };
      break;
    }

    if (!result) {
      throw new SessionError('PROVIDER_UNAVAILABLE', 'Claude did not answer the usage request.');
    }
  } catch (error) {
    failure =
      error instanceof ClaudeUsageUnsupported || error instanceof SessionError
        ? error
        : new SessionError('PROVIDER_UNAVAILABLE', 'Claude usage read failed.');
  } finally {
    const stopped = await owner.dispose().then(
      (value) => value.process.state === 'stopped',
      () => false,
    );
    if (!stopped) {
      failure = new SessionError(
        'PROVIDER_UNAVAILABLE',
        'Claude usage read process settlement is unknown.',
      );
    }
  }

  if (failure) {
    throw failure;
  }

  if (!result?.windows.length) {
    // No reading now (rate_limits null, or no window with a value): not a failed read.
    throw new ProviderObservationUnavailable();
  }

  return result;
}
