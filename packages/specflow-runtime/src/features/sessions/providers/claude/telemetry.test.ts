import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { launchOwnedProcess } from '../process';
import {
  claudeExtraUsage,
  ClaudeUsageUnsupported,
  claudeUsageWindows,
  readClaudeLimits,
} from './telemetry';
import { claudeLimitWindowId, createClaudeProtocol } from './protocol';
import type { DriverFact } from '../../persistence/protocol';
import { SessionError } from '../../errors';
import { ProviderObservationUnavailable } from '../driver';

/**
 * The `get_usage` answer of Claude Code 2.1.312 on a Max plan, captured on 2026-12-05 from a
 * stream-json process initialized without a prompt (`skip_behaviors: true`), unchanged.
 */
const captured = {
  session: {
    total_cost_usd: 0,
    total_api_duration_ms: 0,
    total_duration_ms: 738,
    total_lines_added: 0,
    total_lines_removed: 0,
    model_usage: {},
  },
  subscription_type: 'max',
  rate_limits_available: true,
  rate_limits: {
    five_hour: {
      utilization: 50,
      utilization_precise: 49.7,
      resets_at: '2026-12-05T17:00:00.052282+00:00',
      limit_dollars: null,
      used_dollars: null,
      remaining_dollars: null,
      locked_reason: null,
    },
    seven_day: {
      utilization: 91,
      utilization_precise: 90.8,
      resets_at: '2026-12-07T16:00:00.052310+00:00',
      limit_dollars: null,
      used_dollars: null,
      remaining_dollars: null,
      locked_reason: null,
    },
    seven_day_oauth_apps: null,
    seven_day_opus: null,
    seven_day_sonnet: null,
    seven_day_cowork: null,
    seven_day_omelette: null,
    tangelo: null,
    iguana_necktie: null,
    omelette_promotional: null,
    nimbus_quill: null,
    cinder_cove: null,
    copper_kite: null,
    brass_thimble: null,
    harbor_lantern: null,
    maple_sundial: null,
    wattle_ember: null,
    promo_credits: null,
    amber_ladder: null,
    granite_teacup: null,
    amber_cistern: null,
    amber_cistern_offer: null,
    juniper_tide: null,
    cedar_ember: null,
    starry_waterfall: null,
    amber_gauge: null,
    pace: null,
    indicator: null,
    message_limit: null,
    usage_scopes: null,
    extra_usage: {
      is_enabled: false,
      monthly_limit: null,
      used_credits: null,
      utilization: null,
      currency: null,
      decimal_places: null,
      disabled_reason: null,
      user_disabled: true,
      spend_limit_reached: false,
      credits_can_pay: 'no',
      credits_ever_enabled: true,
      daily: null,
      weekly: null,
    },
    limits: [
      {
        kind: 'session',
        group: 'session',
        percent: 50,
        severity: 'normal',
        resets_at: '2026-12-05T17:00:00.052282+00:00',
        scope: null,
        is_active: false,
        percent_precise: 49.7,
      },
      {
        kind: 'weekly_all',
        group: 'weekly',
        percent: 91,
        severity: 'critical',
        resets_at: '2026-12-07T16:00:00.052310+00:00',
        scope: null,
        is_active: true,
        percent_precise: 90.8,
      },
      {
        kind: 'weekly_scoped',
        group: 'weekly',
        percent: 0,
        severity: 'normal',
        resets_at: '2026-12-07T16:00:00+00:00',
        scope: { model: { id: null, display_name: 'Fable' }, surface: null },
        is_active: false,
        percent_precise: 0,
      },
    ],
    spend: {
      used: { amount_minor: 0, currency: 'USD', exponent: 2 },
      limit: null,
      percent: 0,
      severity: 'normal',
      enabled: false,
      disabled_reason: null,
      cap: null,
      balance: null,
      auto_reload: null,
      disclaimer:
        'Usage credits cover you when you hit your plan limits. [Learn more](https://support.claude.com/articles/12429409)',
      can_purchase_credits: false,
      can_toggle: false,
    },
    member_dashboard_available: false,
    usage_credits_settings_path: null,
    seven_day_breakdown: {
      as_of: '2026-12-05T14:59:47.074282+00:00',
      window_started_at: '2026-11-30T16:00:00.052310+00:00',
      rows: [
        { key: 'claude_code', display_name: 'Claude Code', percent: 100, percent_of_limit: 91 },
        { key: 'chat', display_name: 'Chats', percent: 0, percent_of_limit: 0 },
        { key: 'cowork', display_name: 'Cowork', percent: 0, percent_of_limit: 0 },
        { key: 'other', display_name: 'Other', percent: 0, percent_of_limit: 0 },
      ],
    },
    weekly_scoped_shares: [
      { limit_index: 2, used_percent_of_weekly: 0, allowance_percent_of_weekly: 50 },
    ],
    model_scoped: [
      { display_name: 'Fable', utilization: 0, resets_at: '2026-12-07T16:00:00+00:00' },
    ],
  },
  behaviors: null,
};

describe('Claude get_usage plan limits', () => {
  it('maps the captured answer to the windows of the native rate_limit_event', async () => {
    const windows = claudeUsageWindows(captured);
    expect(windows).toEqual([
      {
        windowId: claudeLimitWindowId('five_hour'),
        scope: 'account',
        unit: 'percent',
        used: '49.7',
        windowSeconds: 18000,
        resetsAt: '2026-12-05T17:00:00.000Z',
      },
      {
        windowId: claudeLimitWindowId('seven_day'),
        scope: 'account',
        unit: 'percent',
        used: '90.8',
        windowSeconds: 604800,
        resetsAt: '2026-12-07T16:00:00.000Z',
      },
    ]);

    // The same reading through a native event is the same window value, so the store merges them.
    const facts: DriverFact[] = [];
    const sessionId = 'b6d81fa6-d1fc-4841-8241-bc1ae33cbb1f';
    const protocol = createClaudeProtocol((fact) => {
      facts.push(fact);

      return Promise.resolve();
    }, sessionId);
    await protocol.accept(
      JSON.stringify({
        type: 'rate_limit_event',
        session_id: sessionId,
        rate_limit_info: {
          status: 'allowed',
          rateLimitType: 'five_hour',
          utilization: 0.497,
          resetsAt: Date.parse('2026-12-05T17:00:00Z') / 1000,
        },
      }),
    );
    const native = facts.find((fact) => fact.kind === 'measurement');
    expect(native).toMatchObject({ value: { windows: [windows[0]] } });
  });

  it('keeps the precision of rate_limit_event so both sources write one canonical value', () => {
    const windows = (precise: number) =>
      claudeUsageWindows({
        rate_limits: { five_hour: { utilization: 50, utilization_precise: precise } },
      });
    expect(windows(49.7).map((window) => window.used)).toEqual(['49.7']);
    expect(windows(12.0123456789).map((window) => window.used)).toEqual(['12.0123456789']);
    // Finer than an event can express: the documented rounded value is used instead.
    expect(windows(12.01234567891).map((window) => window.used)).toEqual(['50']);
  });

  it('shows a reached limit as reached although its precise value is just under it', () => {
    const windows = claudeUsageWindows({
      rate_limits: { five_hour: { utilization: 100, utilization_precise: 99.7 } },
    });
    expect(windows.map((window) => window.used)).toEqual(['100']);
  });

  it.each([
    ['off, or without credits', { is_enabled: false, disabled_reason: 'out_of_credits' }, 'off'],
    ['on', { is_enabled: true, spend_limit_reached: false }, 'on'],
    ['on with its spend limit reached', { is_enabled: true, spend_limit_reached: true }, 'off'],
    ['not reported', null, undefined],
    ['reported without its state', {}, undefined],
  ])('reads whether extra usage is there: %s', (_what, extra_usage, expected) => {
    expect(claudeExtraUsage({ rate_limits: { extra_usage } })).toBe(expected);
    expect(claudeExtraUsage({ rate_limits: null })).toBeUndefined();
  });

  it('reads no window without a value and refuses an unknown answer shape', () => {
    expect(claudeUsageWindows({ ...captured, rate_limits: null })).toEqual([]);
    expect(
      claudeUsageWindows({
        rate_limits: { five_hour: { utilization: null, resets_at: null }, seven_day: null },
      }),
    ).toEqual([]);
    for (const answer of [
      null,
      [],
      {},
      { rate_limits: 'full' },
      { rate_limits: { five_hour: 3 } },
    ]) {
      expect(() => claudeUsageWindows(answer)).toThrow(ClaudeUsageUnsupported);
    }
  });
});

describe('Claude read-only limits process', () => {
  let root = '';
  afterEach(async () => {
    if (root) {
      await rm(root, { recursive: true, force: true });
    }
  });

  async function read(
    answer: (requestId: string) => Record<string, unknown>,
    before: readonly unknown[] = [],
  ) {
    const ignored: string[] = [];
    root = await mkdtemp(join(tmpdir(), 'claude-usage-'));
    const writes: { request_id: string; request: Record<string, unknown> }[] = [];
    let wake: () => void = () => undefined;
    const dispose = vi.fn(() =>
      Promise.resolve({
        process: { state: 'stopped' as const, reason: 'unverified-tree' as const },
        cleanup: [],
      }),
    );
    const launch: typeof launchOwnedProcess = (options) =>
      Promise.resolve({
        done: Promise.resolve({ code: 0, signal: null }),
        endInput: () => Promise.resolve(),
        dispose,
        write(line) {
          writes.push(JSON.parse(line) as (typeof writes)[number]);
          wake();

          return Promise.resolve();
        },
        endedMidLine: () => false,
        async *lines() {
          for (let index = 0; index < 2; index++) {
            if (writes.length <= index) {
              await new Promise<void>((resolve) => {
                wake = resolve;
              });
            }

            for (const frame of before) {
              yield JSON.stringify(frame);
            }

            const request = writes[index]!;
            yield JSON.stringify(
              request.request.subtype === 'initialize'
                ? {
                    type: 'control_response',
                    response: {
                      subtype: 'success',
                      request_id: request.request_id,
                      response: { claude_code_version: '2.1.312', models: [] },
                    },
                  }
                : { type: 'control_response', response: answer(request.request_id) },
            );
          }

          await options.scope.close();
        },
      });
    const result = readClaudeLimits(
      {
        executable: process.execPath,
        workspace: root,
        temporaryRoot: root,
        environment: { values: {}, sources: {} },
        secrets: [],
        signal: AbortSignal.timeout(5000),
        onIgnored: (kind) => ignored.push(kind),
      },
      launch,
    );

    return { result, writes, dispose, ignored };
  }

  it('initializes without a prompt, asks once without the transcript scan and disposes', async () => {
    const { result, writes, dispose } = await read((requestId) => ({
      subtype: 'success',
      request_id: requestId,
      response: captured,
    }));
    await expect(result).resolves.toMatchObject({
      windows: [{}, {}],
      extraUsage: 'off',
    });
    expect(writes.map((write) => write.request)).toEqual([
      { subtype: 'initialize' },
      { subtype: 'get_usage', skip_behaviors: true },
    ]);
    expect(dispose).toHaveBeenCalledOnce();
  });

  const plan = (requestId: string) => ({
    subtype: 'success',
    request_id: requestId,
    response: captured,
  });

  it('skips the frames Claude writes before its answers', async () => {
    const { result, ignored } = await read(plan, [
      { type: 'system', subtype: 'ui_invalidate' },
      { type: 'future_frame' },
    ]);
    expect((await result).windows).toHaveLength(2);
    expect(ignored).toEqual(['future_frame']);
  });

  it.each([
    ['an answer to another request', { type: 'control_response', response: plan('other') }],
    ['a frame without a type', { subtype: 'x' }],
  ])('refuses %s', async (_name, frame) => {
    const { result, dispose } = await read(plan, [frame]);
    await expect(result).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(dispose).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'a context that refuses it',
      { subtype: 'error', error: 'get_usage is not supported in this context' },
      ClaudeUsageUnsupported,
    ],
    [
      'an older CLI',
      { subtype: 'error', error: 'Unsupported control request subtype: get_usage' },
      ClaudeUsageUnsupported,
    ],
    [
      'an answer of another shape',
      { subtype: 'success', response: { usage: 1 } },
      ClaudeUsageUnsupported,
    ],
    // Any other error is a failed read, never "unsupported".
    [
      'a usage fetch error',
      { subtype: 'error', error: 'get_usage failed: 429 Too Many Requests' },
      SessionError,
    ],
    [
      'no plan limits now',
      { subtype: 'success', response: { ...captured, rate_limits: null } },
      ProviderObservationUnavailable,
    ],
  ] as const)('degrades on %s and still disposes', async (_name, response, error) => {
    const { result, dispose } = await read((requestId) => ({ ...response, request_id: requestId }));
    await expect(result).rejects.toBeInstanceOf(error);
    expect(dispose).toHaveBeenCalledOnce();
  });
});
