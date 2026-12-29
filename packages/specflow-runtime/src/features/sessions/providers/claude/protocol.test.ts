import { describe, expect, it } from 'vitest';
import type { DriverFact } from '../../persistence/protocol';
import { validateDriverFact } from '../facts';
import { claudeLimitHasRoom, claudeLimitWindowId, createClaudeProtocol } from './protocol';

const sessionId = 'b6d81fa6-d1fc-4841-8241-bc1ae33cbb1f';
function fixture(allowedTools?: readonly string[], freshContext = false) {
  const facts: DriverFact[] = [];
  const protocol = createClaudeProtocol(
    (fact) => {
      validateDriverFact(fact);
      facts.push(fact);

      return Promise.resolve();
    },
    sessionId,
    allowedTools,
    freshContext,
  );
  const accept = (frame: unknown) => protocol.accept(JSON.stringify(frame));
  const assistant = (id: string, content: unknown[]) =>
    accept({
      type: 'assistant',
      uuid: id,
      session_id: sessionId,
      message: { id, content },
    });
  const result = (extra: Record<string, unknown> = {}) =>
    accept({
      type: 'result',
      session_id: sessionId,
      subtype: 'success',
      is_error: false,
      ...extra,
    });

  return { facts, protocol, accept, assistant, result };
}

describe('Claude full-message protocol', () => {
  it('keeps of a read artifact its line of facts, never the content', async () => {
    const name = 'mcp__specflow-artifacts__read_artifact';
    const f = fixture([name]);
    await f.assistant('m1', [{ type: 'tool_use', id: 'tool-1', name, input: { id: 'x' } }]);
    const facts =
      '{"id":"x","version":1,"type":"markdown","title":"Plan","mediaType":"text/markdown","bytes":9}';
    const content = [facts, '# Content'].map((text) => ({ type: 'text', text }));
    await f.accept({
      type: 'user',
      uuid: 'u1',
      session_id: sessionId,
      message: { content: [{ type: 'tool_result', tool_use_id: 'tool-1', content }] },
    });
    expect(f.facts).toContainEqual(
      expect.objectContaining({ channel: 'tool-output', text: facts }),
    );
    expect(f.facts).toContainEqual(
      expect.objectContaining({ kind: 'action-update', subject: 'Plan' }),
    );
    expect(JSON.stringify(f.facts)).not.toContain('# Content');
  });
  it('ignores the post-turn summary Claude Code 2.1.312 sends before its result', async () => {
    const f = fixture();
    await f.accept({
      type: 'system',
      subtype: 'post_turn_summary',
      summarizes_uuid: '00000000-0000-4000-8000-000000000002',
      status_category: 'completed',
      status_detail: 'replied as requested',
      needs_action: '',
      uuid: '00000000-0000-4000-8000-000000000003',
      session_id: sessionId,
    });
    await f.result({ result: 'ok' });
    expect(f.protocol.terminal).toBe(true);
    expect(JSON.stringify(f.facts)).not.toContain('replied as requested');
  });
  it('maps documented Claude account quota fractions without inferring consumption from status', async () => {
    const f = fixture();
    for (const rateLimitType of ['five_hour', 'seven_day']) {
      await f.accept({
        type: 'rate_limit_event',
        uuid: rateLimitType,
        session_id: sessionId,
        rate_limit_info: {
          status: 'allowed_warning',
          utilization: 0.563,
          rateLimitType,
          resetsAt: 1730947200,
          privateLabel: 'never published',
        },
      });
    }

    const samples = f.facts.filter(
      (fact) => fact.kind === 'measurement' && fact.metric === 'limits',
    );
    expect(samples.every((sample) => sample.windowUpdate === true)).toBe(true);
    expect(samples.map((sample) => sample.value.windows[0])).toEqual([
      {
        windowId: expect.any(String) as string,
        scope: 'account',
        unit: 'percent',
        used: '56.3',
        windowSeconds: 18000,
        resetsAt: '2024-11-07T02:40:00.000Z',
      },
      {
        windowId: expect.any(String) as string,
        scope: 'account',
        unit: 'percent',
        used: '56.3',
        windowSeconds: 604800,
        resetsAt: '2024-11-07T02:40:00.000Z',
      },
    ]);
    expect(samples[0]!.value.windows[0]!.windowId).not.toBe(samples[1]!.value.windows[0]!.windowId);
    expect(JSON.stringify(samples)).not.toMatch(/never published|session_id/);
    expect(f.protocol.terminal).toBe(false);
  });

  it('leaves unsupported or incomplete Claude quota events unavailable', async () => {
    const f = fixture();
    for (const info of [
      { status: 'rejected', rateLimitType: 'five_hour' },
      { status: 'allowed', utilization: 0 },
      { status: 'allowed', utilization: -0.1, rateLimitType: 'five_hour' },
      { status: 'allowed', utilization: 1.01, rateLimitType: 'five_hour' },
      { status: 'allowed', utilization: 0.5, rateLimitType: 'unknown' },
      { status: 'allowed', utilization: 0.5, rateLimitType: 'seven_day_opus' },
      { status: 'allowed', utilization: 0.5, rateLimitType: 'overage' },
      { status: 'allowed', utilization: 0.5, rateLimitType: 'five_hour', resetsAt: 1730947200000 },
    ]) {
      await f.accept({ type: 'rate_limit_event', rate_limit_info: info, session_id: sessionId });
    }

    await f.accept({
      type: 'rate_limit_event',
      rateLimitInfo: { status: 'allowed', utilization: 0.5, rateLimitType: 'five_hour' },
      session_id: sessionId,
    });
    expect(f.facts.filter((fact) => fact.kind === 'measurement')).toEqual([]);
  });
  it('preserves native cumulative USD cost and cache creation without inferring a resumed baseline', async () => {
    const f = fixture();
    await f.result({ total_cost_usd: 1e-7, usage: { cache_creation_input_tokens: 12 } });
    expect(f.facts.filter((fact) => fact.kind === 'measurement')).toEqual([
      {
        kind: 'measurement',
        metric: 'cost',
        sampleId: 'claude-result-cost',
        basis: 'session-cumulative',
        value: {
          currency: 'USD',
          amount: '0.0000001',
          basis: 'provider-reported',
          meaning: 'api-equivalent',
        },
      },
    ]);
    expect(f.facts.find((fact) => fact.kind === 'usage')).toMatchObject({
      counters: { cacheWriteTokens: 12 },
    });
    const fresh = fixture(undefined, true);
    await fresh.result({ total_cost_usd: 0.25 });
    const costFacts = fresh.facts.filter(
      (fact) => fact.kind === 'measurement' && fact.metric === 'cost',
    );
    expect(costFacts.map((fact) => fact.baseline)).toEqual([true, undefined]);
    expect(
      fresh.facts.filter((fact) => fact.kind === 'measurement').map((fact) => fact.value),
    ).toEqual([
      { currency: 'USD', amount: '0', basis: 'provider-reported', meaning: 'api-equivalent' },
      { currency: 'USD', amount: '0.25', basis: 'provider-reported', meaning: 'api-equivalent' },
    ]);
  });

  it('maps a real Claude Code 2.x result usage per invocation, never the cumulative modelUsage', async () => {
    // Captured from `claude -p --output-format json` and its `--resume` (2026-12-05).
    const usage = (input: number, cacheWrite: number, cacheRead: number) => ({
      input_tokens: input,
      cache_creation_input_tokens: cacheWrite,
      cache_read_input_tokens: cacheRead,
      output_tokens: 4,
      output_tokens_details: { thinking_tokens: 0 },
      server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 },
      service_tier: 'standard',
      cache_creation: { ephemeral_1h_input_tokens: cacheWrite, ephemeral_5m_input_tokens: 0 },
      inference_geo: 'global',
      iterations: [
        {
          input_tokens: input,
          output_tokens: 4,
          cache_read_input_tokens: cacheRead,
          cache_creation_input_tokens: cacheWrite,
          cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: cacheWrite },
          type: 'message',
        },
      ],
      speed: 'standard',
      fallback_credit: null,
    });
    const modelUsage = (inputTokens: number) => ({
      'claude-opus-5-5': { inputTokens, outputTokens: 8, cacheReadInputTokens: 3088 },
    });
    const first = fixture(undefined, true);
    await first.result({
      usage: usage(2, 2199, 649),
      modelUsage: modelUsage(2),
      total_cost_usd: 0.0089049,
    });
    const resumed = fixture();
    await resumed.result({
      usage: usage(4, 424, 2439),
      modelUsage: modelUsage(6),
      total_cost_usd: 0.0108928,
    });
    expect([first, resumed].map((f) => f.facts.filter((fact) => fact.kind === 'usage'))).toEqual([
      [
        {
          kind: 'usage',
          sampleId: 'claude-result',
          basis: 'turn-total',
          counters: { inputTokens: 2, outputTokens: 4, cachedTokens: 649, cacheWriteTokens: 2199 },
        },
      ],
      [
        {
          kind: 'usage',
          sampleId: 'claude-result',
          basis: 'turn-total',
          counters: { inputTokens: 4, outputTokens: 4, cachedTokens: 2439, cacheWriteTokens: 424 },
        },
      ],
    ]);
    // The resumed cost stays cumulative and is differenced against the persisted baseline.
    expect(resumed.facts).toContainEqual(
      expect.objectContaining({ metric: 'cost', basis: 'session-cumulative' }),
    );
  });

  it('sums a reopened Turn only over counters every one of its results reported', async () => {
    const f = fixture();
    await f.result({ usage: { input_tokens: 12, cache_read_input_tokens: 300, output_tokens: 7 } });
    await f.protocol.reopen();
    await f.result({
      usage: { input_tokens: 8, cache_creation_input_tokens: 40, output_tokens: 3 },
    });
    await f.protocol.reopen();
    await f.result({ usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 9 } });
    await f.protocol.reopen();
    await f.result({ result: 'no usage reported' });
    const usage = f.facts.flatMap((fact) => (fact.kind === 'usage' ? [fact] : []));
    expect(usage.map((fact) => [fact.sampleId, fact.basis, fact.counters])).toEqual([
      ['claude-result', 'turn-total', { inputTokens: 12, outputTokens: 7, cachedTokens: 300 }],
      // Each reopened round makes the Turn's usage unknown until its result reports.
      ['claude-reopen:2', 'turn-total', {}],
      // Missing is not zero: cache reads and writes are each unknown for the Turn.
      ['claude-result:2', 'turn-total', { inputTokens: 20, outputTokens: 10 }],
      ['claude-reopen:3', 'turn-total', {}],
      ['claude-result:3', 'turn-total', { inputTokens: 21, outputTokens: 11 }],
      ['claude-reopen:4', 'turn-total', {}],
      // A result without usage leaves every counter of the Turn unknown.
      ['claude-result:4', 'turn-total', {}],
    ]);
  });

  it.each([-1, Infinity, '0.1', 1e-13, 0.1234567890123])(
    'omits invalid or unrepresentable optional money without losing the result: %s',
    async (total_cost_usd) => {
      const f = fixture();
      await f.result({ total_cost_usd });
      expect(f.facts.filter((fact) => fact.kind === 'measurement')).toEqual([]);
      expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
    },
  );
  it('accepts foreground tool progress with internal IDs without changing tool state or usage', async () => {
    const f = fixture(['Bash']);
    await f.assistant('command', [
      { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'echo test' } },
    ]);
    const before = f.facts.length;
    for (let at = 0; at < 4100; at++) {
      await f.accept({
        type: 'tool_progress',
        uuid: 'progress-' + at,
        session_id: sessionId,
        tool_use_id: 'bash-progress-1',
        tool_name: 'Bash',
        parent_tool_use_id: null,
        elapsed_time_seconds: at,
        task_id: 'task-1',
        heartbeat: true,
      });
    }

    expect(f.facts).toHaveLength(before); // No canonical progress writes.
    expect(f.protocol.terminal).toBe(false);
    await f.accept({
      type: 'user',
      session_id: sessionId,
      message: { content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'test' }] },
    });
    await f.result({ result: 'Done' });
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });
  it.each([
    { tool_name: 'Agent' },
    { parent_tool_use_id: 'agent-1' },
    { subagent_type: 'explore' },
    { heartbeat: 'true' },
    { elapsed_time_seconds: 0.5 },
    { task_id: 123 },
    { session_id: 'other' },
  ])('rejects unsupported tool progress without mutating lifecycle: %j', async (change) => {
    const f = fixture(['Bash']);
    await expect(
      f.accept({
        type: 'tool_progress',
        uuid: 'progress-1',
        session_id: sessionId,
        tool_use_id: 'bash-progress-1',
        tool_name: 'Bash',
        parent_tool_use_id: null,
        elapsed_time_seconds: 1,
        ...change,
      }),
    ).rejects.toThrow();
    expect(f.facts.some((fact) => fact.kind === 'usage' || fact.kind === 'outcome')).toBe(false);
  });
  // Recorded from Claude Code 2.1.312: a foreground Bash call that runs past 30 s reports a
  // heartbeat whose parent is that call itself.
  const heartbeat = {
    type: 'tool_progress',
    uuid: 'dbda0cb5-051f-44b8-9393-4407319dbdac',
    session_id: sessionId,
    tool_use_id: 'tool-1-heartbeat-0',
    tool_name: 'Bash',
    parent_tool_use_id: 'tool-1',
    elapsed_time_seconds: 30,
    heartbeat: true,
  };
  it('accepts the heartbeat of a long-running open tool call', async () => {
    const f = fixture(['Bash']);
    await f.assistant('command', [
      { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'sleep 60' } },
    ]);
    const before = f.facts.length;
    await f.accept(heartbeat);
    await f.accept({ ...heartbeat, uuid: 'heartbeat-1', tool_use_id: 'tool-1-heartbeat-1' });
    expect(f.facts).toHaveLength(before);
    await f.accept({
      type: 'user',
      session_id: sessionId,
      message: { content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'slept' }] },
    });
    await f.result({ result: 'Done' });
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });
  it.each([
    { parent_tool_use_id: 'tool-2' },
    { heartbeat: false },
    { heartbeat: undefined },
    { tool_name: 'Read' },
    { tool_use_id: 'tool-1' },
    { tool_use_id: 'tool-2-heartbeat-0' },
  ])('rejects a heartbeat that is not of an open call of this Turn: %j', async (change) => {
    const f = fixture(['Bash', 'Read']);
    await f.assistant('command', [
      { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'sleep 60' } },
    ]);
    await expect(f.accept({ ...heartbeat, ...change })).rejects.toThrow();
  });
  // Recorded from Claude Code 2.1.312 under --restricted: a Write outside the working directory.
  const denied = {
    type: 'system',
    subtype: 'permission_denied',
    uuid: 'denied-1',
    session_id: sessionId,
    tool_name: 'Write',
    tool_use_id: 'tool-1',
    decision_reason_type: 'other',
    decision_reason: '--restricted: path outside the working directory',
    message: 'C:\\Temp\\t1.md is outside C:\\work; --restricted confines the file tools.',
  };
  it('goes on after Claude denied a call to a tool the Turn does not have', async () => {
    const f = fixture(['Read']);
    await f.assistant('write', [{ type: 'tool_use', id: 'tool-1', name: 'Write', input: {} }]);
    await f.accept(denied);
    await f.accept({
      type: 'user',
      session_id: sessionId,
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'tool-1', content: denied.message, is_error: true },
        ],
      },
    });
    await f.result({ result: 'Done' });
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });
  it('accepts Claude refusing an open call itself and keeps the error tool result', async () => {
    const f = fixture(['Write']);
    await f.assistant('write', [
      {
        type: 'tool_use',
        id: 'tool-1',
        name: 'Write',
        input: { file_path: 'C:\\Temp\\t1.md', content: 'x' },
      },
    ]);
    await f.accept(denied);
    await f.accept({
      type: 'user',
      session_id: sessionId,
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'tool-1', content: denied.message, is_error: true },
        ],
      },
    });
    await f.result({ result: 'Done' });
    // The failure names its reason, and the action what it acts on.
    expect(f.facts).toContainEqual({
      kind: 'action-update',
      key: 'tool:tool-1',
      state: 'failed',
      error: { code: 'TOOL_FAILED', message: expect.any(String) as string },
    });
    expect(f.facts).toContainEqual(
      expect.objectContaining({ kind: 'action-open', title: 'Write', subject: '…/Temp/t1.md' }),
    );
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });
  // Captured from Claude Code 2.1.312 in auto mode (ids redacted): parallel Writes, a permission
  // check of the first one taking over 4 s, and the running task summary.
  it('accepts the task summary and a slow permission check of an open call of parallel file writes', async () => {
    const f = fixture(['Write']);
    const progress = (uuid: string, extra: Record<string, unknown>) =>
      f.accept({ type: 'system', uuid, session_id: sessionId, ...extra });
    await progress('s1', { subtype: 'task_summary', detail: 'Reading backend.md' });
    await f.assistant('w1', [
      { type: 'tool_use', id: 'tool-1', name: 'Write', input: { file_path: 'a.md', content: 'x' } },
    ]);
    await progress('s2', {
      subtype: 'permission_check_status',
      tool_use_id: 'tool-1',
      status: 'checking',
    });
    await f.assistant('w2', [
      { type: 'tool_use', id: 'tool-2', name: 'Write', input: { file_path: 'b.md', content: 'y' } },
    ]);
    await progress('s3', {
      subtype: 'permission_check_status',
      tool_use_id: 'tool-1',
      status: 'done',
    });
    await progress('s4', { subtype: 'task_summary', detail: 'Writing .scratch\\tasks.yaml' });
    await f.accept({
      type: 'user',
      session_id: sessionId,
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' },
          { type: 'tool_result', tool_use_id: 'tool-2', content: 'ok' },
        ],
      },
    });
    await f.result({ result: 'Done' });
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
    expect(JSON.stringify(f.facts)).not.toContain('Reading backend.md');
  });
  it.each([
    [{ subtype: 'permission_check_status', tool_use_id: 'tool-9', status: 'checking' }],
    [{ subtype: 'permission_check_status', tool_use_id: 'tool-1', status: 'allowed' }],
    [{ subtype: 'permission_check_status', tool_use_id: 'tool-1', status: 'done', agent_id: 'a1' }],
    [{ subtype: 'task_summary', detail: 42 }],
  ])('rejects progress that is not of an open call of this Turn: %j', async (change) => {
    const f = fixture(['Write']);
    await f.assistant('w1', [
      { type: 'tool_use', id: 'tool-1', name: 'Write', input: { file_path: 'a.md', content: 'x' } },
    ]);
    await expect(
      f.accept({ type: 'system', uuid: 's1', session_id: sessionId, ...change }),
    ).rejects.toMatchObject({ detail: expect.stringContaining(change.subtype) as string });
  });
  it('ignores an unknown frame type or system subtype with one warning per kind, and goes on', async () => {
    const ignored: string[] = [];
    const facts: DriverFact[] = [];
    const protocol = createClaudeProtocol(
      (fact) => {
        facts.push(fact);

        return Promise.resolve();
      },
      sessionId,
      undefined,
      false,
      undefined,
      (kind) => ignored.push(kind),
    );
    const accept = (frame: Record<string, unknown>) => protocol.accept(JSON.stringify(frame));
    await accept({ type: 'system', subtype: 'future_system_event', session_id: sessionId });
    await accept({ type: 'system', subtype: 'future_system_event', session_id: sessionId });
    await accept({ type: 'future_frame', session_id: 'another-session', payload: { a: 1 } });
    // Known as harmless: no warning.
    await accept({ type: 'command_lifecycle', session_id: sessionId });
    await accept({ type: 'system', subtype: 'vcs_state_changed', session_id: sessionId });
    await accept({ type: 'system', subtype: 'code_change_published', session_id: sessionId });
    await accept({ type: 'system', subtype: 'ui_invalidate', session_id: sessionId });
    expect(ignored).toEqual(['system/future_system_event', 'future_frame']);
    expect(
      facts
        .filter((fact) => fact.kind === 'text' && fact.notice === 'warning')
        .map((fact) => (fact.kind === 'text' ? fact.text : '')),
    ).toEqual([
      'Claude sent output SpecFlow does not know (system/future_system_event). SpecFlow ignored it and the Turn went on.',
      'Claude sent output SpecFlow does not know (future_frame). SpecFlow ignored it and the Turn went on.',
    ]);
    // Never interpreted: no correlation from the foreign session id, no terminal state.
    expect(facts.some((fact) => fact.kind === 'correlation')).toBe(false);
    expect(protocol.terminal).toBe(false);

    // Explicitly ignored passive frames still emit a diagnostic warning once per kind.
    const overrideFacts: DriverFact[] = [];
    const overrideProtocol = createClaudeProtocol(
      (fact) => {
        overrideFacts.push(fact);

        return Promise.resolve();
      },
      sessionId,
      undefined,
      false,
      undefined,
      undefined,
      new Set(['system/future_system_event']),
    );
    await overrideProtocol.accept(
      JSON.stringify({ type: 'system', subtype: 'future_system_event', session_id: sessionId }),
    );
    await overrideProtocol.accept(
      JSON.stringify({ type: 'system', subtype: 'future_system_event', session_id: sessionId }),
    );
    expect(overrideFacts).toEqual([
      {
        kind: 'text',
        key: 'ignored-frame:system/future_system_event',
        channel: 'commentary',
        text: 'Claude sent output SpecFlow does not know (system/future_system_event). Ignored by local compatibility override.',
        notice: 'warning',
      },
    ]);
  });
  it('still refuses a malformed frame it acts on, and invalid JSON', async () => {
    await expect(
      fixture().accept({ type: 'assistant', message: { id: 'missing_uuid', content: [] } }),
    ).rejects.toThrow();
    await expect(
      fixture().accept({ type: 'system', subtype: 'task_started' }),
    ).rejects.toMatchObject({ detail: expect.stringContaining('background work') as string });
    await expect(
      createClaudeProtocol(() => Promise.resolve(), sessionId).accept('{not json'),
    ).rejects.toThrow();
  });
  it.each([{ tool_use_id: 'tool-2' }, { tool_name: 'Edit' }, { tool_use_id: undefined }])(
    'rejects a permission denial that is not of an open call: %j',
    async (change) => {
      const f = fixture(['Write', 'Edit']);
      await f.assistant('write', [
        { type: 'tool_use', id: 'tool-1', name: 'Write', input: { file_path: 'a', content: 'x' } },
      ]);
      await expect(f.accept({ ...denied, ...change })).rejects.toThrow();
    },
  );
  it('accepts correlated native thinking estimates without inventing usage or terminal state', async () => {
    const f = fixture();
    await f.accept({
      type: 'system',
      subtype: 'thinking_tokens',
      uuid: 'estimate-1',
      session_id: sessionId,
      estimated_tokens: 12,
      estimated_tokens_delta: 4,
      user_message_uuid: 'message-1',
    });
    expect(f.facts).toEqual([{ kind: 'correlation', providerSessionId: sessionId }]);
    expect(f.protocol.terminal).toBe(false);
    await f.assistant('answer', [
      { type: 'thinking', thinking: 'Provider-emitted reasoning' },
      { type: 'text', text: 'Resumed answer' },
    ]);
    await f.result({ result: 'Resumed answer', usage: { output_tokens: 2 } });
    expect(f.facts.filter((fact) => fact.kind === 'usage')).toEqual([
      {
        kind: 'usage',
        sampleId: 'claude-result',
        basis: 'turn-total',
        counters: { outputTokens: 2 },
      },
    ]);
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
    expect(f.facts).toContainEqual(
      expect.objectContaining({
        kind: 'text',
        channel: 'reasoning',
        text: 'Provider-emitted reasoning',
      }),
    );
  });
  it('does not consume lifecycle deduplication capacity for ignored thinking progress', async () => {
    const f = fixture();
    for (let at = 0; at < 4100; at++) {
      await f.accept({
        type: 'system',
        subtype: 'thinking_tokens',
        uuid: 'estimate-' + at,
        session_id: sessionId,
        estimated_tokens: at,
        estimated_tokens_delta: at === 4099 ? -1 : 1,
      });
    }

    await f.assistant('answer', [{ type: 'text', text: 'Done' }]);
    await f.result({ result: 'Done' });
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
    expect(f.facts.filter((fact) => fact.kind === 'correlation')).toHaveLength(1);
  });
  it.each([
    { estimated_tokens: '12' },
    { estimated_tokens_delta: 0.5 },
    { session_id: 'another-session' },
    { uuid: undefined },
  ])('rejects malformed or uncorrelated thinking progress: %j', async (change) => {
    const f = fixture();
    await expect(
      f.accept({
        type: 'system',
        subtype: 'thinking_tokens',
        uuid: 'estimate-1',
        session_id: sessionId,
        estimated_tokens: 12,
        estimated_tokens_delta: 4,
        ...change,
      }),
    ).rejects.toThrow();
    expect(f.facts.some((fact) => fact.kind === 'usage' || fact.kind === 'outcome')).toBe(false);
  });
  it.each(['run_in_background', 'dangerouslyDisableSandbox'])(
    'refuses %s even when native permissions did not call the host',
    async (field) => {
      const f = fixture(['Bash']);
      await expect(
        f.assistant('msg-background', [
          {
            type: 'tool_use',
            id: 'tool-bg',
            name: 'Bash',
            input: { command: 'echo test', [field]: true },
          },
        ]),
      ).rejects.toThrow();
      expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
      await f.protocol.end();
      expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
    },
  );
  it('shows a call to a tool the Turn does not have as failed and goes on', async () => {
    const f = fixture(['Read']);
    // Recorded with a mock model (trimmed): Claude answers such calls itself, with an error.
    const refusals = [
      ['toolu_w1', 'Write', { file_path: 'a.txt', content: 'x' }],
      ['toolu_b1', 'Bash', { command: 'echo a', run_in_background: true }],
      ['toolu_b2', 'bash', { command: 'echo a' }],
    ] as const;
    for (const [id, name, input] of refusals) {
      await f.assistant('msg_' + id, [{ type: 'tool_use', id, name, input }]);
      await f.accept({
        type: 'user',
        session_id: sessionId,
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: id,
              is_error: true,
              content: `<tool_use_error>Error: No such tool available: ${name}.</tool_use_error>`,
            },
          ],
        },
      });
    }

    await f.assistant('msg_done', [{ type: 'text', text: 'Done after the refusals.' }]);
    await f.result({ result: 'Done after the refusals.' });
    expect(
      f.facts.filter((fact) => fact.kind === 'action-update').map((fact) => [fact.key, fact.state]),
    ).toEqual(refusals.map(([id]) => ['tool:' + id, 'failed']));
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });
  it.each([
    ['ran and succeeded', { content: 'written' }],
    ['ran and failed', { content: 'Exit code 1', is_error: true }],
    [
      'was refused as another tool',
      {
        content: '<tool_use_error>Error: No such tool available: WriteAll.</tool_use_error>',
        is_error: true,
      },
    ],
  ])('stops at a tool the Turn does not have whose call %s', async (_, answer) => {
    const f = fixture(['Read']);
    await f.assistant('msg', [{ type: 'tool_use', id: 'toolu_w1', name: 'Write', input: {} }]);
    await expect(
      f.accept({
        type: 'user',
        session_id: sessionId,
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'toolu_w1', ...answer }],
        },
      }),
    ).rejects.toMatchObject({
      detail:
        "The tool Write, which this Turn does not allow, returned a result that is not Claude's refusal of the call.",
    });
  });
  it('classifies the installed CLI quota result without publishing native diagnostic prose', async () => {
    const f = fixture();
    await f.accept({
      type: 'assistant',
      uuid: 'error_1',
      session_id: sessionId,
      error: 'rate_limit',
      message: { id: 'msg_error', content: [{ type: 'text', text: 'private diagnostic' }] },
    });
    await f.result({
      is_error: true,
      terminal_reason: 'api_error',
      stop_reason: 'stop_sequence',
      api_error_status: 429,
      result: 'private diagnostic',
      usage: { input_tokens: 0, output_tokens: 0 },
    });
    expect(f.facts.at(-1)).toEqual({
      kind: 'outcome',
      outcome: 'failed',
      error: {
        code: 'PROVIDER_FAILED',
        message: 'Claude quota or rate limit prevented the operation.',
        reason: 'provider-limit',
        limit: { kind: 'unspecified' },
      },
    });
    expect(JSON.stringify(f.facts)).not.toContain('private diagnostic');
  });
  it('names the limit and its reset from the rejected rate_limit_event of the same Turn', async () => {
    const f = fixture();
    // Rejected without utilization: the account's limits are not written from it.
    await f.accept({
      type: 'rate_limit_event',
      session_id: sessionId,
      rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1798794000 },
    });
    expect(f.facts.some((fact) => fact.kind === 'measurement')).toBe(false);
    await f.result({
      is_error: true,
      terminal_reason: 'api_error',
      stop_reason: 'stop_sequence',
      api_error_status: 429,
    });
    expect(f.facts.at(-1)).toMatchObject({
      outcome: 'failed',
      error: {
        reason: 'provider-limit',
        limit: { kind: 'usage', resetsAt: new Date(1798794000 * 1000).toISOString() },
      },
      limitId: 'five_hour',
    });
  });
  it('says the model of system/init, and nothing when Claude names none', async () => {
    const f = fixture();
    for (const model of [undefined, null, '', 'claude-haiku-4-5']) {
      await f.accept({ type: 'system', subtype: 'init', session_id: sessionId, model });
    }

    expect(f.facts.filter((fact) => fact.kind === 'model')).toEqual([
      { kind: 'model', model: 'claude-haiku-4-5' },
    ]);
  });
  it('judges a stop by a reading of the same limit only', () => {
    const window = (type: string, used: string) => ({
      windowId: claudeLimitWindowId(type),
      scope: 'account' as const,
      unit: 'percent' as const,
      used,
      windowSeconds: 18000,
    });
    const free = [window('five_hour', '20'), window('seven_day', '99.5')];
    expect(claudeLimitHasRoom('five_hour', free)).toBe(true);
    expect(claudeLimitHasRoom('seven_day', free)).toBe(true);
    // A limit the account's reading does not carry: the other windows say nothing about it.
    expect(claudeLimitHasRoom('seven_day_opus', free)).toBeUndefined();
    expect(claudeLimitHasRoom('overage', free)).toBeUndefined();
    expect(claudeLimitHasRoom('five_hour', [window('five_hour', '100')])).toBe(false);
    // Another window at 100 % did not stop anything.
    const weekSpent = [window('five_hour', '5'), window('seven_day', '100')];
    expect(claudeLimitHasRoom('five_hour', weekSpent)).toBe(true);
    expect(claudeLimitHasRoom('seven_day', weekSpent)).toBe(false);
    expect(claudeLimitHasRoom('five_hour', [])).toBeUndefined();
  });
  it('reads the authentication_failed error kind as sign-in required, billing_error as a provider error', async () => {
    for (const [kind, code] of [
      ['authentication_failed', 'PROVIDER_AUTH_REQUIRED'],
      ['billing_error', 'PROVIDER_FAILED'],
    ] as const) {
      const f = fixture();
      await f.accept({
        type: 'assistant',
        uuid: 'error_' + kind,
        session_id: sessionId,
        error: kind,
        message: { id: 'msg_' + kind, content: [{ type: 'text', text: 'private' }] },
      });
      await f.result({
        is_error: true,
        terminal_reason: 'api_error',
        stop_reason: 'stop_sequence',
      });
      expect(f.facts.at(-1)).toMatchObject({ outcome: 'failed', error: { code } });
      expect(f.facts.at(-1)).not.toHaveProperty('error.reason');
    }
  });
  it('keeps an unclassified failure a provider error, never a limit', async () => {
    const f = fixture();
    await f.result({ is_error: true, terminal_reason: 'api_error', stop_reason: 'stop_sequence' });
    expect(f.facts.at(-1)).toEqual({
      kind: 'outcome',
      outcome: 'failed',
      error: { code: 'PROVIDER_FAILED', message: 'Claude reported an unsuccessful result.' },
    });
  });
  it('separates commentary, reasoning and final without counting partial/message usage twice', async () => {
    const f = fixture();
    await f.assistant('msg_1', [
      { type: 'text', text: 'Checking' },
      { type: 'thinking', thinking: 'Reason' },
    ]);
    await f.assistant('msg_2', [{ type: 'text', text: 'Answer' }]);
    await f.result({
      result: 'Answer',
      usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 2 },
    });
    expect(f.facts.filter((x) => x.kind === 'text').map((x) => [x.channel, x.text])).toEqual([
      ['reasoning', 'Reason'],
      ['commentary', 'Checking'],
      ['answer', 'Answer'],
    ]);
    expect(f.facts.filter((x) => x.kind === 'usage')).toEqual([
      {
        kind: 'usage',
        sampleId: 'claude-result',
        basis: 'turn-total',
        counters: { inputTokens: 10, outputTokens: 4, cachedTokens: 2 },
      },
    ]);
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });
  it('correlates compound actions and independently settles their result state', async () => {
    const f = fixture();
    await f.assistant('msg_tools', [
      { type: 'tool_use', id: 'tool_a', name: 'Read', input: { file_path: 'a.ts' } },
      { type: 'tool_use', id: 'tool_b', name: 'Grep', input: { pattern: 'value' } },
    ]);
    await f.accept({
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'tool_b', content: 'missing', is_error: true },
          { type: 'tool_result', tool_use_id: 'tool_a', content: 'contents' },
        ],
      },
    });
    await f.result({ result: 'Done' });
    expect(f.facts.filter((x) => x.kind === 'action-open')).toHaveLength(2);
    expect(
      f.facts.flatMap((x) => (x.kind === 'action-open' ? [[x.title, x.operation]] : [])),
    ).toEqual([
      ['Read', 'read'],
      ['Grep', 'search'],
    ]);
    expect(f.facts.filter((x) => x.kind === 'action-update').map((x) => [x.key, x.state])).toEqual([
      ['tool:tool_b', 'failed'],
      ['tool:tool_a', 'completed'],
    ]);
    expect(f.facts.filter((x) => x.kind === 'work-update')).toContainEqual({
      kind: 'work-update',
      key: 'tools:msg_tools',
      state: 'failed',
    });
  });
  it('deduplicates identical native messages and rejects changed duplicates and cross-session correlation', async () => {
    const f = fixture();
    await f.assistant('msg_1', [{ type: 'thinking', thinking: 'Reason' }]);
    const count = f.facts.length;
    await f.assistant('msg_1', [{ type: 'thinking', thinking: 'Reason' }]);
    expect(f.facts).toHaveLength(count);
    await expect(f.assistant('msg_1', [{ type: 'text', text: 'changed' }])).rejects.toThrow(
      'supported protocol',
    );
    await expect(
      f.accept({ type: 'system', subtype: 'status', session_id: 'other' }),
    ).rejects.toThrow('supported protocol');
  });
  it('reports a compaction of the conversation (compact_boundary) so the next brief is full', async () => {
    const f = fixture();
    await f.accept({
      type: 'system',
      subtype: 'compact_boundary',
      compact_metadata: { trigger: 'auto', pre_tokens: 180000 },
    });

    expect(f.facts.filter((fact) => fact.kind === 'context-compacted')).toHaveLength(1);
  });
  it('never interprets prose, an unknown result subtype or successful OS exit as success', async () => {
    const f = fixture();
    await f.assistant('msg_1', [{ type: 'text', text: 'Success!' }]);
    await f.protocol.end();
    expect(f.facts.at(-1)).toEqual({
      kind: 'lost',
      message: 'Claude ended without an authoritative result.',
    });
    expect(f.facts.filter((x) => x.kind === 'outcome')).toEqual([]);
    const other = fixture();
    await expect(other.result({ subtype: 'new_success' })).rejects.toThrow('supported protocol');
    await expect(fixture().accept('not JSON object')).rejects.toThrow('supported protocol');
  });
  it('does not expose private native error details and refuses successful result with unfinished tools', async () => {
    const f = fixture();
    await f.result({ subtype: 'error_during_execution', is_error: true, errors: ['secret-value'] });
    expect(JSON.stringify(f.facts)).not.toContain('secret-value');
    expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'failed' });
    const open = fixture();
    await open.assistant('msg_1', [{ type: 'tool_use', id: 'tool_a', name: 'Read', input: {} }]);
    await expect(open.result()).rejects.toThrow('supported protocol');
  });
  it('splits multibyte output on character boundaries and holds back input under persistence backpressure', async () => {
    const facts: DriverFact[] = [];
    let unblock!: () => void;
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const protocol = createClaudeProtocol(async (fact) => {
      await blocked;
      validateDriverFact(fact);
      facts.push(fact);
    }, sessionId);
    const value = '💬'.repeat(20000);
    const first = protocol.accept(
      JSON.stringify({
        type: 'result',
        session_id: sessionId,
        subtype: 'success',
        is_error: false,
        result: value,
      }),
    );
    await expect(protocol.accept('{}')).rejects.toThrow('supported protocol');
    expect(facts).toHaveLength(0);
    unblock();
    await first;
    const chunks = facts.filter((x) => x.kind === 'text');
    expect(chunks.every((x) => Buffer.byteLength(x.text) <= 16384)).toBe(true);
    expect(chunks.map((x) => x.text).join('')).toBe(value);
    await protocol.accept('{invalid late frame');
    expect(facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });
  it('bounds malformed frames, correlation maps and numerical usage', async () => {
    await expect(fixture().protocol.accept(' '.repeat(1024 * 1024 + 1))).rejects.toThrow(
      'supported protocol',
    );
    await expect(fixture().result({ usage: { input_tokens: -1 } })).rejects.toThrow(
      'supported protocol',
    );
    const f = fixture();
    for (let i = 0; i < 4096; i++) {
      await f.accept({ type: 'system', subtype: 'status', uuid: 'event_' + i });
    }

    await expect(f.accept({ type: 'system', subtype: 'status', uuid: 'overflow' })).rejects.toThrow(
      'supported protocol',
    );
  });
  it('accepts distinct tool envelopes sharing one API message and rejects unsupported background work', async () => {
    const f = fixture();
    for (const id of ['a', 'b']) {
      await f.accept({
        type: 'assistant',
        uuid: 'event_' + id,
        session_id: sessionId,
        message: {
          id: 'msg_shared',
          content: [{ type: 'tool_use', id: 'tool_' + id, name: 'Read', input: {} }],
        },
      });
    }

    expect(f.facts.filter((fact) => fact.kind === 'action-open')).toHaveLength(2);
    await f.accept({
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 'tool_b', content: 'b' },
          { type: 'tool_result', tool_use_id: 'tool_a', content: 'a' },
        ],
      },
    });
    await f.result({ result: 'Done' });
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
    await expect(fixture().accept({ type: 'system', subtype: 'task_started' })).rejects.toThrow(
      'supported protocol',
    );
    await expect(
      fixture().accept({ type: 'assistant', message: { id: 'missing_uuid', content: [] } }),
    ).rejects.toThrow('supported protocol');
  });
  it.each(['aborted_streaming', 'aborted_tools'])(
    'preserves native %s as interruption instead of completion',
    async (reason) => {
      const f = fixture();
      await f.result({ terminal_reason: reason, result: 'Partial answer' });
      expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'interrupted' });
      expect(f.facts.some((fact) => fact.kind === 'text' && fact.channel === 'answer')).toBe(false);
      await expect(fixture().result({ terminal_reason: 'future_unknown' })).rejects.toThrow(
        'supported protocol',
      );
    },
  );
  it('joins text siblings sharing one API message into one final answer', async () => {
    const f = fixture();
    for (const [uuid, text] of [
      ['a', 'First '],
      ['b', 'second'],
    ]) {
      await f.accept({
        type: 'assistant',
        uuid,
        message: { id: 'msg_shared', content: [{ type: 'text', text }] },
      });
    }

    await f.result({ terminal_reason: 'completed', stop_reason: null });
    expect(f.facts.filter((fact) => fact.kind === 'text')).toEqual([
      { kind: 'text', key: 'answer', channel: 'answer', text: 'First second' },
    ]);
  });
});
