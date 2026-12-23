import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { probeClaude } from './probe';
import type { launchOwnedProcess } from '../process';

let root = '';
afterEach(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true });
  }
});

const answer = (requestId: unknown, fields: Record<string, unknown> = {}) => ({
  type: 'control_response',
  response: {
    subtype: 'success',
    request_id: requestId,
    response: {
      claude_code_version: '9.0.0',
      models: [{ value: 'default', displayName: 'Native default' }],
    },
    ...fields,
  },
});
/** Claude 2.1.355 writes this before its answer with a fresh profile. */
const redraw = { type: 'system', subtype: 'ui_invalidate' };
const scenarios: Record<
  string,
  { frames: (requestId: unknown) => unknown[]; reasonCode?: string; ignored?: string[] }
> = {
  compatible: { frames: (id) => [answer(id)] },
  'other frames before the answer': {
    frames: (id) => [redraw, { type: 'future_frame' }, { type: 'future_frame' }, answer(id)],
    ignored: ['future_frame'],
  },
  'no answer': { frames: () => [redraw], reasonCode: 'PROBE_FAILED' },
  'a frame without a type': {
    frames: (id) => [{ subtype: 'x' }, answer(id)],
    reasonCode: 'PROTOCOL_UNSUPPORTED',
  },
  'output that is no JSON': { frames: () => ['{'], reasonCode: 'PROTOCOL_UNSUPPORTED' },
  'an error answer': {
    frames: (id) => [answer(id, { subtype: 'error' })],
    reasonCode: 'PROTOCOL_UNSUPPORTED',
  },
  'an answer to another request': {
    frames: (id) => [answer('other'), answer(id)],
    reasonCode: 'PROTOCOL_UNSUPPORTED',
  },
  'uncertain-settlement': {
    frames: (id) => [answer(id)],
    reasonCode: 'PROCESS_SETTLEMENT_UNVERIFIED',
  },
};

it.each(Object.keys(scenarios))(
  'bounds unpaid discovery and disposes its process: %s',
  async (scenario) => {
    root = await mkdtemp(join(tmpdir(), 'claude-probe-'));
    const { frames, reasonCode, ignored = [] } = scenarios[scenario]!;
    const seen: string[] = [];
    const writes: Record<string, unknown>[] = [];
    const dispose = vi.fn(() =>
      Promise.resolve({
        process: {
          state: scenario === 'uncertain-settlement' ? ('unknown' as const) : ('stopped' as const),
          reason: 'unverified-tree' as const,
        },
        cleanup: [],
      }),
    );
    const launch: typeof launchOwnedProcess = (options) =>
      Promise.resolve({
        done: Promise.resolve({ code: 0, signal: null }),
        endInput: () => Promise.resolve(),
        dispose,
        write(line) {
          writes.push(JSON.parse(line) as Record<string, unknown>);

          return Promise.resolve();
        },
        endedMidLine: () => false,
        async *lines() {
          for (const frame of frames(writes[0]!.request_id)) {
            yield typeof frame === 'string' ? frame : JSON.stringify(frame);
          }

          await options.scope.close();
        },
      });
    const request = probeClaude(
      {
        executable: process.execPath,
        workspace: root,
        temporaryRoot: root,
        environment: { values: {}, sources: {} },
        secrets: [],
        signal: new AbortController().signal,
        onIgnored: (kind) => seen.push(kind),
      },
      launch,
    );
    if (!reasonCode) {
      expect(await request).toMatchObject({ version: '9.0.0' });
    } else {
      await expect(request).rejects.toMatchObject({ reasonCode });
    }

    expect(seen).toEqual(ignored);

    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      type: 'control_request',
      request: { subtype: 'initialize' },
    });
    expect(dispose).toHaveBeenCalledOnce();
  },
);
