import { describe, expect, it } from 'vitest';
import { normalizeTokenUsage, usageSemantics, type NativeTokens } from './usage';

/** Native totals observed in `turns` Turns, each counter in every one of them. */
function normalize(providerId: string | undefined, native: NativeTokens, turns = 1) {
  const dimensions = Object.fromEntries(Object.keys(native).map((key) => [key, turns]));

  return normalizeTokenUsage(
    native,
    { dimensions, observedTurns: turns },
    usageSemantics(providerId),
  );
}

describe('provider token usage normalization', () => {
  it('adds Claude cache reads and writes to the input it excludes them from', () => {
    // The issue #261 counters: Claude showed 20 input tokens for 454,319.
    expect(
      normalize('claude', {
        inputTokens: 20,
        outputTokens: 15_800,
        cacheReadTokens: 402_819,
        cacheWriteTokens: 51_480,
      }),
    ).toEqual({
      usage: {
        inputTokens: 454_319,
        uncachedInputTokens: 20,
        cacheReadTokens: 402_819,
        cacheWriteTokens: 51_480,
        outputTokens: 15_800,
        relationships: { reasoningToOutput: 'unknown' },
      },
      incomplete: false,
    });
  });

  it('does not count Codex cached input twice', () => {
    expect(
      normalize('codex', {
        inputTokens: 1_428_111,
        cacheReadTokens: 1_405_312,
        outputTokens: 977,
        reasoningTokens: 259,
      }).usage,
    ).toEqual({
      inputTokens: 1_428_111,
      uncachedInputTokens: 22_799,
      cacheReadTokens: 1_405_312,
      outputTokens: 977,
      reasoningTokens: 259,
      relationships: { reasoningToOutput: 'included' },
    });
  });

  it('adds Antigravity cache reads to the input it excludes them from', () => {
    expect(
      normalize('antigravity', {
        inputTokens: 36_876,
        cacheReadTokens: 8_850,
        outputTokens: 90,
        reasoningTokens: 82,
      }).usage,
    ).toEqual({
      inputTokens: 45_726,
      uncachedInputTokens: 36_876,
      cacheReadTokens: 8_850,
      outputTokens: 90,
      reasoningTokens: 82,
      relationships: { reasoningToOutput: 'included' },
    });
  });

  it('publishes no total without every component and marks a partially observed one', () => {
    // A Claude result that omits cache writes has no computable total.
    const omitted = normalize('claude', { inputTokens: 20, cacheReadTokens: 402_819 });
    expect(omitted.usage.inputTokens).toBeUndefined();
    expect(omitted.usage.uncachedInputTokens).toBe(20);
    expect(omitted.incomplete).toBe(true);
    // A Codex reading without its input counter has no total either.
    const codexWithoutInput = normalize('codex', { cacheReadTokens: 60, outputTokens: 7 });
    expect(codexWithoutInput.usage.inputTokens).toBeUndefined();
    expect(codexWithoutInput.incomplete).toBe(true);

    // Cache writes seen in one of two Turns: the sum is only a lower bound.
    const mixed = normalizeTokenUsage(
      { inputTokens: 40, cacheReadTokens: 800, cacheWriteTokens: 50 },
      { dimensions: { inputTokens: 2, cacheReadTokens: 2, cacheWriteTokens: 1 }, observedTurns: 2 },
      usageSemantics('claude'),
    );
    expect(mixed).toMatchObject({ usage: { inputTokens: 890 }, incomplete: true });

    // Cache reads missing from a Codex Turn leave the uncached part unknown.
    const codex = normalizeTokenUsage(
      { inputTokens: 100, cacheReadTokens: 60 },
      { dimensions: { inputTokens: 2, cacheReadTokens: 1 }, observedTurns: 2 },
      usageSemantics('codex'),
    );
    expect(codex.usage).toMatchObject({ inputTokens: 100, cacheReadTokens: 60 });
    expect(codex.usage.uncachedInputTokens).toBeUndefined();
  });

  it.each([
    ['claude', { inputTokens: 20, cacheReadTokens: 402_819, cacheWriteTokens: 51_480 }],
    ['codex', { inputTokens: 1_428_111, cacheReadTokens: 1_405_312 }],
    ['antigravity', { inputTokens: 36_876, cacheReadTokens: 8_850 }],
  ])('marks %s usage without output incomplete even with a known total input', (id, native) => {
    const normalized = normalize(id, native);
    expect(normalized.usage.inputTokens).toBeDefined();
    expect(normalized.usage.outputTokens).toBeUndefined();
    expect(normalized.incomplete).toBe(true);
  });

  it('omits counters that contradict each other instead of breaking the contract', () => {
    // Cumulative counters are differenced one by one: a skipped reset can leave cache reads or
    // reasoning above the counter that should contain them.
    const codex = normalize('codex', {
      inputTokens: 100,
      cacheReadTokens: 120,
      outputTokens: 10,
      reasoningTokens: 12,
    });
    expect(codex).toEqual({
      usage: {
        inputTokens: 100,
        outputTokens: 10,
        relationships: { reasoningToOutput: 'included' },
      },
      incomplete: true,
    });
    // Reasoning outside the output counter has no such bound.
    expect(
      normalizeTokenUsage(
        { inputTokens: 5, outputTokens: 10, reasoningTokens: 12 },
        { dimensions: { inputTokens: 1, outputTokens: 1, reasoningTokens: 1 }, observedTurns: 1 },
        { input: 'includes-cache', cacheWrite: 'not-reported', reasoningToOutput: 'excluded' },
      ),
    ).toMatchObject({ usage: { reasoningTokens: 12 }, incomplete: false });
  });

  it('publishes no input total for a provider of unknown meaning', () => {
    for (const providerId of ['future-provider', undefined]) {
      expect(
        normalize(providerId, { inputTokens: 20, cacheReadTokens: 5, outputTokens: 3 }),
      ).toEqual({
        usage: {
          cacheReadTokens: 5,
          outputTokens: 3,
          relationships: { reasoningToOutput: 'unknown' },
        },
        incomplete: true,
      });
    }
  });
});
