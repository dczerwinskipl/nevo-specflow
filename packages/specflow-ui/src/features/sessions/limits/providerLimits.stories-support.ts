import type { ProviderLimits, TelemetryLimitWindow } from '@nevo/specflow-contracts/sessions';
import type { LimitsReading } from './limitWindows';
import type { ProviderLimitsSource } from './useProviderLimits';

/**
 * Provider limit readings for stories and tests (`GET /api/session-providers/limits`), by scenario,
 * for the managed Runtime's providers (`claude`, `codex`, `antigravity`). Reset times are relative
 * to when the fixture is built, so a window never reads as past its reset by accident.
 */

const hour = 3600;
const week = 7 * 24 * hour;

/** In `minutes` from now, on a whole minute. */
function minutesAhead(minutes: number): string {
  const at = new Date(Date.now() + minutes * 60_000);
  at.setSeconds(0, 0);

  return at.toISOString().replace('.000Z', 'Z');
}

/** `days` from now at 09:00 local time (a weekly window's reset on another day). */
function daysAheadAtNine(days: number): string {
  const at = new Date(Date.now() + days * 24 * 3600_000);
  at.setHours(9, 0, 0, 0);

  return at.toISOString().replace('.000Z', 'Z');
}

function account(
  windowId: string,
  used: string,
  windowSeconds: number,
  resetsAt: string,
): TelemetryLimitWindow {
  return { windowId, scope: 'account', unit: 'percent', used, windowSeconds, resetsAt };
}

function group(
  windowId: string,
  modelGroup: string,
  used: string,
  windowSeconds: number,
  resetsAt: string,
): TelemetryLimitWindow {
  return {
    windowId,
    scope: 'model',
    modelGroup,
    unit: 'percent',
    used,
    windowSeconds,
    resetsAt,
  };
}

function available(
  windows: TelemetryLimitWindow[],
  freshness: 'fresh' | 'stale' = 'fresh',
): LimitsReading {
  return {
    status: 'available',
    freshness,
    observedAt: minutesAhead(freshness === 'stale' ? -45 : -1),
    source: 'provider-reported',
    refreshable: true,
    value: { windows },
  };
}

function unavailable(reason: 'NOT_AUTHORIZED' | 'NOT_OBSERVED' | 'NOT_SUPPORTED'): LimitsReading {
  return { status: 'unavailable', freshness: 'unknown', reason, refreshable: false };
}

const gemini = 'Gemini Models';
const claudeGpt = 'Claude and GPT Models';

/** The scenarios the agent picker's stories and tests render. */
export function providerLimitsScenario(
  scenario:
    | 'typical'
    | 'nearAndAtLimit'
    | 'claudeAtLimit'
    | 'allAtLimit'
    | 'antigravityLeft'
    | 'staleAll'
    | 'stalePartial'
    | 'hidden',
): ProviderLimits {
  const readings: Record<string, LimitsReading> = (() => {
    switch (scenario) {
      case 'typical':
        return {
          claude: available([
            account('claude-5h', '48', 5 * hour, minutesAhead(130)),
            account('claude-7d', '63', week, daysAheadAtNine(3)),
          ]),
          codex: available([
            account('codex-5h', '22', 5 * hour, minutesAhead(200)),
            account('codex-7d', '41', week, daysAheadAtNine(4)),
          ]),
          antigravity: available([
            group('gemini-5h', gemini, '45', 5 * hour, minutesAhead(90)),
            group('gemini-7d', gemini, '65', week, daysAheadAtNine(5)),
            group('claude-gpt-5h', claudeGpt, '20', 5 * hour, minutesAhead(90)),
            group('claude-gpt-7d', claudeGpt, '12', week, daysAheadAtNine(5)),
          ]),
        };
      case 'nearAndAtLimit':
        return {
          claude: available([
            account('claude-5h', '48', 5 * hour, minutesAhead(130)),
            account('claude-7d', '93.4', week, daysAheadAtNine(2)),
          ]),
          codex: available([
            account('codex-5h', '100', 5 * hour, minutesAhead(150)),
            account('codex-7d', '71', week, daysAheadAtNine(4)),
          ]),
          antigravity: available([
            group('gemini-5h', gemini, '100', 5 * hour, minutesAhead(75)),
            group('gemini-7d', gemini, '65', week, daysAheadAtNine(5)),
            group('claude-gpt-5h', claudeGpt, '20', 5 * hour, minutesAhead(75)),
            group('claude-gpt-7d', claudeGpt, '30', week, daysAheadAtNine(5)),
          ]),
        };
      // Claude Code's 5-hour window used up (Switch agent… leads a Claude attempt it stopped).
      case 'claudeAtLimit':
        return {
          claude: available([
            account('claude-5h', '100', 5 * hour, minutesAhead(140)),
            account('claude-7d', '71', week, daysAheadAtNine(3)),
          ]),
          codex: available([
            account('codex-5h', '22', 5 * hour, minutesAhead(200)),
            account('codex-7d', '41', week, daysAheadAtNine(4)),
          ]),
          antigravity: unavailable('NOT_OBSERVED'),
        };
      case 'allAtLimit':
        return {
          claude: available([
            account('claude-5h', '100', 5 * hour, minutesAhead(140)),
            account('claude-7d', '71', week, daysAheadAtNine(3)),
          ]),
          codex: available([
            account('codex-5h', '100', 5 * hour, minutesAhead(65)),
            account('codex-7d', '58', week, daysAheadAtNine(4)),
          ]),
          antigravity: available([
            group('gemini-5h', gemini, '100', 5 * hour, minutesAhead(200)),
            group('gemini-7d', gemini, '65', week, daysAheadAtNine(5)),
          ]),
        };
      case 'antigravityLeft':
        return {
          claude: available([account('claude-5h', '100', 5 * hour, minutesAhead(140))]),
          codex: available([account('codex-5h', '100', 5 * hour, minutesAhead(65))]),
          antigravity: available([
            group('gemini-5h', gemini, '45', 5 * hour, minutesAhead(90)),
            group('gemini-7d', gemini, '65', week, daysAheadAtNine(5)),
          ]),
        };
      case 'staleAll':
        return {
          claude: available(
            [
              account('claude-5h', '48', 5 * hour, minutesAhead(130)),
              account('claude-7d', '93', week, daysAheadAtNine(2)),
            ],
            'stale',
          ),
          codex: available([
            account('codex-5h', '22', 5 * hour, minutesAhead(200)),
            account('codex-7d', '41', week, daysAheadAtNine(4)),
          ]),
          antigravity: unavailable('NOT_OBSERVED'),
        };
      case 'stalePartial':
        // Codex's 5-hour window passed its reset time and has not been read again yet.
        return {
          claude: available([
            account('claude-5h', '48', 5 * hour, minutesAhead(130)),
            account('claude-7d', '63', week, daysAheadAtNine(3)),
          ]),
          codex: available([
            account('codex-5h', '96', 5 * hour, minutesAhead(-4)),
            account('codex-7d', '41', week, daysAheadAtNine(4)),
          ]),
          antigravity: unavailable('NOT_SUPPORTED'),
        };
      case 'hidden':
        return {
          claude: unavailable('NOT_AUTHORIZED'),
          codex: unavailable('NOT_OBSERVED'),
          antigravity: unavailable('NOT_SUPPORTED'),
        };
    }
  })();

  return {
    items: Object.entries(readings).map(([providerId, limits]) => ({ providerId, limits })),
  };
}

/** A picker's limits source answering with `limits` (a story's or test's read). */
export function providerLimitsSource(limits: ProviderLimits): ProviderLimitsSource {
  return { queryKey: [{ story: limits }], read: () => Promise.resolve(limits) };
}
