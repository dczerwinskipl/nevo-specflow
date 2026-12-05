import { describe, expect, it } from 'vitest';
import type { TelemetryLimitWindow } from '@nevo/specflow-contracts/sessions';
import { selectLimitWindows, type LimitsReading } from './limitWindows';

const now = Date.parse('2026-12-05T12:00:00Z');
const hour = 3600;
const week = 7 * 24 * hour;

function percent(
  windowId: string,
  used: string,
  windowSeconds: number,
  extra: Partial<TelemetryLimitWindow> = {},
): TelemetryLimitWindow {
  return {
    windowId,
    scope: 'account',
    unit: 'percent',
    used,
    windowSeconds,
    ...extra,
  } as TelemetryLimitWindow;
}

function reading(
  windows: TelemetryLimitWindow[],
  freshness: 'fresh' | 'stale' = 'fresh',
): LimitsReading {
  return { status: 'available', freshness, refreshable: true, value: { windows } };
}

const shownIds = (selection: ReturnType<typeof selectLimitWindows>) =>
  selection?.shown.map((entry) => entry.window.windowId);

describe('selectLimitWindows', () => {
  it('shows the most used window per length, shortest length first', () => {
    const selection = selectLimitWindows(
      reading([
        percent('weekly', '65', week),
        percent('gemini-5h', '100', 5 * hour, { scope: 'model', modelGroup: 'Gemini Models' }),
        percent('claude-5h', '20', 5 * hour, { scope: 'model', modelGroup: 'Claude/GPT Models' }),
      ]),
      now,
    );

    expect(shownIds(selection)).toEqual(['gemini-5h', 'weekly']);
    expect(selection?.hidden).toBe(1);
  });

  it('compares used shares as exact decimals, not floats', () => {
    // Both are 1.0 as floats; the first is used more by one token.
    const big = (windowId: string, used: string) =>
      ({
        windowId,
        scope: 'account',
        unit: 'tokens',
        used,
        limit: '9007199254740994',
        windowSeconds: 5 * hour,
      }) as TelemetryLimitWindow;
    const selection = selectLimitWindows(
      reading([big('less', '9007199254740992'), big('more', '9007199254740993')]),
      now,
    );

    expect(shownIds(selection)).toEqual(['more']);
    // Not reached yet, so never shown as 100%.
    expect(selection?.shown[0]?.percentage).toBe(99);
    expect(
      shownIds(
        selectLimitWindows(
          reading([
            percent('a', '93.000000000001', 5 * hour),
            percent('b', '93.000000000002', 5 * hour),
          ]),
          now,
        ),
      ),
    ).toEqual(['b']);
  });

  it('keeps the earlier window on a tie and reads a remaining-only percent as used', () => {
    expect(
      shownIds(
        selectLimitWindows(
          reading([
            percent('first', '40', 5 * hour),
            percent('second', '40.000', 5 * hour),
            {
              windowId: 'remaining',
              scope: 'account',
              unit: 'percent',
              remaining: '35',
              windowSeconds: week,
            },
          ]),
          now,
        ),
      ),
    ).toEqual(['first', 'remaining']);
  });

  it('leaves out a model window without its group name, never showing it unlabelled', () => {
    const selection = selectLimitWindows(
      reading([
        percent('unnamed', '100', 5 * hour, { scope: 'model', modelId: 'gemini' }),
        percent('account', '10', 5 * hour),
      ]),
      now,
    );

    expect(shownIds(selection)).toEqual(['account']);
    expect(selection?.hidden).toBe(0);
  });

  it('takes the tier and the near limit from the shown percent', () => {
    const tiers = selectLimitWindows(
      reading([
        percent('a', '69.4', 1 * hour),
        percent('b', '69.5', 2 * hour),
        percent('c', '89.4', 3 * hour),
        percent('d', '89.5', 4 * hour),
        percent('e', '99.9', 5 * hour),
      ]),
      now,
    )?.shown.map((entry) => [entry.percentage, entry.tone, entry.nearLimit]);

    expect(tiers).toEqual([
      [69, 'default', false],
      [70, 'attention', false],
      [89, 'attention', false],
      [90, 'danger', true],
      // Not reached: never shown as 100%.
      [99, 'danger', true],
    ]);
  });

  it('marks every window of a stale reading, and only a window whose reset has passed otherwise', () => {
    const windows = [
      percent('five', '48', 5 * hour, { resetsAt: '2026-12-05T11:30:00Z' }),
      percent('week', '93', week, { resetsAt: '2026-12-06T09:00:00Z' }),
    ];

    expect(selectLimitWindows(reading(windows, 'stale'), now)?.shown.map((e) => e.stale)).toEqual([
      true,
      true,
    ]);

    const partial = selectLimitWindows(reading(windows), now)?.shown;
    expect(partial?.map((entry) => entry.stale)).toEqual([true, false]);
    // A passed reset time is not offered as when the window resets.
    expect(partial?.map((entry) => entry.resetsAt)).toEqual([undefined, '2026-12-06T09:00:00Z']);
  });

  it('turns a fresh reading stale once its staleAt has passed', () => {
    const windows = [percent('five', '48', 5 * hour)];
    const withStaleAt = (staleAt: string): LimitsReading => ({ ...reading(windows), staleAt });

    expect(selectLimitWindows(withStaleAt('2026-12-05T12:05:00Z'), now)?.shown[0]?.stale).toBe(
      false,
    );
    expect(selectLimitWindows(withStaleAt('2026-12-05T11:59:00Z'), now)?.shown[0]?.stale).toBe(
      true,
    );
  });

  it('leaves out a window without a length: its id is never a name', () => {
    const hashId = 'a'.repeat(64);
    const selection = selectLimitWindows(
      reading([
        {
          windowId: hashId,
          scope: 'account',
          unit: 'percent',
          used: '100',
        },
        percent('five', '10', 5 * hour),
      ]),
      now,
    );

    expect(shownIds(selection)).toEqual(['five']);
    expect(selection?.hidden).toBe(0);
    expect(
      selectLimitWindows(
        reading([
          {
            windowId: hashId,
            scope: 'account',
            unit: 'percent',
            used: '5',
          },
        ]),
        now,
      ),
    ).toBeUndefined();
  });

  it('shows nothing for an unavailable reading or one without a used share', () => {
    expect(
      selectLimitWindows(
        {
          status: 'unavailable',
          freshness: 'unknown',
          reason: 'NOT_AUTHORIZED',
          refreshable: false,
        },
        now,
      ),
    ).toBeUndefined();
    expect(selectLimitWindows(reading([]), now)).toBeUndefined();
    expect(
      selectLimitWindows(
        reading([
          {
            windowId: 'limit-only',
            scope: 'account',
            unit: 'tokens',
            limit: '1000',
            windowSeconds: hour,
          },
        ]),
        now,
      ),
    ).toBeUndefined();
  });
});
