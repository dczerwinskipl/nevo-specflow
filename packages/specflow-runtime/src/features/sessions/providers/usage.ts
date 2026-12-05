import type { TelemetryTokenUsage } from '@nevo/specflow-contracts/sessions';

/**
 * Token counters as the provider reports them. `inputTokens` keeps the provider's own meaning
 * (with or without cache tokens); persistence stores, sums and differences these counters and
 * never reinterprets them. Only `normalizeTokenUsage` turns them into the public meaning.
 */
export interface NativeTokens {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
}

export interface UsageSemantics {
  /** Whether the native input counter already contains cache reads (and writes). */
  input: 'excludes-cache' | 'includes-cache' | 'unknown';
  /** Whether the driver maps a cache-write counter at all. */
  cacheWrite: 'reported' | 'not-reported';
  reasoningToOutput: 'included' | 'excluded' | 'unknown';
}

/** Turns with each counter, and Turns with any counter, behind one set of native totals. */
export interface UsageObservation {
  dimensions: Partial<Record<keyof NativeTokens, number>>;
  observedTurns: number;
}

const unknown: UsageSemantics = {
  input: 'unknown',
  cacheWrite: 'not-reported',
  reasoningToOutput: 'unknown',
};

/** The single owner of the native counter meaning of every provider driver. */
const semantics = new Map<string, UsageSemantics>(
  Object.entries({
    // Anthropic contract and a captured `result.usage` (2026-12-05): `input_tokens` 2 next to
    // `cache_read_input_tokens` 649 and `cache_creation_input_tokens` 2199, so input excludes
    // both cache counters. No reasoning counter is mapped (`output_tokens_details` is not).
    claude: { input: 'excludes-cache', cacheWrite: 'reported', reasoningToOutput: 'unknown' },
    // Captured `token_count` / `thread/tokenUsage/updated`: `total_tokens` = input + output while
    // `cached_input_tokens` ≤ input, so cache reads and reasoning are already inside input/output.
    // The driver maps no cache-write counter.
    codex: { input: 'includes-cache', cacheWrite: 'not-reported', reasoningToOutput: 'included' },
    // Captured `result.usage` sequence: `total_tokens` = input + output (thinking inside output),
    // and a cache-read sample added 8,850 cache reads beside only +2,282 input, so input excludes
    // cache reads. Antigravity reports no cache-write counter.
    antigravity: {
      input: 'excludes-cache',
      cacheWrite: 'not-reported',
      reasoningToOutput: 'included',
    },
    // The test driver's counters are already totals; it declares the identity projection.
    mock: { input: 'includes-cache', cacheWrite: 'reported', reasoningToOutput: 'included' },
  } satisfies Record<string, UsageSemantics>),
);

export function usageSemantics(providerId: string | undefined): UsageSemantics {
  return (providerId === undefined ? undefined : semantics.get(providerId)) ?? unknown;
}

export interface NormalizedTokenUsage {
  usage: Omit<TelemetryTokenUsage, 'coverage'>;
  /**
   * The reading is not the full usage: the total input or the output is unknown, a total is a lower
   * bound (a component is missing from some observed Turns) or inconsistent counters were omitted.
   */
  incomplete: boolean;
}

/**
 * Public usage: `inputTokens` is the total input including cache reads and writes. A value is
 * published only when its native components were observed; nothing unknown becomes a zero. The
 * result always satisfies the contract's cross-field rules: a value that would break them (for
 * example after a skipped cumulative reset) is omitted and the reading is incomplete.
 */
export function normalizeTokenUsage(
  native: NativeTokens,
  observation: UsageObservation,
  meaning: UsageSemantics,
): NormalizedTokenUsage {
  const observedIn = (key: keyof NativeTokens) =>
    native[key] === undefined ? 0 : (observation.dimensions[key] ?? 0);
  const cacheKeys: (keyof NativeTokens)[] =
    meaning.cacheWrite === 'reported'
      ? ['cacheReadTokens', 'cacheWriteTokens']
      : ['cacheReadTokens'];
  const sum = (keys: (keyof NativeTokens)[]) =>
    keys.reduce((total, key) => total + (native[key] ?? 0), 0);
  const usage: NormalizedTokenUsage['usage'] = {
    relationships: { reasoningToOutput: meaning.reasoningToOutput },
  };
  let incomplete = false;

  if (meaning.input === 'excludes-cache') {
    const components: (keyof NativeTokens)[] = ['inputTokens', ...cacheKeys];
    if (components.every((key) => observedIn(key) > 0)) {
      usage.inputTokens = sum(components);
      incomplete = components.some((key) => observedIn(key) < observation.observedTurns);
    }

    if (native.inputTokens !== undefined) {
      usage.uncachedInputTokens = native.inputTokens;
    }
  } else if (meaning.input === 'includes-cache' && native.inputTokens !== undefined) {
    usage.inputTokens = native.inputTokens;
    // Only counters seen in every observed Turn describe the same Turns as the input total.
    const uncached = native.inputTokens - sum(cacheKeys);
    const sameTurns = (['inputTokens', ...cacheKeys] as const).every(
      (key) => observedIn(key) === observation.observedTurns,
    );
    if (sameTurns && uncached >= 0) {
      usage.uncachedInputTokens = uncached;
    }
  }

  for (const key of ['cacheReadTokens', 'outputTokens', 'reasoningTokens'] as const) {
    if (native[key] !== undefined) {
      usage[key] = native[key];
    }
  }

  // A counter the driver does not report cannot be part of the published input total.
  if (meaning.cacheWrite === 'reported' && native.cacheWriteTokens !== undefined) {
    usage.cacheWriteTokens = native.cacheWriteTokens;
  }

  // Native counters differenced separately can disagree; the contradicting part is omitted.
  if (usage.inputTokens !== undefined && sum(cacheKeys) > usage.inputTokens) {
    delete usage.cacheReadTokens;
    delete usage.cacheWriteTokens;
    incomplete = true;
  }

  if (
    meaning.reasoningToOutput === 'included' &&
    usage.reasoningTokens !== undefined &&
    usage.outputTokens !== undefined &&
    usage.reasoningTokens > usage.outputTokens
  ) {
    delete usage.reasoningTokens;
    incomplete = true;
  }

  // Usage without a known total input or output is never the full usage.
  return {
    usage,
    incomplete: incomplete || usage.inputTokens === undefined || usage.outputTokens === undefined,
  };
}
