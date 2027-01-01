import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { DriverFact } from '../../persistence/protocol';
import type { Invocation } from '../driver';
import type { CodexArtifactLaunch } from './artifact-channel';
import { productCommandNote } from './command-shell';
import { disabledCodexFeatures } from './installation';
import { projectFolder } from './project-folder.fixture';
import { createCodexOperation, resumeCodexThread } from './operation';
import { CodexRpcError } from './rpc';
import { ProviderProcessError } from '../process';

function fixture(
  options: {
    unknown?: boolean;
    /** An unknown notification arrives before the thread exists. */
    earlyNotice?: boolean;
    persistFails?: boolean;
    /** The store refuses the agent's and SpecFlow's texts. */
    textFails?: boolean;
    /** How the process ended; by default SpecFlow stopped it. */
    exit?: { code: number | null; signal: NodeJS.Signals | null; itself?: true };
    beforeInputFails?: boolean;
    replyFails?: boolean;
    homeMismatch?: boolean;
    resume?: boolean;
    /** `thread/resume` answers with this JSON-RPC error instead of the thread. */
    resumeError?: Record<string, unknown>;
    permissions?: Invocation['permissions'];
    artifacts?: Invocation['artifacts'];
    /** The MCP servers the process reports; none by default. */
    servers?: { name: string; tools: Record<string, unknown> }[];
    /** The project has its own `.codex` folder. */
    projectFolder?: boolean;
    commandPath?: string;
    /** A folder that exists, when the test judges paths. */
    workspace?: string;
    productCli?: Parameters<typeof createCodexOperation>[3]['productCli'];
  } = {},
) {
  const workspace = options.workspace ?? resolve('codex-owned-workspace');
  const facts: DriverFact[] = [];
  const stopped: string[] = [];
  const ignored: string[] = [];
  const launched: (CodexArtifactLaunch | undefined)[] = [];
  const sent: { id?: number | string; method?: string; params?: Record<string, unknown> }[] = [];
  const incoming: string[] = [];
  let ended = false;
  let endedMidLine = false;
  let broken: Error | undefined;
  let wake: (() => void) | undefined;
  const pushLine = (line: string) => {
    incoming.push(line);
    wake?.();
  };

  const push = (frame: unknown) => pushLine(JSON.stringify(frame));

  const abort = new AbortController();
  const beforeDispatch = vi.fn(() => {
    expect(facts).toContainEqual({ kind: 'correlation', providerSessionId: 'native-thread' });
    expect(facts).toContainEqual({ kind: 'model', model: expect.any(String) as string });

    return Promise.resolve();
  });
  const invocation: Invocation = {
    sessionId: randomUUID(),
    turnId: randomUUID(),
    invocationId: randomUUID(),
    request: { requestId: randomUUID(), message: 'Literal @file /command' },
    selection: {
      providerId: 'codex',
      mode: 'workspace-write',
      providerModeId: 'default',
      effort: 'low',
    },
    executionContext: { kind: 'no-effects' },
    providerContext: {
      nativeSessionId: options.resume ? 'native-thread' : 'reservation',
      resume: options.resume === true,
    },
    ...(options.permissions ? { permissions: options.permissions } : {}),
    ...(options.artifacts ? { artifacts: options.artifacts } : {}),
    beforeDispatch,
  };
  const operation = createCodexOperation(
    invocation,
    (fact) => {
      if (fact.kind === 'outcome' && options.persistFails) {
        throw new Error('store unavailable');
      }

      if (fact.kind === 'text' && options.textFails) {
        throw new Error('text refused');
      }

      facts.push(fact);

      return Promise.resolve();
    },
    abort.signal,
    {
      workspace,
      home: () => resolve('private-home'),
      cliVersion: () => '0.167.0',
      onStopped: (reason) => stopped.push(reason),
      onIgnored: (name) => ignored.push(name),
      commandPath: () => options.commandPath,
      ...(options.productCli ? { productCli: options.productCli } : {}),
      beforeInput() {
        if (options.beforeInputFails) {
          throw new Error('changed installation');
        }

        return Promise.resolve();
      },
      launch(_signal, artifacts) {
        launched.push(artifacts);

        return Promise.resolve({
          write(line: string) {
            const frame = JSON.parse(line) as (typeof sent)[number];
            if (!frame.method && options.replyFails) {
              throw new Error('stdin failed');
            }

            sent.push(frame);
            const responses: Record<string, unknown> = {
              initialize: {
                userAgent: 'controlled-codex',
                codexHome: resolve(options.homeMismatch ? 'original-cli-home' : 'private-home'),
              },
              'configRequirements/read': { requirements: null },
              'experimentalFeature/list': {
                data: [
                  ...disabledCodexFeatures.map((name) => ({ name, enabled: false })),
                  { name: 'code_mode_host', enabled: true },
                ],
              },
              'config/read': { layers: options.projectFolder ? projectFolder.layers : [] },
              'mcpServerStatus/list': { data: options.servers ?? [] },
              'account/read': { account: { type: 'chatgpt' } },
              'model/list': {
                data: [
                  {
                    model: 'controlled-model',
                    displayName: 'Controlled',
                    supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
                  },
                ],
              },
              'thread/start': {
                model: 'controlled-model',
                cwd: workspace,
                approvalPolicy: 'on-request',
                approvalsReviewer: 'user',
                sandbox: {
                  type: 'workspaceWrite',
                  networkAccess: false,
                  writableRoots: [],
                  excludeTmpdirEnvVar: true,
                  excludeSlashTmp: true,
                },
                thread: { id: 'native-thread', ephemeral: false, turns: [] },
              },
              'turn/start': { turn: { id: 'native-turn', status: 'inProgress' } },
              'turn/interrupt': {},
            };
            if (options.earlyNotice && frame.method === 'thread/start') {
              push({ method: 'custom/early', params: {} });
            }

            if (frame.id !== undefined && frame.method) {
              if (frame.method === 'thread/resume' && options.resumeError) {
                push({ error: options.resumeError, id: frame.id });
              } else if (frame.method === 'thread/resume') {
                push({
                  method: 'thread/tokenUsage/updated',
                  params: {
                    threadId: 'native-thread',
                    turnId: 'previous-turn',
                    tokenUsage: { total: { inputTokens: 42 } },
                  },
                });
                push({ method: 'thread/goal/cleared', params: { threadId: 'native-thread' } });
                push({ id: frame.id, result: responses['thread/start'] });
              } else {
                if (!(frame.method in responses)) {
                  throw new Error('Unexpected RPC');
                }

                push({ id: frame.id, result: responses[frame.method] });
                if (frame.method === 'initialize' && options.projectFolder) {
                  push(projectFolder.notice);
                }
              }

              if (frame.method === 'turn/start') {
                push({
                  method: 'turn/started',
                  params: {
                    threadId: 'native-thread',
                    turn: { id: 'native-turn', status: 'inProgress' },
                  },
                });
              }

              if (frame.method === 'turn/interrupt') {
                finish('interrupted');
              }
            }

            return Promise.resolve();
          },
          async *lines() {
            while (!ended) {
              if (!incoming.length) {
                await new Promise<void>((resolve) => {
                  wake = resolve;
                });
              }

              wake = undefined;
              if (broken) {
                throw broken;
              }

              const line = incoming.shift();
              if (line !== undefined) {
                yield line;
              }
            }
          },
          endedMidLine: () => endedMidLine,
          dispose() {
            ended = true;
            wake?.();

            return Promise.resolve({
              process: options.unknown
                ? { state: 'unknown' as const, reason: 'unverified-tree' as const }
                : { state: 'stopped' as const, reason: 'tree-killed' as const },
              cleanup: [],
              exit: {
                code: options.exit ? options.exit.code : 1,
                signal: options.exit?.signal ?? null,
              },
              ...(options.exit?.itself ? { exitedItself: true as const } : {}),
            });
          },
        });
      },
    },
  );
  function finish(status = 'completed') {
    push({
      method: 'turn/completed',
      params: {
        threadId: 'native-thread',
        turnId: 'native-turn',
        turn: { id: 'native-turn', status },
      },
    });
  }

  const ready = () =>
    vi.waitFor(() => expect(sent.some((frame) => frame.method === 'turn/start')).toBe(true));

  /** Codex closes its output: its process ended. */
  const endOutput = (cut?: string) => {
    if (cut === undefined) {
      ended = true;
    } else {
      endedMidLine = true;
      incoming.push(cut);
    }

    wake?.();
  };

  /** Reading Codex's output fails. */
  const failOutput = (error: Error) => {
    broken = error;
    wake?.();
  };

  return {
    operation,
    facts,
    stopped,
    ignored,
    launched,
    sent,
    beforeDispatch,
    abort,
    ready,
    finish,
    push,
    pushLine,
    endOutput,
    failOutput,
  };
}

it('durably correlates the assigned context before dispatch and passes native writer mode', async () => {
  const f = fixture();
  await f.ready();
  f.finish();
  await f.operation.done;
  expect(f.beforeDispatch).toHaveBeenCalledOnce();
  expect(f.sent.find((frame) => frame.method === 'turn/start')?.params).toMatchObject({
    input: [{ text: 'Literal @file /command' }],
    approvalPolicy: 'on-request',
    collaborationMode: {
      mode: 'default',
      settings: { model: 'controlled-model', reasoning_effort: 'low' },
    },
    sandboxPolicy: { type: 'workspaceWrite', networkAccess: false },
  });
  expect(await f.operation.settlement).toMatchObject({
    process: 'stopped',
    source: 'native-result',
    result: { outcome: 'completed' },
  });
});

it.each([true, false])(
  'says that earlier command sessions are gone, beside the instructions of the mode, only on resume (%s)',
  async (resume) => {
    const f = fixture({ resume });
    await f.ready();
    const params = f.sent.find((frame) => frame.method === 'turn/start')?.params;
    // A text here would replace Codex's own instructions of the mode.
    expect(params).toMatchObject({
      collaborationMode: { settings: { developer_instructions: null } },
    });
    expect(params?.additionalContext).toEqual(
      resume
        ? {
            'nevo-specflow': {
              kind: 'application',
              value: expect.stringContaining('Commands that completed remain completed.') as string,
            },
          }
        : undefined,
    );
    f.finish();
    await f.operation.done;
  },
);

it('publishes native rolling rate-limit updates as window updates of the account limits', async () => {
  const f = fixture();
  await f.ready();
  // Fixture shaped as AccountRateLimitsUpdatedNotification (codex-cli 0.167 app-server schema).
  f.push({
    method: 'account/rateLimits/updated',
    params: {
      rateLimits: {
        limitId: 'codex',
        limitName: null,
        primary: { usedPercent: 94, windowDurationMins: 300, resetsAt: 1796474576 },
        secondary: null,
        credits: { hasCredits: false, unlimited: false, balance: '0' },
        planType: 'plus',
      },
    },
  });
  // Without a bucket identity the update cannot be attributed to a window.
  f.push({
    method: 'account/rateLimits/updated',
    params: { rateLimits: { limitId: null, primary: { usedPercent: 1 } } },
  });
  f.finish();
  await f.operation.done;
  const limits = f.facts.filter((fact) => fact.kind === 'measurement' && fact.metric === 'limits');
  expect(limits).toEqual([
    {
      kind: 'measurement',
      metric: 'limits',
      sampleId: 'codex-rate-limits:1',
      windowUpdate: true,
      value: {
        windows: [
          {
            windowId: expect.any(String) as string,
            scope: 'account',
            unit: 'percent',
            used: '94',
            windowSeconds: 18000,
            resetsAt: '2026-12-05T12:42:56.000Z',
          },
        ],
      },
    },
  ]);
});

// codexErrorInfo names no rate-limit bucket, so no window can be tied to the stop: no reset time.
it('reports a usage-limit stop without a reset, even after an exhausted window of the invocation', async () => {
  const f = fixture();
  await f.ready();
  const update = (usedPercent: number, resetsAt: number) =>
    f.push({
      method: 'account/rateLimits/updated',
      params: {
        rateLimits: {
          limitId: 'codex',
          primary: { usedPercent, windowDurationMins: 300, resetsAt },
        },
      },
    });
  update(100, 1796474576);
  f.push({
    method: 'turn/completed',
    params: {
      threadId: 'native-thread',
      turnId: 'native-turn',
      turn: {
        id: 'native-turn',
        status: 'failed',
        error: { message: 'private', codexErrorInfo: 'usageLimitExceeded' },
      },
    },
  });
  await f.operation.done;
  expect(f.facts.at(-1)).toMatchObject({
    outcome: 'failed',
    error: { reason: 'provider-limit', limit: { kind: 'usage' } },
  });
  // The conversation's notice keeps the error, so it can be told by it who may read the notice.
  expect(f.facts.at(-2)).toMatchObject({ notice: 'error', error: { reason: 'provider-limit' } });
  expect(f.facts.at(-1)).not.toHaveProperty('error.limit.resetsAt');
});

it('retains independent native result evidence if canonical persistence fails', async () => {
  const f = fixture({ persistFails: true });
  await f.ready();
  f.finish();
  await expect(f.operation.done).rejects.toThrow('store unavailable');
  expect(await f.operation.settlement).toMatchObject({
    source: 'native-result',
    result: { outcome: 'completed' },
  });
});
it('resumes the exact thread and excludes historical usage snapshots from the new Turn', async () => {
  const f = fixture({ resume: true });
  await f.ready();
  f.finish();
  await f.operation.done;
  expect(f.sent.find((frame) => frame.method === 'thread/resume')?.params).toMatchObject({
    threadId: 'native-thread',
    excludeTurns: true,
  });
  expect(f.sent.some((frame) => frame.method === 'thread/start')).toBe(false);
  expect(f.facts.filter((fact) => fact.kind === 'usage')).toEqual([]);
  expect(await f.operation.settlement).toMatchObject({
    source: 'native-result',
    result: { outcome: 'completed' },
  });
});

it('ends a thread/resume Codex answers with -32600 as a refused resume (recorded V1)', async () => {
  // Codex 0.167.0-alpha.3.2 (docs/reference/providers/codex-provider.md): the resume request itself
  // fails with JSON-RPC -32600; classified by that phase and code, never by the text.
  const f = fixture({
    resume: true,
    resumeError: { code: -32600, message: 'no rollout found for thread id native-thread' },
  });
  await f.operation.done;
  expect(f.sent.some((frame) => frame.method === 'thread/start')).toBe(false);
  expect(f.sent.some((frame) => frame.method === 'turn/start')).toBe(false);
  expect(f.facts.some((fact) => fact.kind === 'correlation')).toBe(false);
  expect(f.facts.at(-1)).toEqual({
    kind: 'outcome',
    outcome: 'failed',
    error: {
      code: 'PROVIDER_UNAVAILABLE',
      message: 'Codex did not resume the thread of this Session.',
      reason: 'native-resume-refused',
    },
  });
});

it('refuses a resume that answers with another thread, never binding it', async () => {
  const resumed = (id: string) => () => Promise.resolve({ thread: { id } });
  await expect(resumeCodexThread(resumed('other-thread'), 'native-thread')).rejects.toMatchObject({
    code: 'PROVIDER_UNAVAILABLE',
    details: { reason: 'native-resume-refused' },
  });
  await expect(resumeCodexThread(resumed('native-thread'), 'native-thread')).resolves.toEqual({
    thread: { id: 'native-thread' },
  });
  // A transport or protocol failure is not a refusal.
  const protocol = new CodexRpcError('protocol');
  await expect(resumeCodexThread(() => Promise.reject(protocol), 'native-thread')).rejects.toBe(
    protocol,
  );
});

it('keeps another failure of thread/resume an unclassified provider error', async () => {
  const f = fixture({
    resume: true,
    resumeError: { code: -32603, message: 'no rollout found for thread id native-thread' },
  });
  await f.operation.done;
  expect(f.facts.at(-1)).toEqual({
    kind: 'outcome',
    outcome: 'failed',
    error: {
      code: 'PROVIDER_UNAVAILABLE',
      message: 'Codex could not initialize the requested operation.',
    },
  });
});

it('never certifies a native result when tree settlement is unknown', async () => {
  const f = fixture({ unknown: true });
  await f.ready();
  f.finish();
  await f.operation.done;
  expect(await f.operation.settlement).toEqual({ process: 'unknown', source: 'unverified' });
  expect(f.facts.at(-1)).toMatchObject({ kind: 'lost' });
  expect(f.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
});

it('requests native interruption and preserves its authoritative result', async () => {
  const f = fixture();
  await f.ready();
  f.abort.abort();
  await f.operation.done;
  expect(f.sent.filter((frame) => frame.method === 'turn/interrupt')).toHaveLength(1);
  expect(await f.operation.settlement).toMatchObject({
    source: 'native-result',
    result: { outcome: 'interrupted' },
  });
});

it('expires the whole group after rejecting an incomplete answer when the request is withdrawn', async () => {
  const f = fixture();
  await f.ready();
  f.push({
    id: 'questions',
    method: 'item/tool/requestUserInput',
    params: {
      threadId: 'native-thread',
      turnId: 'native-turn',
      itemId: 'question-item',
      isBlocking: true,
      questions: [
        { id: 'one', header: 'One', question: 'First?' },
        { id: 'two', header: 'Two', question: 'Second?' },
      ],
    },
  });
  await vi.waitFor(() =>
    expect(f.facts.filter((fact) => fact.kind === 'interaction')).toHaveLength(1),
  );
  await expect(
    f.operation.respond('codex-question:1:0', {
      requestId: randomUUID(),
      kind: 'question',
      answer: { optionIds: [], text: 'First answer' },
    }),
  ).rejects.toMatchObject({ code: 'INTERACTION_RESPONSE_INVALID' });
  f.push({ method: 'serverRequest/resolved', params: { requestId: 'questions' } });
  await vi.waitFor(() =>
    expect(f.facts.filter((fact) => fact.kind === 'interaction-expired')).toHaveLength(1),
  );
  expect(f.sent.some((frame) => frame.id === 'questions')).toBe(false);
  f.finish();
  await f.operation.done;
});

it('never acknowledges native delivery after a failed stdin write', async () => {
  const f = fixture({ replyFails: true });
  await f.ready();
  f.push({
    id: 'question',
    method: 'item/tool/requestUserInput',
    params: {
      threadId: 'native-thread',
      turnId: 'native-turn',
      itemId: 'question-item',
      isBlocking: true,
      questions: [{ id: 'one', header: 'One', question: 'First?' }],
    },
  });
  await vi.waitFor(() => expect(f.facts.some((fact) => fact.kind === 'interaction')).toBe(true));
  await expect(
    f.operation.respond('codex-question:1:0', {
      requestId: randomUUID(),
      kind: 'question',
      answer: { optionIds: [], text: 'Answer' },
    }),
  ).rejects.toThrow();
  f.push({ method: 'serverRequest/resolved', params: { requestId: 'question' } });
  f.finish();
  await f.operation.done;
  expect(f.facts).toContainEqual({ kind: 'interaction-expired', key: 'codex-question:1:0' });
});

it('never dispatches user input after installation revalidation fails', async () => {
  const f = fixture({ beforeInputFails: true });
  await f.operation.done;
  expect(f.beforeDispatch).not.toHaveBeenCalled();
  expect(f.sent.some((frame) => frame.method === 'turn/start')).toBe(false);
  expect(await f.operation.settlement).toMatchObject({
    process: 'stopped',
    source: 'not-started',
    result: { outcome: 'failed' },
  });
});
it('rejects a native process using a different credential home before account or thread requests', async () => {
  const f = fixture({ homeMismatch: true });
  await f.operation.done;
  expect(f.sent.map((frame) => frame.method)).toEqual(['initialize']);
  expect(f.beforeDispatch).not.toHaveBeenCalled();
  expect(await f.operation.settlement).toMatchObject({
    source: 'not-started',
    result: { outcome: 'failed' },
  });
});
it('stops an effective native policy escalation instead of completing it', async () => {
  const f = fixture();
  await f.ready();
  f.push({
    method: 'thread/settings/updated',
    params: {
      threadId: 'native-thread',
      threadSettings: {
        cwd: resolve('codex-owned-workspace'),
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
        sandboxPolicy: { type: 'dangerFullAccess' },
      },
    },
  });
  await f.operation.done;
  expect(await f.operation.settlement).toMatchObject({
    source: 'host-stopped',
    process: 'stopped',
    result: { outcome: 'interrupted' },
  });
  expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'interrupted' });
});

it('settles as interrupted with its cause when SpecFlow stops Codex for output it refuses', async () => {
  const f = fixture();
  await f.ready();
  f.push({
    method: 'item/completed',
    params: {
      threadId: 'native-thread',
      turnId: 'native-turn',
      item: { id: 'x', type: 'commandExecution', status: 'private status' },
    },
  });
  await f.operation.done;
  const detail =
    'SpecFlow stopped the Codex process because it sent output that SpecFlow does not support. SpecFlow could not accept its item/completed (commandExecution) message.';
  const stop = {
    by: 'specflow',
    detail,
    lastMethod: 'item/completed',
    cliVersion: '0.167.0',
    exit: { code: 1, signal: null },
  };
  const interrupted = {
    kind: 'outcome',
    outcome: 'interrupted',
    error: { code: 'INTERRUPTED', message: detail, stop },
  };
  await expect(f.operation.settlement).resolves.toEqual({
    process: 'stopped',
    source: 'host-stopped',
    result: interrupted,
    stop,
  });
  expect(f.facts.at(-1)).toEqual(interrupted);
  expect(f.stopped).toEqual([detail]);
  expect(JSON.stringify(f.facts)).not.toContain('private status');
});

it('records that Codex ended by itself, without an outcome, when it exited normally first', async () => {
  const f = fixture({ exit: { code: 0, signal: null, itself: true } });
  await f.ready();
  f.endOutput();
  await f.operation.done;
  const stop = {
    by: 'provider',
    detail: 'The Codex process ended before it reported a result.',
    exit: { code: 0, signal: null },
  };
  const settled = (await f.operation.settlement)!;
  expect(settled).toMatchObject({ process: 'stopped', source: 'unverified', stop });
  expect(settled.result).toBeUndefined();
  expect(f.facts.at(-1)).toMatchObject({ kind: 'lost', stop });
});

const outputEnded = 'The output of the Codex process ended before it reported a result.';
it.each([
  ['SpecFlow stopped the process after it', { code: 0, signal: null }, outputEnded],
  [
    'the process exited with an error',
    { code: 101, signal: null, itself: true as const },
    outputEnded + ' The process exited with code 101.',
  ],
  [
    'a signal ended the process',
    { code: null, signal: 'SIGKILL' as const, itself: true as const },
    outputEnded + ' The process was ended by the signal SIGKILL.',
  ],
])('does not say who ended Codex when its output closes and %s', async (_, exit, detail) => {
  const f = fixture({ exit });
  await f.ready();
  f.endOutput();
  await f.operation.done;
  const settled = (await f.operation.settlement)!;
  expect(settled).toMatchObject({ source: 'unverified', stop: { by: 'unknown', detail } });
  expect(settled.result).toBeUndefined();
  expect(f.facts.at(-1)).toMatchObject({ kind: 'lost', stop: { by: 'unknown', detail } });
});

it('keeps the reason of a stop when the texts before it cannot be stored', async () => {
  const f = fixture({ textFails: true });
  await f.ready();
  f.pushLine('not json');
  await expect(f.operation.done).rejects.toThrow('text refused');
  expect(f.facts.at(-1)).toMatchObject({
    kind: 'outcome',
    outcome: 'interrupted',
    error: { code: 'INTERRUPTED', stop: { by: 'specflow' } },
  });
});

it('keeps the native result when a command Codex left running is killed with its process', async () => {
  // The agent proposed its result with `workflow finish` before Codex completed the Turn: the
  // proposal is applied on exactly this settlement (`finalizeAgentAttempt`).
  const f = fixture();
  await f.ready();
  f.push({
    method: 'item/started',
    params: {
      threadId: 'native-thread',
      turnId: 'native-turn',
      item: { id: 'run', type: 'commandExecution', command: 'pnpm dev', status: 'inProgress' },
    },
  });
  f.finish();
  await f.operation.done;
  await expect(f.operation.settlement).resolves.toEqual({
    process: 'stopped',
    source: 'native-result',
    result: { kind: 'outcome', outcome: 'completed' },
  });
  expect(f.facts).toContainEqual({ kind: 'work-update', key: 'item:run', state: 'interrupted' });
  expect(f.facts.some((fact) => fact.kind === 'text' && fact.notice)).toBe(false);
  expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
});

it('records that Codex ended by itself when its output stops inside a message', async () => {
  const f = fixture({ exit: { code: 0, signal: null, itself: true } });
  await f.ready();
  f.endOutput('{"method":"item/comp');
  await f.operation.done;
  const settled = (await f.operation.settlement)!;
  expect(settled).toMatchObject({
    process: 'stopped',
    source: 'unverified',
    stop: { by: 'provider', detail: 'The Codex process ended before it reported a result.' },
  });
  expect(settled.result).toBeUndefined();
});

it('names a complete line that is not JSON and a message over the limit as refused output', async () => {
  const text =
    'SpecFlow stopped the Codex process because it sent output that SpecFlow does not support.';
  const garbled = fixture();
  await garbled.ready();
  garbled.pushLine('not json');
  await garbled.operation.done;
  expect((await garbled.operation.settlement)?.stop).toMatchObject({
    by: 'specflow',
    detail: text + ' It sent a line that is not JSON.',
  });
  const large = fixture();
  await large.ready();
  large.failOutput(new ProviderProcessError('FRAME_TOO_LARGE', 'Too large.'));
  await large.operation.done;
  expect(await large.operation.settlement).toMatchObject({
    source: 'host-stopped',
    stop: { by: 'specflow', detail: text + ' It sent a message over 1 MiB.' },
  });
});

it('claims no cause while the process tree is not proven ended', async () => {
  const f = fixture({ unknown: true });
  await f.ready();
  f.push({ method: 'turn/completed', params: { threadId: 'native-thread', turn: {} } });
  await f.operation.done;
  const settled = (await f.operation.settlement)!;
  expect(settled).toMatchObject({ source: 'unverified', stop: { by: 'unknown' } });
  expect(settled.stop?.detail).toBeUndefined();
  expect(f.facts.at(-1)).toMatchObject({ kind: 'lost', stop: { by: 'unknown' } });
});

it('runs a Turn in a project with its own .codex folder', async () => {
  const f = fixture({ projectFolder: true });
  await f.ready();
  f.finish();
  await f.operation.done;
  expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  expect(f.ignored).toEqual([]);
});

it('ignores unknown notifications and reports each name once per Turn, also before the thread', async () => {
  const f = fixture({ earlyNotice: true });
  await f.ready();
  for (let at = 0; at < 3; at++) {
    f.push({
      method: 'item/custom/progress',
      params: { threadId: 'native-thread', turnId: 'native-turn', text: 'private ' + String(at) },
    });
  }

  f.finish();
  await f.operation.done;
  expect(f.ignored).toEqual(['custom/early', 'item/custom/progress']);
  expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  expect(f.stopped).toEqual([]);
});

it('still refuses an unknown server request', async () => {
  const f = fixture();
  await f.ready();
  f.push({
    id: 7,
    method: 'item/custom/requestApproval',
    params: { threadId: 'native-thread', turnId: 'native-turn' },
  });
  await f.operation.done;
  expect(f.facts.at(-1)).toMatchObject({ outcome: 'interrupted', error: { code: 'INTERRUPTED' } });
});

const powershellDirectory = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0';
/** `script` as Codex 0.167 asks to run it on Windows: the argument vector, quoted for a POSIX shell. */
const inPowershell = (script: string) =>
  `"C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -NoProfile -Command '${script}'`;
const trustedCli = {
  trusted: true as const,
  identity: { real: 'C:\\tools\\nevo-specflow.ps1', size: 1, mtimeMs: 1, sha256: 'abc' },
};
const checkout = resolve('..', '..');
const productCommands: NonNullable<Parameters<typeof fixture>[0]> = {
  permissions: {
    allow: ['Bash(nevo-specflow docs find *)', 'Bash(nevo-specflow specs documents save *)'],
  },
  commandPath: `C:\\tools;${powershellDirectory}\\`,
  // A real checkout: the approval compares real paths and its `.git`.
  workspace: checkout,
  productCli: () => Promise.resolve(trustedCli),
};

async function decide(
  f: ReturnType<typeof fixture>,
  id: number,
  params: Record<string, unknown>,
): Promise<unknown> {
  f.push({
    id,
    method: 'item/commandExecution/requestApproval',
    params: { threadId: 'native-thread', turnId: 'native-turn', itemId: `cmd-${id}`, ...params },
  });
  await vi.waitFor(() => expect(f.sent.some((frame) => frame.id === id)).toBe(true));

  return (f.sent.find((frame) => frame.id === id) as { result?: { decision?: unknown } }).result
    ?.decision;
}

it('approves only product CLI calls that PowerShell runs outside the sandbox', async () => {
  let trusted = true;
  const f = fixture({
    ...productCommands,
    productCli: () =>
      Promise.resolve(
        trusted ? trustedCli : { trusted: false as const, reason: 'CLI binary changed mid-Turn.' },
      ),
  });
  await f.ready();
  const find = inPowershell('nevo-specflow docs find persistence');
  // The fields of a request recorded with Codex 0.167.0-alpha.3.2.
  const recorded = {
    kind: 'command',
    environmentId: 'local',
    cwd: checkout,
    command: find,
    availableDecisions: [
      'accept',
      { acceptWithExecpolicyAmendment: { execpolicy_amendment: ['nevo-specflow', 'docs'] } },
      'cancel',
    ],
  };
  expect(await decide(f, 91, recorded)).toBe('accept');
  expect(f.facts.some((entry) => entry.kind === 'text' && entry.channel === 'commentary')).toBe(
    false,
  );

  const declined: Record<string, unknown>[] = [
    { command: inPowershell('rm -rf /') },
    { command: inPowershell('nevo-specflow docs find x; calc') },
    { command: inPowershell('nevo-specflow docs find $(calc)') },
    { command: inPowershell('nevo-specflow docs find x > out.txt') },
    { command: inPowershell('powershell -Command "nevo-specflow docs find x"') },
    {
      command: inPowershell(
        'nevo-specflow specs documents save S doc --expected-revision r --content-file ../outside.md',
      ),
    },
    // Another shell, one that is not on PATH, and a command without a shell.
    { command: `"C:\\\\Windows\\\\system32\\\\cmd.exe" /c 'nevo-specflow docs find x'` },
    { command: find.replace('System32', 'Planted') },
    { command: 'nevo-specflow docs find persistence' },
    // Another folder than the root of the worktree, one inside it included, and an unnamed one.
    { command: find, cwd: dirname(checkout) },
    { command: find, cwd: join(checkout, 'docs') },
    { command: find, cwd: 'docs' },
    { command: find, cwd: undefined },
    { command: inPowershell(`cd "${join(checkout, 'docs')}"; nevo-specflow docs find x`) },
    { command: find, additionalPermissions: { network: { enabled: true } } },
    { command: find, networkApprovalContext: { host: 'example.com' } },
    { command: find, availableDecisions: ['decline'] },
    { command: find, kind: 'writeStdin' },
    { command: find, environmentId: 'remote' },
  ];
  for (const [index, params] of declined.entries()) {
    expect(await decide(f, 100 + index, { cwd: checkout, ...params }), JSON.stringify(params)).toBe(
      'decline',
    );
  }

  // Once productCli trust fails mid-Turn, even allowlisted commands are declined with a one-time notice.
  trusted = false;
  expect(await decide(f, 98, recorded)).toBe('decline');
  expect(
    f.facts.some(
      (entry) => entry.kind === 'work-open' && entry.title === 'Product CLI approval off',
    ),
  ).toBe(true);
  f.finish();
  await f.operation.done;
});

it('judges a relative file from the root of the worktree', async () => {
  const workspace = checkout;
  const f = fixture(productCommands);
  await f.ready();
  const save = (file: string) => ({
    command: inPowershell(
      `nevo-specflow specs documents save S doc --expected-revision r --content-file ${file}`,
    ),
  });
  const cases: [Record<string, unknown>, string][] = [
    [{ ...save('src/text.md'), cwd: workspace }, 'accept'],
    [{ ...save(resolve(workspace, 'src', 'text.md')), cwd: workspace }, 'accept'],
    [{ ...save('../text.md'), cwd: workspace }, 'decline'],
    [{ ...save(resolve(workspace, '..', 'text.md')), cwd: workspace }, 'decline'],
  ];
  for (const [index, [params, decision]] of cases.entries()) {
    expect(await decide(f, 200 + index, params), JSON.stringify(params)).toBe(decision);
  }

  f.finish();
  await f.operation.done;
});

it("approves nothing once the agent replaced the worktree's repository", async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'codex-repository-'));
  try {
    const git = join(workspace, '.git');
    await writeFile(git, 'gitdir: /repository/.git/worktrees/one\n');
    const f = fixture({ ...productCommands, workspace });
    await f.ready();
    const request = { command: inPowershell('nevo-specflow docs find x'), cwd: workspace };
    expect(await decide(f, 300, request)).toBe('accept');

    // The sandbox of Codex 0.167 on Windows refuses to write `.git` but lets a command rename it.
    await rename(git, join(workspace, 'moved'));
    expect(await decide(f, 301, request)).toBe('decline');
    await mkdir(git);
    expect(await decide(f, 302, request)).toBe('decline');
    f.finish();
    await f.operation.done;
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

it('tells the agent of an allowlisted Turn how its product commands leave the sandbox', async () => {
  const contextOf = async (options: Parameters<typeof fixture>[0]) => {
    const f = fixture(options);
    await f.ready();
    f.finish();
    await f.operation.done;

    return f.sent.find((frame) => frame.method === 'turn/start')?.params?.additionalContext;
  };

  expect(await contextOf(productCommands)).toEqual({
    'nevo-specflow': { kind: 'application', value: productCommandNote },
  });
  const resumed = await contextOf({ ...productCommands, resume: true });
  expect(JSON.stringify(resumed)).toContain('newly started Codex process');
  expect(JSON.stringify(resumed)).toContain('require_escalated');
  expect(await contextOf({})).toBeUndefined();
});

const artifactPort = () => ({
  publish: vi.fn(),
  list: vi.fn(() => Promise.resolve([])),
  read: vi.fn(),
  view: vi.fn(),
});
const artifactServer = { name: 'specflow-artifacts', tools: { publish_artifact: {} } };

it('offers photographs only to a Turn that may use the web', async () => {
  for (const port of [artifactPort(), { ...artifactPort(), fetchImage: vi.fn() }]) {
    const f = fixture({ artifacts: port, servers: [artifactServer] });
    await f.ready();
    expect(f.launched[0]!.settings[0]!.includes('"fetch_image"')).toBe('fetchImage' in port);
    f.push({
      method: 'turn/completed',
      params: { threadId: 'native-thread', turn: { id: 'native-turn', status: 'completed' } },
    });
    await f.operation.done;
  }
});

it('serves the artifact tools to its own process while the Turn runs, also when Codex asks', async () => {
  const port = artifactPort();
  const f = fixture({ artifacts: port, servers: [artifactServer] });
  const call = () => {
    const { settings, environment } = f.launched[0]!;

    return fetch(/http:[^"]+/.exec(settings[0]!)![0], {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + Object.values(environment)[0]!,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_artifacts', arguments: {} },
      }),
    });
  };

  let early: Response | undefined;
  f.beforeDispatch.mockImplementationOnce(async () => {
    early = await call();
  });
  await f.ready();
  expect(f.launched[0]!.settings[0]).toContain(
    'enabled_tools=["publish_artifact","list_artifacts","read_artifact","view_artifact"],default_tools_approval_mode="approve"',
  );
  expect(early?.status).toBe(403);
  expect((await call()).status).toBe(200);
  expect(port.list).toHaveBeenCalledOnce();

  f.push({
    method: 'mcpServer/startupStatus/updated',
    params: { threadId: 'native-thread', name: 'specflow-artifacts', status: 'ready' },
  });
  f.push({
    id: 'approval',
    method: 'mcpServer/elicitation/request',
    params: {
      threadId: 'native-thread',
      turnId: null,
      serverName: 'specflow-artifacts',
      mode: 'form',
      _meta: { codex_approval_kind: 'mcp_tool_call' },
      message: 'Allow it?',
      requestedSchema: { type: 'object', properties: {} },
    },
  });
  await vi.waitFor(() =>
    expect(f.sent).toContainEqual({
      id: 'approval',
      result: { action: 'accept', content: null, _meta: null },
    }),
  );
  f.finish();
  await f.operation.done;
  expect(f.facts.at(-1)).toEqual({ kind: 'outcome', outcome: 'completed' });
  expect(f.ignored).toEqual([]);
  await expect(call()).rejects.toThrow();
});

it('refuses the same question about any other MCP server', async () => {
  const f = fixture({ artifacts: artifactPort(), servers: [artifactServer] });
  await f.ready();
  f.push({
    id: 'approval',
    method: 'mcpServer/elicitation/request',
    params: {
      threadId: 'native-thread',
      turnId: 'native-turn',
      serverName: 'other',
      mode: 'form',
      _meta: { codex_approval_kind: 'mcp_tool_call' },
    },
  });
  await f.operation.done;
  expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'interrupted' });
});

it.each([
  ['any server without artifacts', undefined, [artifactServer]],
  ['another server', artifactPort(), [artifactServer, { name: 'other', tools: {} }]],
  ['another tool', artifactPort(), [{ ...artifactServer, tools: { delete_artifact: {} } }]],
])('does not start a Turn with %s', async (_name, artifacts, servers) => {
  const f = fixture({ servers, ...(artifacts ? { artifacts } : {}) });
  await f.operation.done;
  expect(f.beforeDispatch).not.toHaveBeenCalled();
  expect(f.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'failed' });
});
