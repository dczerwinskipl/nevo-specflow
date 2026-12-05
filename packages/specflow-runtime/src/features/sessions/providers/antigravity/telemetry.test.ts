import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { launchOwnedProcess } from '../process';
import { SessionError } from '../../errors';
import { ProviderObservationUnavailable } from '../driver';
import type { AntigravityInstallation } from './installation';
import {
  AntigravityUsageUnsupported,
  antigravityLimitWindowId,
  antigravityUsageSupported,
  antigravityUsageWindows,
  readAntigravityLimits,
} from './telemetry';

/**
 * The `agy usage --json` answer of Antigravity CLI 1.5.25, captured on 2026-12-05 (descriptions
 * shortened): no conversation, no Turn, no tokens.
 */
const captured = {
  conversation_id: '',
  status: 'SUCCESS',
  response:
    'Gemini Models\tWeekly Limit Remaining\t100%\t2026-12-12T11:44:54Z\nGemini Models\tFive Hour Limit Remaining\t100%\t2026-12-05T16:44:54Z\nClaude and GPT models\tWeekly Limit Remaining\t100%\t1970-01-01T00:00:00Z\nClaude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z\n',
  duration_seconds: 0,
  num_turns: 0,
  usage: {
    input_tokens: 0,
    output_tokens: 0,
    thinking_tokens: 0,
    cache_read_tokens: 0,
    total_tokens: 0,
  },
  command: {
    name: 'usage',
    data: {
      description: 'Within each group, models share a weekly limit and a 5-hour limit. ...',
      groups: [
        {
          name: 'Gemini Models',
          description: 'Models within this group: Gemini 4 Neon, ...',
          buckets: [
            {
              id: 'gemini-weekly',
              name: 'Weekly Limit Remaining',
              description: '...',
              window: 'weekly',
              remaining_fraction: 0.999055802822113,
              reset_time: '2026-12-12T11:44:54Z',
            },
            {
              id: 'gemini-5h',
              name: 'Five Hour Limit Remaining',
              description: '...',
              window: '5h',
              remaining_fraction: 0.9962232708930969,
              reset_time: '2026-12-05T16:44:54Z',
            },
          ],
        },
        {
          name: 'Claude and GPT models',
          description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5',
          buckets: [
            {
              id: '3p-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 1,
              reset_time: '1970-01-01T00:00:00Z',
            },
            {
              id: '3p-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 1,
              reset_time: '1970-01-01T00:00:00Z',
            },
          ],
        },
      ],
    },
  },
};

type Answer = typeof captured;
const withBuckets = (
  change: (buckets: Record<string, unknown>[]) => Record<string, unknown>[],
): Answer => {
  const answer = structuredClone(captured);
  answer.command.data.groups[0]!.buckets = change(
    answer.command.data.groups[0]!.buckets,
  ) as Answer['command']['data']['groups'][number]['buckets'];

  return answer;
};

describe('Antigravity usage limits', () => {
  it('maps the captured answer to model-group windows of used percentage, exact decimal', () => {
    expect(antigravityUsageWindows(captured)).toEqual([
      {
        windowId: antigravityLimitWindowId('gemini-weekly'),
        scope: 'model',
        modelGroup: 'Gemini Models',
        unit: 'percent',
        // 100 minus the remaining fraction in exact decimal (truncated at its 12th digit).
        used: '0.0944197178',
        windowSeconds: 604800,
        resetsAt: '2026-12-12T11:44:54.000Z',
      },
      {
        windowId: antigravityLimitWindowId('gemini-5h'),
        scope: 'model',
        modelGroup: 'Gemini Models',
        unit: 'percent',
        used: '0.3776729107',
        windowSeconds: 18000,
        resetsAt: '2026-12-05T16:44:54.000Z',
      },
      // The epoch reset time is the CLI's "no window running": the reset is unknown.
      {
        windowId: antigravityLimitWindowId('3p-weekly'),
        scope: 'model',
        modelGroup: 'Claude and GPT models',
        unit: 'percent',
        used: '0',
        windowSeconds: 604800,
      },
      {
        windowId: antigravityLimitWindowId('3p-5h'),
        scope: 'model',
        modelGroup: 'Claude and GPT models',
        unit: 'percent',
        used: '0',
        windowSeconds: 18000,
      },
    ]);
  });

  it('drops a group label the contract cannot carry and keeps its windows', () => {
    const labelled = (name: string) => {
      const answer = structuredClone(captured);
      answer.command.data.groups[0]!.name = name;

      return antigravityUsageWindows(answer)[0]!;
    };

    expect(labelled('  Gemini Models ').modelGroup).toBe('Gemini Models');
    for (const name of ['x'.repeat(129), 'Gemini\u202EModels', 'Gemini\u200BModels', 'a\nb', '']) {
      expect(labelled(name)).not.toHaveProperty('modelGroup');
      expect(labelled(name).used).toBe('0.0944197178');
    }

    // 128 UTF-16 code units, as the contract counts.
    expect(labelled('ż'.repeat(128)).modelGroup).toHaveLength(128);
  });

  it('skips windows of unknown length or without a value, never as zero', () => {
    const windows = antigravityUsageWindows(
      withBuckets((buckets) => [
        { ...buckets[0], window: 'monthly' },
        { ...buckets[1], remaining_fraction: null },
        { id: 'gemini-tiny', window: '5h', remaining_fraction: 1e-7 },
        { id: 'gemini-zero', window: 'weekly', remaining_fraction: 0 },
      ]),
    );
    expect(windows.slice(0, 2).map((window) => window.used)).toEqual(['99.99999', '100']);
    expect(windows).toHaveLength(4);
    // An answer whose groups report nothing now is no reading, not zero.
    expect(
      antigravityUsageWindows({
        ...captured,
        command: { name: 'usage', data: { groups: [] } },
      }),
    ).toEqual([]);
  });

  it.each([
    ['another shape', { ...captured, command: { name: 'usage', data: {} } }],
    ['another command', { ...captured, command: { ...captured.command, name: 'models' } }],
    ['a conversation', { ...captured, conversation_id: 'started' }],
    ['a Turn', { ...captured, num_turns: 1 }],
    [
      'a remaining fraction above one',
      withBuckets((buckets) => [{ ...buckets[0], remaining_fraction: 1.5 }]),
    ],
    ['a textual fraction', withBuckets((buckets) => [{ ...buckets[0], remaining_fraction: '1' }])],
    ['a repeated bucket', withBuckets((buckets) => [buckets[0]!, buckets[0]!])],
    ['a bucket without an id', withBuckets((buckets) => [{ ...buckets[0], id: undefined }])],
  ])('refuses %s as unsupported', (_name, answer) => {
    expect(() => antigravityUsageWindows(answer)).toThrow(AntigravityUsageUnsupported);
  });

  it('asks only a CLI of 1.5.22 or later, never one of unknown version', () => {
    expect(antigravityUsageSupported('1.5.25')).toBe(true);
    expect(antigravityUsageSupported('1.5.22')).toBe(true);
    expect(antigravityUsageSupported('2.0.0')).toBe(true);
    expect(antigravityUsageSupported('1.5.21')).toBe(false);
    expect(antigravityUsageSupported('1.5.22-beta.1')).toBe(false);
    expect(antigravityUsageSupported(undefined)).toBe(false);
    expect(antigravityUsageSupported('not a version')).toBe(false);
  });
});

describe('Antigravity read-only usage process', () => {
  let root = '';
  afterEach(async () => {
    if (root) {
      await rm(root, { recursive: true, force: true });
    }
  });

  async function read(output: string[], code = 0) {
    root = await mkdtemp(join(tmpdir(), 'agy-usage-'));
    const workspace = join(root, 'workspace');
    const launched: Parameters<typeof launchOwnedProcess>[0][] = [];
    const dispose = vi.fn(() =>
      Promise.resolve({
        process: { state: 'stopped' as const, reason: 'unverified-tree' as const },
        cleanup: [],
      }),
    );
    const launch = ((options: Parameters<typeof launchOwnedProcess>[0]) => {
      launched.push(options);

      return Promise.resolve({
        done: Promise.resolve({ code, signal: null }),
        dispose: async () => {
          await options.scope.close();

          return dispose();
        },
        // eslint-disable-next-line @typescript-eslint/require-await
        async *lines() {
          yield* output;
        },
      });
    }) as unknown as typeof launchOwnedProcess;
    const installation = {
      executable: join(root, 'agy.exe'),
      accountScope: 'account',
      authenticationFingerprint: 'login',
      sha256: 'build',
      fingerprint: 'fingerprint',
      workspace,
      homeRoot: join(root, 'private'),
      host: { SYSTEMROOT: root },
    } as unknown as AntigravityInstallation;
    await (await import('node:fs/promises')).mkdir(workspace);
    const result = readAntigravityLimits(
      { installation, temporaryRoot: join(root, 'temporary'), signal: AbortSignal.timeout(5000) },
      launch,
    );

    return { result, launched, dispose, root };
  }

  it('runs `agy usage --json` once from an empty folder in a disposable private profile', async () => {
    const { result, launched, dispose } = await read([JSON.stringify(captured)]);
    await expect(result).resolves.toHaveLength(4);
    expect(launched).toHaveLength(1);
    const options = launched[0]!;
    expect(options.args).toEqual(['usage', '--json']);
    expect(options.cwd.startsWith(join(root, 'temporary'))).toBe(true);
    // The managed profile, with the updater off, never the user's home.
    expect(options.environment.values).toMatchObject({ AGY_CLI_DISABLE_AUTO_UPDATE: 'true' });
    expect(options.environment.values.HOME!.startsWith(join(root, 'private'))).toBe(true);
    expect(dispose).toHaveBeenCalledOnce();
    // Neither the profile nor the folder outlives the read.
    expect(await readdir(join(root, 'private'))).toEqual([]);
    expect(await readdir(join(root, 'temporary'))).toEqual([]);
  });

  it.each([
    ['a non-zero exit', [JSON.stringify(captured)], 1, SessionError],
    [
      'an answer that is not SUCCESS',
      [JSON.stringify({ ...captured, status: 'ERROR' })],
      0,
      SessionError,
    ],
    ['an answer that is not JSON', ['Usage: agy [command]'], 0, AntigravityUsageUnsupported],
    // Size is no schema change: too large is a failed read, as a line over the frame bound.
    [
      'an answer that is too large',
      ['x'.repeat(200 * 1024), 'x'.repeat(100 * 1024)],
      0,
      SessionError,
    ],
    [
      'no reading now',
      [JSON.stringify({ ...captured, command: { name: 'usage', data: { groups: [] } } })],
      0,
      ProviderObservationUnavailable,
    ],
  ] as const)('degrades on %s and still disposes', async (_name, output, code, error) => {
    const { result, dispose } = await read([...output], code);
    await expect(result).rejects.toBeInstanceOf(error);
    expect(dispose).toHaveBeenCalledOnce();
  });
});
