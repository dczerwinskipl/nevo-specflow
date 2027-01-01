import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { DriverFact } from '../../persistence/protocol';
import type { Invocation } from '../driver';
import { validateDriverFact } from '../facts';
import { claudeLoss, createClaudeOperation, type ClaudeProcess } from './operation';
import { ClaudeProtocolError } from './protocol';
import { ProviderProcessError } from '../process';
import { SessionError } from '../../errors';
import type { ProductCliTrust } from './cli-path';
import type { TurnArtifacts } from '../../turn-artifacts/port';

function fixture(
  disposition: 'stopped' | 'unknown' = 'stopped',
  options: {
    disposeOnCancel?: boolean;
    /** How the process ended, when it did so before SpecFlow stopped it. */
    exit?: { code: number | null; signal: NodeJS.Signals | null };
    /** The store refuses the agent's and SpecFlow's texts. */
    textFails?: boolean;
    launchDelay?: number;
    initializeError?: Error;
    /** How long the host's checks after Claude's handshake answer take. */
    initializeDelay?: number;
    /** Claude never answers its initialize request. */
    silent?: boolean;
    verifyFrame?: (frame: Record<string, unknown>) => void;
    invocation?: Partial<Invocation>;
    productCli?: () => Promise<ProductCliTrust>;
  } = {},
) {
  const rejected: string[] = [];
  const { disposeOnCancel = true, launchDelay = 0, initializeError } = options;
  const facts: DriverFact[] = [];
  const sent: Record<string, unknown>[] = [];
  const frames: string[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  let endedMidLine = false;
  let broken: Error | undefined;
  const push = (frame: unknown) => {
    frames.push(JSON.stringify(frame));
    wake?.();
  };

  const beforeDispatch = vi.fn(() => Promise.resolve());
  const invocation: Invocation = {
    sessionId: randomUUID(),
    turnId: randomUUID(),
    invocationId: randomUUID(),
    request: { requestId: randomUUID(), message: 'Literal @file /command' },
    selection: { providerId: 'claude', mode: 'read-only' },
    executionContext: { kind: 'no-effects' },
    providerContext: { nativeSessionId: randomUUID(), resume: false },
    beforeDispatch,
    ...options.invocation,
  };
  const owner: ClaudeProcess = {
    endedMidLine: () => endedMidLine,
    write(line) {
      const frame = JSON.parse(line) as Record<string, unknown>;
      sent.push(frame);
      if (frame.type === 'control_request' && !options.silent) {
        push({
          type: 'control_response',
          response: {
            subtype: 'success',
            request_id: frame.request_id,
            response: { claude_code_version: '2.1.296' },
          },
        });
      }

      return Promise.resolve();
    },
    async *lines() {
      while (!ended) {
        if (broken) {
          throw broken;
        }

        if (!frames.length) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }

        wake = undefined;
        const frame = frames.shift();
        if (frame !== undefined) {
          yield frame;
        }
      }
    },
    dispose: vi.fn(() => {
      ended = true;
      wake?.();

      return Promise.resolve({
        process: {
          state: disposition,
          reason:
            disposition === 'stopped' ? ('tree-killed' as const) : ('unverified-tree' as const),
        },
        cleanup: [],
        ...(options.exit ? { exit: options.exit, exitedItself: true as const } : {}),
      });
    }),
  };
  const controller = new AbortController();
  controller.signal.addEventListener('abort', () => {
    if (disposeOnCancel) {
      void owner.dispose();
    }
  });
  const operation = createClaudeOperation(
    invocation,
    (fact) => {
      validateDriverFact(fact);
      if (fact.kind === 'text' && options.textFails) {
        throw new Error('text refused');
      }

      facts.push(fact);

      return Promise.resolve();
    },
    controller.signal,
    {
      launch: (signal) => {
        // The real process owner stops the process tree when the operation is aborted.
        signal.addEventListener('abort', () => void owner.dispose(), { once: true });

        return launchDelay
          ? new Promise((resolve) => setTimeout(() => resolve(owner), launchDelay))
          : Promise.resolve(owner);
      },
      initialize: async () => {
        if (options.initializeDelay) {
          await new Promise((resolve) => setTimeout(resolve, options.initializeDelay));
        }

        if (initializeError) {
          throw initializeError;
        }
      },
      verifyFrame: options.verifyFrame,
      ...(options.productCli ? { productCli: options.productCli } : {}),
      onRejected: (reason) => rejected.push(reason),
    },
  );
  const ready = () =>
    vi.waitFor(() => expect(sent.some((frame) => frame.type === 'user')).toBe(true));
  const result = () =>
    push({
      type: 'result',
      session_id: invocation.providerContext!.nativeSessionId,
      subtype: 'success',
      is_error: false,
      result: 'Answer',
    });
  const question = (id = 'request_1') => ({
    type: 'control_request',
    request_id: id,
    request: {
      subtype: 'can_use_tool',
      tool_name: 'AskUserQuestion',
      tool_use_id: 'tool_' + id,
      input: {
        questions: [
          { question: 'Choose', options: [{ label: 'A' }, { label: 'B' }], multiSelect: false },
        ],
      },
    },
  });

  /** Claude closes its output (its process ended), or the stdio connection fails. */
  const endOutput = (end?: Error | string) => {
    if (typeof end === 'string') {
      endedMidLine = true;
      frames.push(end);
    } else if (end) {
      broken = end;
    } else {
      ended = true;
    }

    wake?.();
  };

  return {
    facts,
    rejected,
    sent,
    invocation,
    operation,
    ready,
    push,
    endOutput,
    result,
    question,
    controller,
    owner,
    beforeDispatch,
  };
}

describe('artifacts of a Claude Turn', () => {
  const artifact = {
    artifactId: '00000000-0000-4000-8000-000000000001',
    type: 'mermaid',
    title: 'Flow',
    version: 1,
    mediaType: 'text/vnd.mermaid',
    bytes: 12,
    createdAt: '2026-01-01T00:00:00.000Z',
  } as const;
  const port = () => ({
    publish: vi.fn<TurnArtifacts['publish']>(() => Promise.resolve(artifact)),
    list: vi.fn<TurnArtifacts['list']>(),
    read: vi.fn<TurnArtifacts['read']>(),
    view: vi.fn<TurnArtifacts['view']>(),
  });
  let ordinal = 0;
  const message = (method: string, params?: object, server = 'specflow-artifacts') => {
    const id = ++ordinal;

    return {
      type: 'control_request',
      request_id: `mcp_${String(id)}`,
      request: {
        subtype: 'mcp_message',
        server_name: server,
        message: {
          jsonrpc: '2.0',
          method,
          ...(method.startsWith('notifications/') ? {} : { id }),
          ...(params ? { params } : {}),
        },
      },
    };
  };

  const input = { type: 'mermaid', title: 'Flow', content: 'graph LR; a' };
  const publication = () => message('tools/call', { name: 'publish_artifact', arguments: input });
  const answers = (f: ReturnType<typeof fixture>) =>
    f.sent.flatMap((frame) => {
      const { request_id: id, response } = (frame.response ?? {}) as {
        request_id?: string;
        response?: { mcp_response?: { result?: Record<string, unknown> } };
      };

      return response?.mcp_response ? [{ id, result: response.mcp_response.result }] : [];
    });

  it('connects before the handshake is answered, publishes, and keeps no content', async () => {
    const artifacts = port();
    const f = fixture('stopped', { invocation: { artifacts } });
    // Claude connects the server while it starts, and echoes the answers it got.
    const start = message('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'claude-code', version: '1' },
    });
    f.push(start);
    await vi.waitFor(() => expect(answers(f)).toHaveLength(1));
    f.push({ type: 'control_response', response: { request_id: start.request_id } });
    f.push(message('notifications/initialized'));
    f.push(message('tools/list'));
    await f.ready();
    expect(f.sent[0]).toMatchObject({ request: { sdkMcpServers: ['specflow-artifacts'] } });

    const name = 'mcp__specflow-artifacts__publish_artifact';
    const session_id = f.invocation.providerContext!.nativeSessionId;
    f.push({
      type: 'assistant',
      uuid: randomUUID(),
      session_id,
      parent_tool_use_id: null,
      message: { id: 'message', content: [{ type: 'tool_use', id: 'call', name, input }] },
    });
    const call = publication();
    f.push(call);
    f.push(call);
    await vi.waitFor(() => expect(answers(f)).toHaveLength(4));
    expect(artifacts.publish).toHaveBeenCalledExactlyOnceWith(input);
    const { content } = answers(f)[3]!.result!;
    f.push({
      type: 'user',
      uuid: randomUUID(),
      session_id,
      parent_tool_use_id: null,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call', content }] },
    });
    f.result();
    await f.operation.done;

    expect(f.facts).toContainEqual(
      expect.objectContaining({
        kind: 'action-open',
        operation: 'publish',
        title: 'publish_artifact',
        subject: 'Flow',
      }),
    );
    expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'completed' });
    expect(JSON.stringify(f.facts)).toContain(`artifact:${artifact.artifactId}@1`);
    expect(JSON.stringify(f.facts)).not.toContain(input.content);
  });

  it('goes on while it looks at a page, and answers two looks with large pictures', async () => {
    const artifacts = port();
    const looks: ReturnType<typeof Promise.withResolvers<void>>[] = [];
    artifacts.view.mockImplementation(async () => {
      const look = Promise.withResolvers<void>();
      looks.push(look);
      await look.promise;

      return {
        artifact,
        width: 1440,
        height: 900,
        theme: 'light',
        parts: { from: 1, to: 1, of: 1 },
        report: '',
        // As much as one answer may carry.
        pictures: [{ data: Buffer.alloc(600 * 1024), mediaType: 'image/png' }],
      };
    });
    const f = fixture('stopped', { invocation: { artifacts } });
    f.push(
      message('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'claude-code', version: '1' },
      }),
    );
    f.push(message('notifications/initialized'));
    await f.ready();
    const look = () => message('tools/call', { name: 'view_artifact', arguments: {} });
    const [first, second, third] = [look(), look(), publication()];
    for (const frame of [first, second, third]) {
      f.push(frame);
    }

    await vi.waitFor(() => expect(answers(f).at(-1)?.id).toBe(third.request_id));
    looks[1]!.resolve();
    looks[0]!.resolve();
    await vi.waitFor(() => expect(answers(f)).toHaveLength(5));
    expect(
      answers(f)
        .slice(3)
        .map(({ id }) => id)
        .sort(),
    ).toEqual([first.request_id, second.request_id].sort());

    // One that is still open when the Turn ends is answered to nobody.
    f.push(look());
    await vi.waitFor(() => expect(looks).toHaveLength(3));
    f.result();
    await f.operation.done;
    looks[2]!.resolve();
    expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'completed' });
    expect(answers(f)).toHaveLength(5);
  });

  it('says why it ended a Turn whose artifact call it could not answer', async () => {
    const f = fixture('stopped', { invocation: { artifacts: port() } });
    await f.ready();
    const call = publication();
    f.push({
      ...call,
      request: { ...call.request, message: { method: 'tools/call', id: 'no version' } },
    });
    // What comes after it is not the reason.
    f.push({ type: 'system', subtype: 'status' });
    await f.operation.done;
    expect(f.facts.at(-1)).toMatchObject({
      kind: 'outcome',
      outcome: 'interrupted',
      error: {
        message: expect.stringContaining('an artifact message that is not a request') as string,
      },
    });
  });

  it.each([
    ['another server', () => message('tools/list', undefined, 'other'), true],
    ['a Turn without artifacts', () => message('tools/list'), false],
    ['a call before the start is verified', publication, true],
  ])('refuses the messages of %s', async (_name, frame, offered) => {
    const artifacts = port();
    const f = fixture('stopped', {
      ...(offered ? { invocation: { artifacts } } : {}),
      verifyFrame: (received) => {
        if (received.type !== 'system') {
          throw new ClaudeProtocolError();
        }
      },
    });
    await f.ready();
    f.push(frame());
    await f.operation.done;
    expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'interrupted' });
    expect(artifacts.publish).not.toHaveBeenCalled();
    expect(answers(f)).toEqual([]);
  });
});

describe('pages a Claude Turn opens', () => {
  const fetched = (id: string, url: string) => ({
    type: 'control_request',
    request_id: id,
    request: {
      subtype: 'can_use_tool',
      tool_name: 'WebFetch',
      tool_use_id: 'tool-' + id,
      input: { url, prompt: 'Read it' },
    },
  });
  const answersOf = (f: ReturnType<typeof fixture>) =>
    f.sent.flatMap((frame) =>
      frame.type === 'control_response' ? [(frame.response as { response: object }).response] : [],
    );

  it('are judged by their address without a question to the owner', async () => {
    const f = fixture();
    await f.ready();
    f.push(fetched('public', 'https://93.184.215.14/'));
    f.push(fetched('local', 'http://127.0.0.1:4777/'));
    await vi.waitFor(() => expect(answersOf(f)).toHaveLength(2));
    f.result();
    await f.operation.done;

    expect(answersOf(f)).toEqual([
      { behavior: 'allow', updatedInput: { url: 'https://93.184.215.14/', prompt: 'Read it' } },
      {
        behavior: 'deny',
        message: expect.stringContaining('this computer or a private network') as string,
      },
    ]);
    expect(f.facts.some((fact) => fact.kind === 'interaction')).toBe(false);
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });

  it('are refused in a Turn without the web, which registers no hook for them', async () => {
    const f = fixture('stopped', {
      invocation: {
        webAllowed: false,
        selection: { providerId: 'claude', mode: 'workspace-write', providerModeId: 'dontAsk' },
      },
    });
    await f.ready();
    f.push(fetched('public', 'https://93.184.215.14/'));
    await vi.waitFor(() => expect(answersOf(f)).toHaveLength(1));
    f.result();
    await f.operation.done;

    expect(f.sent[0]).toMatchObject({ request: { subtype: 'initialize' } });
    expect(f.sent[0]!.request).not.toHaveProperty('hooks');
    expect(answersOf(f)).toEqual([expect.objectContaining({ behavior: 'deny' })]);
  });
});

describe('Claude bidirectional operation', () => {
  const unsupported =
    claudeLoss.rejected +
    ' It started background work (task_started), which SpecFlow does not support.';
  it('settles as interrupted when SpecFlow stops Claude for unsupported output', async () => {
    const f = fixture();
    await f.ready();
    f.push({ type: 'system', subtype: 'task_started' });
    await f.operation.done;
    // SpecFlow's own stop, with the tree proven ended: the outcome is known.
    const stop = {
      by: 'specflow',
      detail: unsupported,
      lastMethod: 'system/task_started',
    } as const;
    const interrupted = {
      kind: 'outcome',
      outcome: 'interrupted',
      error: { code: 'INTERRUPTED', message: unsupported, stop },
    } as const;
    await expect(f.operation.settlement).resolves.toEqual({
      process: 'stopped',
      source: 'host-stopped',
      result: interrupted,
      stop,
    });
    expect(f.facts.slice(-2)).toEqual([
      {
        kind: 'text',
        key: 'provider-error',
        channel: 'commentary',
        text: unsupported,
        notice: 'error',
        error: interrupted.error,
      },
      interrupted,
    ]);
    expect(f.facts.some((fact) => fact.kind === 'lost')).toBe(false);
    expect(f.rejected).toEqual([unsupported]);
  });
  it('keeps a refusal unknown while the process tree is not proven ended', async () => {
    const f = fixture('unknown');
    await f.ready();
    f.push({ type: 'system', subtype: 'task_started' });
    await f.operation.done;
    await expect(f.operation.settlement).resolves.toMatchObject({
      process: 'unknown',
      source: 'unverified',
      stop: { by: 'unknown' },
    });
    expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
  });
  it.each([
    ['its own normal exit', claudeLoss.exited, 'provider', { code: 0, signal: null }],
    ['the end of its output alone', claudeLoss.outputEnded, 'unknown', undefined],
    [
      'its exit with an error',
      claudeLoss.outputEnded + ' The process exited with code 1.',
      'unknown',
      { code: 1, signal: null },
    ],
    ['a failed connection', claudeLoss.connection, 'unknown', undefined],
  ] as const)(
    'names why a dispatched operation ended without a result after %s',
    async (_, reason, by, exit) => {
      const f = fixture('stopped', exit ? { exit } : {});
      await f.ready();
      f.endOutput(
        reason === claudeLoss.connection
          ? new ProviderProcessError('PROTOCOL_FAILED', 'Provider input stream is unavailable.')
          : undefined,
      );

      await f.operation.done;
      // Still unknown: the agent may have changed the workspace before it stopped.
      const stop = expect.objectContaining({ by, detail: reason }) as unknown;
      await expect(f.operation.settlement).resolves.toEqual({
        process: 'stopped',
        source: 'unverified',
        stop,
      });
      expect(f.facts.slice(-2)).toEqual([
        {
          kind: 'text',
          key: 'provider-error',
          channel: 'commentary',
          text: reason,
          notice: 'error',
        },
        { kind: 'lost', message: reason, stop },
      ]);
      // Nothing was refused: the Runtime log records no refusal.
      expect(f.rejected).toEqual([]);
    },
  );
  it.each([true, false])(
    'keeps why the operation ended when the texts before it cannot be stored (refused: %s)',
    async (refused) => {
      const f = fixture('stopped', { textFails: true });
      await f.ready();
      if (refused) {
        f.push({ type: 'system', subtype: 'task_started' });
      } else {
        f.endOutput();
      }

      await expect(f.operation.done).rejects.toThrow('text refused');
      expect(f.facts.at(-1)).toMatchObject(
        refused
          ? { kind: 'outcome', outcome: 'interrupted', error: { stop: { by: 'specflow' } } }
          : { kind: 'lost', stop: { by: 'unknown', detail: claudeLoss.outputEnded } },
      );
    },
  );
  it('records that Claude ended by itself when its output stops inside a frame', async () => {
    const f = fixture('stopped', { exit: { code: 0, signal: null } });
    await f.ready();
    f.endOutput('{"type":"assis');
    await f.operation.done;
    const settled = await f.operation.settlement;
    expect(settled).toMatchObject({
      process: 'stopped',
      source: 'unverified',
      stop: { by: 'provider', detail: claudeLoss.exited },
    });
    expect(settled?.result).toBeUndefined();
    expect(f.rejected).toEqual([]);
  });
  it('names a frame over the limit as refused output, not as a lost connection', async () => {
    const f = fixture();
    await f.ready();
    f.endOutput(new ProviderProcessError('FRAME_TOO_LARGE', 'Too large.'));
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      source: 'host-stopped',
      stop: { by: 'specflow', detail: claudeLoss.tooLarge },
    });
  });
  it('names the frame it was reading when a refusal has no own reason', async () => {
    const f = fixture();
    await f.ready();
    f.push({ type: 'rate_limit_event', uuid: 'r1', session_id: 'another-session' });
    await f.operation.done;
    expect(f.facts.at(-1)).toMatchObject({
      kind: 'outcome',
      outcome: 'interrupted',
      error: {
        code: 'INTERRUPTED',
        message: claudeLoss.rejected + ' SpecFlow could not accept its rate_limit_event frame.',
      },
    });
  });
  it('verifies native inventory before accepting a host permission or question request', async () => {
    const verifyFrame = vi.fn(() => {
      throw new Error('Inventory not verified');
    });
    const f = fixture('stopped', { verifyFrame });
    await f.ready();
    f.push(f.question());
    await f.operation.done;
    expect(verifyFrame).toHaveBeenCalledOnce();
    expect(f.facts.some((fact) => fact.kind === 'interaction')).toBe(false);
    expect(f.sent.some((frame) => frame.type === 'control_response')).toBe(false);
    expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
  });
  it.each([true, false])(
    'preserves only sanitized initialization reasons: %s',
    async (sanitized) => {
      const error = sanitized
        ? new SessionError('MODEL_UNSUPPORTED', 'Requested Claude model is unavailable.')
        : new Error('Private native credential detail');
      const f = fixture('stopped', { initializeError: error });
      await f.operation.done;
      expect(f.beforeDispatch).not.toHaveBeenCalled();
      expect(f.facts.at(-1)).toMatchObject({
        kind: 'outcome',
        outcome: 'failed',
        error: {
          code: sanitized ? 'MODEL_UNSUPPORTED' : 'PROVIDER_UNAVAILABLE',
          message: sanitized
            ? 'Requested Claude model is unavailable.'
            : 'Claude could not initialize the requested operation.',
        },
      });
      expect(JSON.stringify(f.facts)).not.toContain('Private native credential detail');
    },
  );
  it('gives native initialization its own budget after a slow cold launch', async () => {
    vi.useFakeTimers();
    try {
      const f = fixture('stopped', { launchDelay: 11000 });
      await vi.advanceTimersByTimeAsync(11000);
      await f.ready();
      f.result();
      await f.operation.done;
      expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
      expect(await f.operation.settlement).toMatchObject({
        process: 'stopped',
        source: 'native-result',
      });
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not count the host's checks after Claude answered against Claude's handshake budget", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture('stopped', { initializeDelay: 12000 });
      await vi.advanceTimersByTimeAsync(12000);
      await f.ready();
      f.result();
      await f.operation.done;
      expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
    } finally {
      vi.useRealTimers();
    }
  });
  it('names the handshake budget when Claude never answers its initialization', async () => {
    vi.useFakeTimers();
    try {
      const f = fixture('stopped', { silent: true });
      await vi.advanceTimersByTimeAsync(10000);
      await f.operation.done;
      const last = f.facts.at(-1);
      expect(last).toMatchObject({
        kind: 'outcome',
        outcome: 'failed',
        error: { code: 'TIMEOUT' },
      });
      expect(last?.kind === 'outcome' && last.error?.message).toContain(
        'did not answer its initialization within 10 s',
      );
    } finally {
      vi.useRealTimers();
    }
  });
  it('expires locally admitted answers when a native question group is cancelled before its write', async () => {
    const f = fixture();
    await f.ready();
    const frame = f.question();
    frame.request.input.questions.push({
      question: 'Second',
      options: [{ label: 'C' }],
      multiSelect: false,
    });
    f.push(frame);
    await vi.waitFor(() =>
      expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(2),
    );
    const keys = f.facts.filter((fact) => fact.kind === 'interaction').map((fact) => fact.key);
    expect(
      await f.operation.respond(keys[0]!, {
        requestId: randomUUID(),
        kind: 'question',
        answer: { optionIds: ['0'] },
      }),
    ).toEqual({ deliveredKeys: [] });
    f.push({ type: 'control_cancel_request', request_id: 'request_1' });
    await vi.waitFor(() =>
      expect(
        f.facts.filter((fact) => fact.kind === 'interaction-expired').map((fact) => fact.key),
      ).toEqual(keys),
    );
    expect(f.sent.filter((sent) => sent.type === 'control_response')).toHaveLength(0);
    f.result();
    await f.operation.done;
  });
  it('acknowledges an entire question group only after its single native write', async () => {
    const f = fixture();
    await f.ready();
    const frame = f.question();
    frame.request.input.questions.push({
      question: 'Second',
      options: [{ label: 'C' }],
      multiSelect: false,
    });
    f.push(frame);
    await vi.waitFor(() =>
      expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(2),
    );
    const keys = f.facts.filter((fact) => fact.kind === 'interaction').map((fact) => fact.key);
    const answer = {
      requestId: randomUUID(),
      kind: 'question' as const,
      answer: { optionIds: ['0'] },
    };
    expect(await f.operation.respond(keys[0]!, answer)).toEqual({ deliveredKeys: [] });
    expect(f.sent.filter((sent) => sent.type === 'control_response')).toHaveLength(0);
    expect(await f.operation.respond(keys[1]!, { ...answer, requestId: randomUUID() })).toEqual({
      deliveredKeys: keys,
    });
    expect(f.sent.filter((sent) => sent.type === 'control_response')).toHaveLength(1);
    f.result();
    await f.operation.done;
  });
  it('publishes only the safe quota reason into durable conversation before its failed outcome', async () => {
    const f = fixture();
    await f.ready();
    f.push({
      type: 'result',
      session_id: f.invocation.providerContext!.nativeSessionId,
      subtype: 'success',
      is_error: true,
      api_error_status: 429,
      terminal_reason: 'api_error',
      stop_reason: 'stop_sequence',
      result: 'private native diagnostic',
    });
    await f.operation.done;
    expect(f.facts).toContainEqual({
      kind: 'text',
      key: 'provider-error',
      channel: 'commentary',
      text: 'Claude quota or rate limit prevented the operation.',
      notice: 'error',
      error: (f.facts.at(-1) as Extract<DriverFact, { kind: 'outcome' }>).error,
    });
    expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'failed' });
    expect(JSON.stringify(f.facts)).not.toContain('private native diagnostic');
  });
  it('initializes before durable dispatch and publishes completion only after tree disposal', async () => {
    const f = fixture();
    await f.ready();
    expect(f.beforeDispatch).toHaveBeenCalledOnce();
    expect(f.sent[1]).toMatchObject({
      type: 'user',
      client_composed: true,
      message: { content: f.invocation.request.message },
    });
    f.result();
    await f.operation.done;
    expect(f.owner.dispose).toHaveBeenCalledOnce();
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });
  it('keeps reading native cancellations while a question waits and sends no late response', async () => {
    const f = fixture();
    await f.ready();
    f.push(f.question());
    await vi.waitFor(() => expect(f.facts.some((fact) => fact.kind === 'interaction')).toBe(true));
    f.push({ type: 'control_cancel_request', request_id: 'request_1' });
    await vi.waitFor(() =>
      expect(f.facts.some((fact) => fact.kind === 'interaction-expired')).toBe(true),
    );
    await expect(
      f.operation.respond('question:request_1:0', {
        requestId: randomUUID(),
        kind: 'question',
        answer: { optionIds: ['0'] },
      }),
    ).rejects.toMatchObject({ code: 'INTERACTION_EXPIRED' });
    f.result();
    await f.operation.done;
    expect(f.sent.filter((frame) => frame.type === 'control_response')).toHaveLength(0);
  });
  it('deduplicates native questions, responds once and refuses mutation permissions', async () => {
    const f = fixture();
    await f.ready();
    f.push(f.question());
    f.push(f.question());
    await vi.waitFor(() =>
      expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(1),
    );
    await f.operation.respond('question:request_1:0', {
      requestId: randomUUID(),
      kind: 'question',
      answer: { optionIds: ['0'] },
    });
    f.push({
      type: 'control_request',
      request_id: 'write',
      request: { subtype: 'can_use_tool', tool_name: 'Write' },
    });
    await vi.waitFor(() =>
      expect(f.sent.filter((frame) => frame.type === 'control_response')).toHaveLength(2),
    );
    expect(f.sent.filter((frame) => frame.type === 'control_response')[1]).toMatchObject({
      response: { response: { behavior: 'deny' } },
    });
    f.result();
    await f.operation.done;
  });
  it('holds a successful result as unknown when process-tree settlement is unverified', async () => {
    const f = fixture('unknown');
    await f.ready();
    f.result();
    await f.operation.done;
    expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
  });
  it('cancels a pending question after positive tree settlement', async () => {
    const f = fixture();
    await f.ready();
    f.push(f.question());
    await vi.waitFor(() => expect(f.facts.some((fact) => fact.kind === 'interaction')).toBe(true));
    f.controller.abort();
    await f.operation.done;
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'cancelled' });
    expect(f.facts.some((fact) => fact.kind === 'interaction-expired')).toBe(true);
  });
  it('uses a native interrupt result and settles the tree before publishing cancellation evidence', async () => {
    const f = fixture('stopped', { disposeOnCancel: false });
    await f.ready();
    f.controller.abort();
    await vi.waitFor(() =>
      expect(
        f.sent.some((frame) => (frame.request as { subtype?: string })?.subtype === 'interrupt'),
      ).toBe(true),
    );
    expect(f.owner.dispose).not.toHaveBeenCalled();
    f.push({
      type: 'result',
      session_id: f.invocation.providerContext!.nativeSessionId,
      subtype: 'success',
      is_error: false,
      terminal_reason: 'aborted_streaming',
    });
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'native-result',
      result: { outcome: 'interrupted' },
    });
    expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'interrupted' });
    expect(f.owner.dispose).toHaveBeenCalledOnce();
  });
  it('preserves a completed native result when cancellation races with completion', async () => {
    const f = fixture('stopped', { disposeOnCancel: false });
    await f.ready();
    f.result();
    f.controller.abort();
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      source: 'native-result',
      result: { outcome: 'completed' },
    });
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });
  it('turns malformed post-dispatch protocol into a stop by SpecFlow, never a fabricated failure', async () => {
    const f = fixture();
    await f.ready();
    // A frame SpecFlow acts on, malformed (an assistant frame without its uuid).
    f.push({ type: 'assistant', message: { id: 'm', content: [] } });
    await f.operation.done;
    const outcomes = f.facts.filter((fact) => fact.kind === 'outcome');
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ outcome: 'interrupted', error: { code: 'INTERRUPTED' } });
    expect(outcomes[0]!.error!.message.startsWith(claudeLoss.rejected)).toBe(true);
  });
  it('replays a run with unknown frames before system/init and mid-Turn: ignored, the Turn completes', async () => {
    let initialized = false;
    const f = fixture('stopped', {
      // As the production driver: nothing but status may come before system/init.
      verifyFrame(frame) {
        if (!initialized && !(frame.type === 'system' && frame.subtype === 'status')) {
          if (frame.type !== 'system' || frame.subtype !== 'init') {
            throw new ClaudeProtocolError(`It sent ${String(frame.type)} before system/init.`);
          }

          initialized = true;
        }
      },
    });
    // Claude 2.1.355 with a fresh profile writes this before it answers `initialize`.
    f.push({ type: 'system', subtype: 'ui_invalidate' });
    await f.ready();
    const session = f.invocation.providerContext!.nativeSessionId;
    // The order seen on 2026-12-01 (Claude 2.1.312): Claude's bookkeeping before system/init.
    f.push({ type: 'command_lifecycle', session_id: session, uuid: randomUUID() });
    f.push({ type: 'feature_preview', session_id: session, detail: 'x'.repeat(5000) });
    f.push({ type: 'system', subtype: 'init', session_id: session });
    f.push({ type: 'system', subtype: 'ui_invalidate', session_id: session });
    f.push({ type: 'system', subtype: 'brand_new_subtype', session_id: session });
    f.push({ type: 'feature_preview', session_id: session });
    f.result();
    await f.operation.done;

    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
    expect(f.rejected).toEqual([]);
    const warnings = f.facts.flatMap((fact) =>
      fact.kind === 'text' && fact.notice === 'warning' ? [fact.text] : [],
    );
    // Once per kind; the harmless command_lifecycle and ui_invalidate are not said; no content is shown.
    expect(warnings).toEqual([
      'Claude sent output SpecFlow does not know (feature_preview). SpecFlow ignored it and the Turn went on.',
      'Claude sent output SpecFlow does not know (system/brand_new_subtype). SpecFlow ignored it and the Turn went on.',
    ]);
  });
  describe('allowlisted product CLI commands of an agent step execution Turn', () => {
    const allow = ['Bash(nevo-specflow tasks list *)', 'Bash(nevo-specflow workflow context *)'];
    const bash = (id: string, command: string) => ({
      type: 'control_request',
      request_id: id,
      request: {
        subtype: 'can_use_tool',
        tool_name: 'Bash',
        tool_use_id: 'tool_' + id,
        input: { command },
      },
    });
    const turn = (providerModeId: string) => ({
      selection: { providerId: 'claude', mode: 'workspace-write' as const, providerModeId },
      permissions: { allow },
    });
    const trusted = () =>
      Promise.resolve<ProductCliTrust>({
        trusted: true,
        identity: { real: '/opt/bin/nevo-specflow', size: 1, mtimeMs: 1, sha256: 'sha' },
      });

    it.each(['manual', 'acceptEdits', 'auto'])(
      'approves one exact allowlisted command in %s mode, records it, and sends the rest to the owner',
      async (mode) => {
        const f = fixture('stopped', { invocation: turn(mode), productCli: trusted });
        await f.ready();
        f.push(bash('ok', 'nevo-specflow tasks list SPEC-1 --json'));
        await vi.waitFor(() =>
          expect(f.sent.filter((frame) => frame.type === 'control_response')).toHaveLength(1),
        );
        expect(f.sent.find((frame) => frame.type === 'control_response')).toMatchObject({
          response: { response: { behavior: 'allow' } },
        });
        expect(f.facts).toContainEqual(
          expect.objectContaining({
            kind: 'text',
            text: expect.stringContaining('tasks list SPEC-1') as string,
          }),
        );
        const refused = [
          'nevo-specflow tasks list SPEC-1; rm x',
          'FOO=1 nevo-specflow tasks list SPEC-1',
          './nevo-specflow tasks list SPEC-1',
          'nevo-specflow workflow confirm SPEC-1',
          'nevo-specflow tasks list $(id)',
          'nevo-specflow tasks list *',
          'nevo-specflow tasks listing',
        ];
        for (const [index, command] of refused.entries()) {
          f.push(bash('no' + String(index), command));
        }

        await vi.waitFor(() =>
          expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(
            refused.length,
          ),
        );
        expect(f.sent.filter((frame) => frame.type === 'control_response')).toHaveLength(1);
        f.controller.abort();
        await f.operation.done;
      },
    );

    it('approves a list of allowlisted calls whose cd and redirections stay in the worktree', async () => {
      const workspace = await mkdtemp(join(tmpdir(), 'nevo-allowlist-'));
      await mkdir(join(workspace, 'specs'));
      const outside = await mkdtemp(join(tmpdir(), 'nevo-outside-'));
      try {
        const f = fixture('stopped', {
          invocation: {
            ...turn('auto'),
            executionContext: {
              kind: 'workspace-write',
              workspace,
              temporaryRoot: outside,
              workspaceIdentity: 'w',
              admission: { operationId: 'o', scope: 'project', workspace },
            },
          },
          productCli: trusted,
        });
        await f.ready();
        const root = workspace.replaceAll('\\', '/');
        const away = outside.replaceAll('\\', '/');
        f.push(
          bash(
            'ok',
            `cd "${root}" && nevo-specflow workflow context S --feedback "a (b); c" 2>&1; nevo-specflow tasks list S --json > .nevo/local/scratch/out.json`,
          ),
        );
        await vi.waitFor(() =>
          expect(f.sent.filter((frame) => frame.type === 'control_response')).toHaveLength(1),
        );
        const refused = [
          `cd ${away} && nevo-specflow tasks list S`,
          'cd .. && nevo-specflow tasks list S',
          'cd specs && nevo-specflow tasks list S',
          // A folder of the worktree that is not its root.
          `cd "${root}/specs" && nevo-specflow tasks list S`,
          'cd -P && nevo-specflow tasks list S > .nevo/local/scratch/x',
          'cd -- && nevo-specflow tasks list S',
          `cd "${root}" && nevo-specflow tasks list S > ../../escape.json`,
          `nevo-specflow tasks list S > ${away}/x.json`,
          `cd "${root}" && nevo-specflow tasks list S > .git`,
          `cd "${root}" && nevo-specflow tasks list S > .git/hooks/pre-commit`,
          `cd "${root}" && nevo-specflow tasks list S > .nevo/config.yaml`,
          // The shell may keep an earlier cd: a relative path without a leading absolute cd.
          'nevo-specflow tasks list S > .nevo/local/scratch/out.json',
          `nevo-specflow tasks list S --content-file ${away}/id_rsa`,
          'nevo-specflow tasks list S --content-file /c/Users/me/.ssh/id_rsa',
          'nevo-specflow tasks list S --tasks-file C:/Users/me/.ssh/id_rsa',
          'nevo-specflow tasks list S --tasks-file=/home/me/t.yaml',
          'nevo-specflow tasks list a=~/x',
          'nevo-specflow tasks list S | head -5',
          'S=1; nevo-specflow tasks list $S',
        ];
        for (const [index, command] of refused.entries()) {
          f.push(bash('no' + String(index), command));
        }

        await vi.waitFor(() =>
          expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(
            refused.length,
          ),
        );
        expect(f.sent.filter((frame) => frame.type === 'control_response')).toHaveLength(1);
        f.controller.abort();
        await f.operation.done;
      } finally {
        await rm(workspace, { recursive: true, force: true });
        await rm(outside, { recursive: true, force: true });
      }
    });

    it('sends an allowlisted command to the owner and records why when PATH is not trusted', async () => {
      const f = fixture('stopped', {
        invocation: turn('manual'),
        productCli: () =>
          Promise.resolve({
            trusted: false,
            reason: 'A PATH entry lies inside the Turn workspace.',
          }),
      });
      await f.ready();
      f.push(bash('a', 'nevo-specflow tasks list SPEC-1'));
      f.push(bash('b', 'nevo-specflow tasks list SPEC-2'));
      await vi.waitFor(() =>
        expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(2),
      );
      expect(f.sent.some((frame) => frame.type === 'control_response')).toBe(false);
      expect(
        f.facts.filter(
          (fact) => fact.kind === 'text' && fact.text.includes('PATH entry lies inside'),
        ),
      ).toHaveLength(1);
      f.controller.abort();
      await f.operation.done;
    });

    it.each(['manual', 'auto'])(
      'fails closed in %s mode: without trust information the owner approves each command',
      async (mode) => {
        // Claude's own work mode never substitutes Nevo's allowlist decision.
        const f = fixture('stopped', { invocation: turn(mode) });
        await f.ready();
        f.push(bash('a', 'nevo-specflow tasks list SPEC-1'));
        await vi.waitFor(() =>
          expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(1),
        );
        expect(f.sent.some((frame) => frame.type === 'control_response')).toBe(false);
        expect(f.facts).toContainEqual(
          expect.objectContaining({
            kind: 'text',
            text: expect.stringContaining('no product CLI trust information') as string,
          }),
        );
        f.controller.abort();
        await f.operation.done;
      },
    );

    it('re-checks the product CLI at each decision: one swapped mid-Turn goes to the owner', async () => {
      const answers: ProductCliTrust[] = [
        {
          trusted: true,
          identity: { real: '/opt/bin/nevo-specflow', size: 1, mtimeMs: 1, sha256: 'sha' },
        },
        { trusted: false, reason: 'nevo-specflow on PATH changed since the Turn started.' },
      ];
      const check = vi.fn(() => Promise.resolve(answers.shift() ?? answers[0]!));
      const f = fixture('stopped', { invocation: turn('auto'), productCli: check });
      await f.ready();
      f.push(bash('a', 'nevo-specflow tasks list SPEC-1'));
      await vi.waitFor(() =>
        expect(f.sent.filter((frame) => frame.type === 'control_response')).toHaveLength(1),
      );
      f.push(bash('b', 'nevo-specflow tasks list SPEC-2'));
      await vi.waitFor(() =>
        expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(1),
      );
      expect(check).toHaveBeenCalledTimes(2);
      expect(f.sent.filter((frame) => frame.type === 'control_response')).toHaveLength(1);
      expect(f.facts).toContainEqual(
        expect.objectContaining({
          kind: 'text',
          text: expect.stringContaining('changed since the Turn started') as string,
        }),
      );
      f.controller.abort();
      await f.operation.done;
    });

    it("records a Bash call Claude's auto mode allowed itself, with no host request and no owner prompt", async () => {
      const f = fixture('stopped', { invocation: turn('auto'), productCli: trusted });
      await f.ready();
      const session_id = f.invocation.providerContext!.nativeSessionId;
      f.push({
        type: 'assistant',
        uuid: 'a1',
        session_id,
        message: {
          id: 'a1',
          content: [
            { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'git status' } },
          ],
        },
      });
      // The classifier's own check, then the call's result: Claude decided, the host was not asked.
      for (const status of ['checking', 'done']) {
        f.push({
          type: 'system',
          subtype: 'permission_check_status',
          uuid: 'c-' + status,
          session_id,
          tool_use_id: 'tool-1',
          status,
        });
      }

      f.push({
        type: 'user',
        session_id,
        message: { content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'clean' }] },
      });
      f.result();
      await f.operation.done;
      expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
      expect(JSON.stringify(f.facts)).toContain('git status');
      expect(f.facts.some((fact) => fact.kind === 'interaction')).toBe(false);
      expect(f.sent.some((frame) => frame.type === 'control_response')).toBe(false);
    });

    it('asks the owner for every command of a Turn without an allowlist', async () => {
      const f = fixture('stopped', {
        invocation: { ...turn('manual'), permissions: undefined },
        productCli: trusted,
      });
      await f.ready();
      f.push(bash('ok', 'nevo-specflow tasks list SPEC-1'));
      await vi.waitFor(() =>
        expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(1),
      );
      f.controller.abort();
      await f.operation.done;
    });
  });
});

describe('owner messages written into a running Claude Turn', () => {
  const hint = { messageId: randomUUID(), text: 'Be careful: the write must be transactional.' };
  const echo = (f: ReturnType<typeof fixture>, uuid: unknown, content: string) =>
    f.push({
      type: 'user',
      session_id: f.invocation.providerContext!.nativeSessionId,
      uuid,
      isReplay: true,
      parent_tool_use_id: null,
      message: { role: 'user', content },
    });
  const request = (f: ReturnType<typeof fixture>) => f.sent.find((frame) => frame.type === 'user')!;

  it('is read mid-Turn: Claude echoes it where it took it, and the Turn ends with one result', async () => {
    const f = fixture();
    await f.ready();
    echo(f, request(f).uuid, 'Literal @file /command');

    await f.operation.input!(hint);
    echo(f, hint.messageId, hint.text);
    f.result();
    await f.operation.done;

    expect(f.sent.filter((frame) => frame.type === 'user').at(-1)).toMatchObject({
      uuid: hint.messageId,
      message: { role: 'user', content: hint.text },
    });
    expect(f.facts.filter((fact) => fact.kind === 'owner-message')).toEqual([
      { kind: 'owner-message', key: hint.messageId, text: hint.text },
    ]);
    expect(f.facts.filter((fact) => fact.kind === 'outcome')).toEqual([
      { kind: 'outcome', outcome: 'completed' },
    ]);
  });

  it('taken after a result, runs on as one more result of the same Turn', async () => {
    const f = fixture();
    await f.ready();
    await f.operation.input!(hint);
    f.result();
    echo(f, hint.messageId, hint.text);
    f.push({
      type: 'result',
      session_id: f.invocation.providerContext!.nativeSessionId,
      subtype: 'success',
      is_error: false,
      result: 'Done, transactionally.',
    });
    await f.operation.done;

    expect(
      f.facts.flatMap((fact) =>
        fact.kind === 'text' && fact.channel === 'answer'
          ? [[fact.key, fact.text]]
          : fact.kind === 'owner-message'
            ? [['owner', fact.text]]
            : [],
      ),
    ).toEqual([
      ['answer', 'Answer'],
      ['owner', hint.text],
      ['answer:2', 'Done, transactionally.'],
    ]);
    expect(f.facts.filter((fact) => fact.kind === 'outcome')).toHaveLength(1);
  });

  it('given before the request was sent, is written right after it', async () => {
    const f = fixture('stopped', { launchDelay: 20 });
    await f.operation.input!(hint);
    await f.ready();
    await vi.waitFor(() =>
      expect(f.sent.filter((frame) => frame.type === 'user').map((frame) => frame.uuid)).toEqual([
        expect.any(String),
        hint.messageId,
      ]),
    );
    f.controller.abort();
    await f.operation.done;
  });

  it('is refused once the last result was read, and after a Stop; an unread one never holds a Stop', async () => {
    const f = fixture();
    await f.ready();
    f.result();
    await f.operation.done;
    await expect(f.operation.input!(hint)).rejects.toMatchObject({
      code: 'TURN_CONFLICT',
      details: { reason: 'turn-input-closed' },
    });

    const stopped = fixture();
    await stopped.ready();
    await stopped.operation.input!(hint);
    stopped.controller.abort();
    await stopped.operation.done;
    expect(stopped.facts.some((fact) => fact.kind === 'owner-message')).toBe(false);
    await expect(
      stopped.operation.input!({ ...hint, messageId: randomUUID() }),
    ).rejects.toBeInstanceOf(SessionError);
  });

  it('is delivered when Claude echoes it with its own id: in order, a repeated echo once', async () => {
    const f = fixture();
    await f.ready();
    const second = { messageId: randomUUID(), text: 'And log the rollback.' };
    await f.operation.input!(hint);
    await f.operation.input!(second);
    // Not delivered before its echo.
    expect(f.facts.some((fact) => fact.kind === 'owner-message')).toBe(false);
    echo(f, hint.messageId, hint.text);
    echo(f, hint.messageId, hint.text);
    echo(f, second.messageId, second.text);
    f.result();
    await f.operation.done;

    expect(f.facts.flatMap((fact) => (fact.kind === 'owner-message' ? [fact.key] : []))).toEqual([
      hint.messageId,
      second.messageId,
    ]);
  });

  it('refuses an echo of a message it never sent', async () => {
    const f = fixture();
    await f.ready();
    echo(f, randomUUID(), 'Not ours');
    await f.operation.done;
    expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'interrupted' });
  });
});

describe("Claude's echo of SpecFlow's own control responses (--replay-user-messages)", () => {
  // Claude 2.1.312 with `--replay-user-messages` writes every control_response it took for one of
  // its own requests back to its output once, as it was sent.
  const echoOf = (frame: Record<string, unknown>) => ({ ...frame });
  const refused =
    claudeLoss.rejected +
    ' It answered a control request SpecFlow did not send or no longer waits for.';
  const interruptedBy = (message: string) => ({
    kind: 'outcome',
    outcome: 'interrupted',
    error: { code: 'INTERRUPTED', message },
  });
  const answer = () => ({
    requestId: randomUUID(),
    kind: 'question' as const,
    answer: { optionIds: ['0'] },
  });

  it('takes the echo of the answer to a multi-question batch, and the Turn completes', async () => {
    const f = fixture();
    await f.ready();
    const frame = f.question();
    frame.request.input.questions.push({
      question: 'Second',
      options: [{ label: 'C' }],
      multiSelect: false,
    });
    f.push(frame);
    await vi.waitFor(() =>
      expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(1),
    );
    await expect(
      f.operation.respond('question:request_1:0', {
        ...answer(),
        additionalAnswers: [answer().answer],
      }),
    ).resolves.toEqual({ deliveredKeys: ['question:request_1:0'] });
    const response = f.sent.find((sent) => sent.type === 'control_response')!;
    f.push(echoOf(response));
    f.result();
    await f.operation.done;

    expect(f.rejected).toEqual([]);
    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });

  it("takes the echo of SpecFlow's own refusal of a tool", async () => {
    const f = fixture();
    await f.ready();
    f.push({
      type: 'control_request',
      request_id: 'write',
      request: { subtype: 'can_use_tool', tool_name: 'Write' },
    });
    await vi.waitFor(() =>
      expect(f.sent.filter((sent) => sent.type === 'control_response')).toHaveLength(1),
    );
    f.push(echoOf(f.sent.find((sent) => sent.type === 'control_response')!));
    f.result();
    await f.operation.done;

    expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  });

  it('refuses a second echo of the same answer', async () => {
    const f = fixture();
    await f.ready();
    f.push(f.question());
    await vi.waitFor(() => expect(f.facts.some((fact) => fact.kind === 'interaction')).toBe(true));
    await f.operation.respond('question:request_1:0', answer());
    const response = f.sent.find((sent) => sent.type === 'control_response')!;
    f.push(echoOf(response));
    f.push(echoOf(response));
    await f.operation.done;

    // The first echo is taken; only the second is refused. SpecFlow's own stop of a process tree
    // proven ended settles as interrupted (D7).
    expect(f.rejected).toEqual([refused]);
    expect(f.facts.at(-1)).toMatchObject(interruptedBy(refused));
  });

  it.each([
    ['a request SpecFlow never answered', 'request_1'],
    ['a request SpecFlow never saw', 'unknown'],
  ])('still refuses a control response for %s', async (_, requestId) => {
    const f = fixture();
    await f.ready();
    f.push(f.question());
    await vi.waitFor(() => expect(f.facts.some((fact) => fact.kind === 'interaction')).toBe(true));
    f.push({
      type: 'control_response',
      response: { subtype: 'success', request_id: requestId, response: { behavior: 'allow' } },
    });
    await f.operation.done;

    expect(f.rejected).toEqual([refused]);
    expect(f.facts.at(-1)).toMatchObject(interruptedBy(refused));
  });
});
