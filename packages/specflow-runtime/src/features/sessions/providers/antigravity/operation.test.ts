import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { DriverFact } from '../../persistence/protocol';
import type { Invocation } from '../driver';
import { validateDriverFact } from '../facts';
import { ProviderProcessError } from '../process';
import { createAntigravityOperation, type AntigravityProcess } from './operation';

function fixture(
  options: {
    disposition?: 'stopped' | 'unknown';
    resume?: boolean;
    beforeInput?: () => Promise<void>;
    dispatchValidation?: (signal: AbortSignal) => Promise<void>;
    nativeIdle?: (signal: AbortSignal) => Promise<void>;
    withoutInteractions?: boolean;
    nativeExitCode?: number;
    forcedSettlement?: boolean;
    discoveryUnverified?: boolean;
    /** After its output ended the process runs on until the operation is aborted. */
    runsOn?: boolean;
    /** How the process ended, when it did so before SpecFlow stopped it. */
    exitedItself?: { code: number | null; signal: NodeJS.Signals | null };
  } = {},
) {
  const facts: DriverFact[] = [];
  const writes: unknown[] = [];
  const frames: string[] = [];
  let ended = false;
  let naturalExit = false;
  let endedMidLine = false;
  let broken: Error | undefined;
  let wake: (() => void) | undefined;
  const launchAborted = Promise.withResolvers<void>();
  const closing = vi.fn();
  const exit = Promise.withResolvers<{ code: number | null; signal: NodeJS.Signals | null }>();
  const push = (frame: unknown) => {
    frames.push(JSON.stringify(frame));
    wake?.();
  };

  /** Antigravity's output ends inside this line, or reading it fails. */
  const cutOutput = (end: string | Error) => {
    if (typeof end === 'string') {
      endedMidLine = true;
      frames.push(end);
    } else {
      broken = end;
    }

    wake?.();
  };

  const nativeId = 'native-conversation-1';
  const beforeDispatch = vi.fn(() => Promise.resolve());
  const beforeInput = vi.fn(options.beforeInput ?? (() => Promise.resolve()));
  const invocation: Invocation = {
    sessionId: randomUUID(),
    turnId: randomUUID(),
    invocationId: randomUUID(),
    request: { requestId: randomUUID(), message: 'Literal /command @file' },
    selection: {
      providerId: 'antigravity',
      mode: 'workspace-write',
      providerModeId: 'accept-edits',
    },
    executionContext: {
      kind: 'workspace-write',
      workspace: '/workspace',
      temporaryRoot: '/temp',
      workspaceIdentity: 'workspace-1',
      admission: { operationId: randomUUID(), scope: 'project', workspace: '/workspace' },
    },
    providerContext: {
      nativeSessionId: options.resume ? nativeId : randomUUID(),
      resume: options.resume ?? false,
    },
    beforeDispatch,
  };
  const owner: AntigravityProcess = {
    endedMidLine: () => endedMidLine,
    done: exit.promise,
    write(line) {
      writes.push(JSON.parse(line));

      return Promise.resolve();
    },
    endInput: vi.fn(() => {
      naturalExit = true;
      ended = true;
      wake?.();
      exit.resolve({ code: options.nativeExitCode ?? 0, signal: null });

      return Promise.resolve();
    }),
    async *lines() {
      try {
        while (!ended || frames.length) {
          if (!frames.length) {
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }

          wake = undefined;
          if (broken) {
            throw broken;
          }

          const frame = frames.shift();
          if (frame !== undefined) {
            yield frame;
          }
        }
      } finally {
        if (options.runsOn) {
          closing();
          await launchAborted.promise;
        }
      }
    },
    dispose: vi.fn(() => {
      ended = true;
      wake?.();
      exit.resolve({ code: 0, signal: null });

      return Promise.resolve({
        process: {
          state: options.disposition ?? 'stopped',
          reason:
            options.disposition === 'unknown'
              ? ('unverified-tree' as const)
              : naturalExit && !options.forcedSettlement
                ? ('group-exited' as const)
                : ('tree-killed' as const),
        },
        cleanup: [],
        ...(options.exitedItself
          ? { exit: options.exitedItself, exitedItself: true as const }
          : {}),
      });
    }),
  };
  const bridgeDone = Promise.withResolvers<void>();
  const bridge = {
    done: bridgeDone.promise,
    activate: vi.fn(),
    disableContinuation: vi.fn(),
    awaitNativeIdle: vi.fn(options.nativeIdle ?? (() => Promise.resolve())),
    respond: vi.fn((key: string) => Promise.resolve({ deliveredKeys: [key] })),
    releaseFileAccess: vi.fn(),
    processSettlementVerified: () => !options.discoveryUnverified,
    close: vi.fn(() => {
      bridgeDone.resolve();

      return Promise.resolve();
    }),
  };
  const controller = new AbortController();
  const operation = createAntigravityOperation(
    invocation,
    (fact) => {
      validateDriverFact(fact);
      facts.push(fact);

      return Promise.resolve();
    },
    controller.signal,
    {
      launch: (signal) => {
        signal.addEventListener('abort', () => launchAborted.resolve(), { once: true });

        return Promise.resolve({
          owner,
          ...(!options.withoutInteractions ? { interactions: bridge } : {}),
        });
      },
      beforeInput,
      beforeDispatch: options.dispatchValidation,
      cliVersion: () => '1.5.25',
    },
  );
  const init = (id = nativeId, model?: string) =>
    push({
      event: 'init',
      conversation_id: id,
      init: {
        cwd: '/workspace',
        tools: ['view_file'],
        permission_mode: 'strict',
        ...(model !== undefined ? { model } : {}),
      },
    });
  const result = () =>
    push({
      event: 'result',
      result: { conversation_id: nativeId, status: 'SUCCESS', response: 'A short answer' },
    });
  const ready = () => vi.waitFor(() => expect(writes).toHaveLength(1));

  return {
    invocation,
    facts,
    writes,
    push,
    cutOutput,
    init,
    result,
    ready,
    operation,
    beforeDispatch,
    beforeInput,
    bridge,
    owner,
    controller,
    closing,
  };
}

describe('Antigravity operation lifecycle', () => {
  it('passes the initialization deadline to dispatch validation and bounds an ignored abort', async () => {
    vi.useFakeTimers();
    const stalled = Promise.withResolvers<void>();
    let validationSignal: AbortSignal | undefined;
    try {
      const f = fixture({
        dispatchValidation: (signal) => {
          validationSignal = signal;

          return stalled.promise;
        },
      });
      f.init();
      await vi.waitFor(() => expect(validationSignal).toBeDefined());
      await vi.advanceTimersByTimeAsync(10000);
      await f.operation.done;
      expect(validationSignal?.aborted).toBe(true);
      expect(f.writes).toEqual([]);
      expect(await f.operation.settlement).toMatchObject({
        source: 'not-started',
        process: 'stopped',
      });
      stalled.resolve();
      await Promise.resolve();
      expect(f.writes).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
  it('bounds a stalled dispatch revalidation and never writes user input after expiry', async () => {
    const f = fixture();
    const stalled = Promise.withResolvers<void>();
    f.beforeDispatch.mockImplementation(() => stalled.promise);
    f.init();
    await vi.waitFor(() => expect(f.beforeDispatch).toHaveBeenCalledOnce());
    vi.useFakeTimers();
    try {
      // The initialization deadline was scheduled before fake timers: use the
      // operation cancellation path here, with a deliberately uncooperative port.
      f.controller.abort('user-cancel');
      await f.operation.done;
      expect(f.writes).toEqual([]);
      expect(await f.operation.settlement).toMatchObject({ source: 'not-started' });
      stalled.resolve();
      await Promise.resolve();
      expect(f.writes).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drains post-result output without publishing extra execution facts', async () => {
    const f = fixture();
    f.init();
    await f.ready();
    f.result();
    // Exceeds ordinary pipe capacity; a native producer can require these reads
    // before it can exit. Trailing diagnostics need not be protocol frames.
    for (let index = 0; index < 64; index++) {
      f.push({ event: 'diagnostic', value: 'x'.repeat(8192) });
    }

    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({ source: 'native-result' });
    expect(f.facts.filter((fact) => fact.kind === 'outcome')).toHaveLength(1);
  });

  it('rejects unbounded post-result output rather than accepting success', async () => {
    const f = fixture();
    f.init();
    await f.ready();
    f.result();
    for (let index = 0; index < 5; index++) {
      f.push({ event: 'diagnostic', value: 'x'.repeat(1024 * 1024) });
    }

    await f.operation.done;
    expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
  });

  it('drains native input and waits for positive idle before publishing the result', async () => {
    const idle = Promise.withResolvers<void>();
    const f = fixture({ nativeIdle: () => idle.promise });
    f.init();
    await f.ready();
    f.result();
    await vi.waitFor(() => expect(f.owner.endInput).toHaveBeenCalledOnce());
    expect(f.bridge.disableContinuation).toHaveBeenCalledOnce();
    expect(f.bridge.awaitNativeIdle).toHaveBeenCalledOnce();
    expect(f.owner.dispose).not.toHaveBeenCalled();
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
    idle.resolve();
    await f.operation.done;
    expect(f.bridge.releaseFileAccess).toHaveBeenCalledOnce();
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'native-result',
      result: { outcome: 'completed' },
    });
  });

  it('does not accept a successful result without an idle transport', async () => {
    const f = fixture({ withoutInteractions: true });
    f.init();
    await f.ready();
    f.result();
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'unverified',
    });
    expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
  });

  it('does not accept a successful result when the idle receipt fails', async () => {
    const f = fixture({ nativeIdle: () => Promise.reject(new Error('idle request failed')) });
    f.init();
    await f.ready();
    f.result();
    await f.operation.done;
    expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
  });

  it('bounds missing idle evidence after a terminal frame without fabricating success', async () => {
    const f = fixture({
      nativeIdle: (signal) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('idle aborted')), { once: true });
        }),
    });
    f.init();
    await f.ready();
    vi.useFakeTimers();
    try {
      f.result();
      await vi.waitFor(() => expect(f.bridge.awaitNativeIdle).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(5000);
      await f.operation.done;
      expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
      expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a nominally successful result followed by a failed native exit', async () => {
    const f = fixture({ nativeExitCode: 1 });
    f.init();
    await f.ready();
    f.result();
    await f.operation.done;
    expect(f.facts.at(-1)).toMatchObject({
      kind: 'lost',
      stop: {
        by: 'unknown',
        detail: 'The Antigravity process reported a result but did not exit cleanly.',
      },
    });
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
  });

  it('does not accept a pending terminal success if cancellation races the idle receipt', async () => {
    const idle = Promise.withResolvers<void>();
    const f = fixture({ nativeIdle: () => idle.promise });
    f.init();
    await f.ready();
    f.result();
    await vi.waitFor(() => expect(f.bridge.awaitNativeIdle).toHaveBeenCalledOnce());
    f.controller.abort('user-cancel');
    await f.operation.done;
    idle.resolve();
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'forced-stop',
    });
    expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
  });

  it('bounds a missing graceful process exit even after receiving positive native idle', async () => {
    const f = fixture();
    vi.mocked(f.owner.endInput).mockResolvedValue(undefined);
    f.init();
    await f.ready();
    vi.useFakeTimers();
    try {
      f.result();
      await vi.waitFor(() => expect(f.bridge.awaitNativeIdle).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(5000);
      await f.operation.done;
      expect(await f.operation.settlement).toMatchObject({
        process: 'stopped',
        source: 'forced-stop',
      });
      expect(f.facts.at(-1)).toMatchObject({
        kind: 'lost',
        stop: {
          by: 'specflow',
          detail: 'Antigravity did not finish within 5 s after its result, so SpecFlow stopped it.',
        },
      });
      expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves a failed native result after positive idle and its expected nonzero exit', async () => {
    const f = fixture({ nativeExitCode: 1 });
    f.init();
    await f.ready();
    f.push({
      event: 'result',
      result: { conversation_id: 'native-conversation-1', status: 'ERROR', response: '' },
    });
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'native-result',
      result: { outcome: 'failed' },
    });
    expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'failed' });
  });

  it('does not settle success if surviving native children require forced termination', async () => {
    const f = fixture({ forcedSettlement: true });
    f.init();
    await f.ready();
    f.result();
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'forced-stop',
    });
    expect(f.facts.at(-1)).toMatchObject({
      kind: 'lost',
      stop: {
        by: 'specflow',
        detail:
          'Antigravity reported a result but left processes running, so SpecFlow stopped them.',
      },
    });
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
  });

  it('says the model of its init, and nothing when it names none', async () => {
    for (const model of ['gemini-3-pro', undefined]) {
      const f = fixture();
      f.init(undefined, model);
      await f.ready();
      expect(f.facts.filter((fact) => fact.kind === 'model')).toEqual(
        model === undefined ? [] : [{ kind: 'model', model }],
      );
    }
  });

  it('validates native setup, persists actual context and dispatches exactly once before accepting questions', async () => {
    const f = fixture();
    expect(f.writes).toEqual([]);
    f.init();
    await f.ready();
    expect(f.beforeInput).toHaveBeenCalledOnce();
    expect(f.facts[0]).toEqual({ kind: 'correlation', providerSessionId: 'native-conversation-1' });
    expect(f.beforeDispatch).toHaveBeenCalledOnce();
    expect(f.bridge.activate).toHaveBeenCalledOnce();
    expect(f.writes).toEqual([{ event: 'user', message: { content: 'Literal /command @file' } }]);
    const response = {
      requestId: randomUUID(),
      kind: 'question' as const,
      answer: { optionIds: [], text: 'answer' },
    };
    expect(await f.operation.respond('question-1', response)).toEqual({
      deliveredKeys: ['question-1'],
    });
    f.result();
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'native-result',
      result: { kind: 'outcome', outcome: 'completed' },
    });
    await expect(f.operation.respond('question-1', response)).rejects.toMatchObject({
      code: 'INTERACTION_EXPIRED',
    });
  });

  it('does not poison canonical context or dispatch if effective native setup fails validation', async () => {
    const f = fixture({ beforeInput: () => Promise.reject(new Error('policy rejected')) });
    f.init();
    await f.operation.done;
    expect(f.writes).toEqual([]);
    expect(f.facts.some((fact) => fact.kind === 'correlation')).toBe(false);
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'not-started',
    });
  });

  it('rejects a replacement native context when resuming an existing Session', async () => {
    const f = fixture({ resume: true });
    f.init('replacement-context');
    await f.operation.done;
    expect(f.writes).toEqual([]);
    expect(f.beforeInput).not.toHaveBeenCalled();
    expect(f.facts.some((fact) => fact.kind === 'correlation')).toBe(false);
    // A protocol error, not a refused resume (ADR 0036: only Codex's id mismatch is one).
    const last = f.facts.at(-1);
    expect(last?.kind === 'outcome' && last.error?.reason).toBeFalsy();
  });

  // `agy --conversation <missing or deleted id>`, CLI 1.5.25 (recorded V2,
  // docs/reference/providers/antigravity-provider.md): no `init`, this result, then exit 1.
  const missingConversation = (numTurns = 0) => ({
    event: 'result',
    result: {
      conversation_id: 'native-conversation-1',
      status: 'ERROR',
      response: '',
      error: 'conversation "native-conversation-1" not found',
      duration_seconds: 0.0004108,
      num_turns: numTurns,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        thinking_tokens: 0,
        cache_read_tokens: 0,
        total_tokens: 0,
      },
      finished_reason: 'error',
    },
  });

  it('ends a resume answered by an ERROR result of no Turn as refused (recorded V2)', async () => {
    const f = fixture({ resume: true });
    f.push(missingConversation());
    await f.operation.done;
    expect(f.writes).toEqual([]);
    expect(f.beforeInput).not.toHaveBeenCalled();
    expect(f.facts.some((fact) => fact.kind === 'correlation')).toBe(false);
    expect(f.facts.at(-1)).toEqual({
      kind: 'outcome',
      outcome: 'failed',
      error: {
        code: 'PROVIDER_UNAVAILABLE',
        message: 'Antigravity did not resume the conversation of this Session.',
        reason: 'native-resume-refused',
      },
    });
  });

  it('classifies the ERROR result only on a resume with no Turn, never by its text', async () => {
    const unclassified = {
      kind: 'outcome',
      outcome: 'failed',
      error: {
        code: 'PROVIDER_UNAVAILABLE',
        message: 'Antigravity could not initialize the requested operation.',
      },
    };
    // A new conversation: there is nothing to resume.
    const fresh = fixture();
    fresh.push(missingConversation());
    await fresh.operation.done;
    expect(fresh.facts.at(-1)).toEqual(unclassified);
    // A result that counts a Turn is no refusal of the resume.
    const ran = fixture({ resume: true });
    ran.push(missingConversation(1));
    await ran.operation.done;
    expect(ran.facts.at(-1)).toEqual(unclassified);
  });

  it('keeps a received terminal answer unknown when stopped-tree evidence is uncertain', async () => {
    const f = fixture({ disposition: 'unknown' });
    f.init();
    await f.ready();
    f.result();
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      process: 'unknown',
      source: 'unverified',
    });
    expect(f.bridge.releaseFileAccess).not.toHaveBeenCalled();
    expect(f.facts.at(-1)).toMatchObject({ kind: 'lost', stop: { by: 'unknown' } });
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
  });

  it('does not fabricate cancellation after dispatched work is forced to stop without native result', async () => {
    const f = fixture();
    f.init();
    await f.ready();
    f.controller.abort('user-cancel');
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'forced-stop',
    });
    expect(f.facts.at(-1)).toMatchObject({ kind: 'lost', stop: { by: 'owner' } });
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
  });

  it('treats an uncertain native stdin write as possibly dispatched work, never as safely retryable initialization', async () => {
    const f = fixture();
    vi.spyOn(f.owner, 'write').mockRejectedValue(new Error('stdin failed'));
    f.init();
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'unverified',
    });
    expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
    expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
  });

  it('disables continuation before process cleanup on protocol failure and says SpecFlow stopped it', async () => {
    const f = fixture();
    f.init();
    await f.ready();
    f.push({ event: 'result', result: { status: 'invalid' } });
    await f.operation.done;
    expect(f.bridge.disableContinuation).toHaveBeenCalledOnce();
    expect(f.bridge.disableContinuation.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(f.owner.dispose).mock.invocationCallOrder[0]!,
    );
    const detail =
      'SpecFlow stopped the Antigravity process because it sent output that SpecFlow does not support. SpecFlow could not accept its result frame.';
    const stop = { by: 'specflow', detail, lastMethod: 'result', cliVersion: '1.5.25' };
    const interrupted = {
      kind: 'outcome',
      outcome: 'interrupted',
      error: { code: 'INTERRUPTED', message: detail, stop },
    };
    expect(await f.operation.settlement).toEqual({
      process: 'stopped',
      source: 'host-stopped',
      result: interrupted,
      stop,
    });
    expect(f.facts.at(-1)).toEqual(interrupted);
  });

  it('records that Antigravity ended by itself when its output stops inside a frame', async () => {
    const f = fixture({ exitedItself: { code: 0, signal: null } });
    f.init();
    await f.ready();
    f.cutOutput('{"event":"step_up');
    await f.operation.done;
    const settled = await f.operation.settlement;
    expect(settled).toMatchObject({
      process: 'stopped',
      source: 'unverified',
      stop: {
        by: 'provider',
        detail: 'The Antigravity process ended before it reported a result.',
      },
    });
    expect(settled?.result).toBeUndefined();
  });

  it('still takes a stop while it waits for a process that ended its output inside a frame', async () => {
    const f = fixture({ runsOn: true });
    f.init();
    await f.ready();
    f.cutOutput('{"event":"step_up');
    await vi.waitFor(() => expect(f.closing).toHaveBeenCalled());
    f.controller.abort('shutdown');
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      source: 'forced-stop',
      stop: { by: 'specflow', detail: 'The Runtime shut down while the agent worked.' },
    });
  });

  it('names a frame over the limit as refused output', async () => {
    const f = fixture();
    f.init();
    await f.ready();
    f.cutOutput(new ProviderProcessError('FRAME_TOO_LARGE', 'Too large.'));
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      source: 'host-stopped',
      stop: {
        by: 'specflow',
        detail:
          'SpecFlow stopped the Antigravity process because it sent output that SpecFlow does not support. It sent a message over 1 MiB.',
      },
    });
  });

  it('does not infer a terminal result from EOF or process exit alone', async () => {
    const f = fixture();
    f.init();
    await f.ready();
    await f.owner.dispose();
    await f.operation.done;
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'unverified',
    });
    expect(f.facts.at(-1)).toMatchObject({
      kind: 'lost',
      stop: {
        by: 'unknown',
        detail: 'The output of the Antigravity process ended before it reported a result.',
      },
    });
  });

  it('does not dispatch if cancellation races the durable dispatch barrier', async () => {
    const f = fixture();
    f.beforeDispatch.mockImplementation(() => {
      f.controller.abort('user-cancel');

      return Promise.resolve();
    });
    f.init();
    await f.operation.done;
    expect(f.writes).toEqual([]);
    expect(await f.operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'not-started',
      result: { outcome: 'cancelled' },
    });
  });

  it.each(['completion', 'cancellation'])(
    'preserves unknown discovery process settlement after native %s',
    async (ending) => {
      const f = fixture({ discoveryUnverified: true });
      f.init();
      await f.ready();
      if (ending === 'completion') {
        f.result();
      } else {
        f.controller.abort('user-cancel');
      }

      await f.operation.done;
      expect(await f.operation.settlement).toMatchObject({
        process: 'unknown',
        source: 'unverified',
      });
      expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
      expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
    },
  );
});
