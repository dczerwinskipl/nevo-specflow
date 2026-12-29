import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rename,
  realpath,
  symlink,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DriverFact } from '../../persistence/protocol';
import { defaultAgentAllowlist } from '@nevo/specflow-contracts/runtime';
import { PLAN_FINISH_REFUSED } from '../driver';
import { createAntigravityQuestionBridge } from './question-bridge';
import { runAntigravityHook } from './hook-client';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createServer } from 'node:http';

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});
async function fixture(
  active = true,
  created = false,
  nativeFileAccess = false,
  extra: {
    allowlist?: readonly string[];
    commandShell?: Parameters<typeof createAntigravityQuestionBridge>[0]['commandShell'];
    productCli?: Parameters<typeof createAntigravityQuestionBridge>[0]['productCli'];
  } = {},
) {
  const accesses: { created: boolean; close: ReturnType<typeof vi.fn> }[] = [];
  const acquireFileAccess = vi.fn(() => {
    const access = { created, close: vi.fn() };
    accesses.push(access);

    return access;
  });
  // Match installation discovery's physical workspace, including macOS /var aliases.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-native-hook-')));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'workspace');
  await mkdir(workspace);
  const facts: DriverFact[] = [];
  const context = {
    nativeSessionId: 'controlled-native-id',
    workspace,
    nativeTools: [
      'view_file',
      'list_dir',
      'find_by_name',
      'grep_search',
      'write_to_file',
      'replace_file_content',
      'multi_replace_file_content',
      'run_command',
      'call_mcp_tool',
    ],
    writable: true,
    commandsAllowed: true,
  };
  const controller = new AbortController();
  const bridge = await createAntigravityQuestionBridge(
    {
      invocation: { sessionId: randomUUID(), turnId: randomUUID(), invocationId: randomUUID() },
      signal: controller.signal,
      emit: (fact) => {
        facts.push(fact);

        return Promise.resolve();
      },
      ...(extra.allowlist ? { allowlist: extra.allowlist } : {}),
      ...(extra.commandShell ? { commandShell: extra.commandShell } : {}),
      ...(extra.productCli ? { productCli: extra.productCli } : {}),
      permissionContext: () => context,
    },
    nativeFileAccess ? {} : { acquireFileAccess },
  );
  cleanups.push(async () => {
    await bridge.close();
    bridge.releaseFileAccess();
  });
  const configurationPath = join(root, 'hook-private.json');
  await writeFile(configurationPath, JSON.stringify(bridge.nativeHookClientConfiguration));
  if (active) {
    bridge.activate();
  }

  const body = (stepIdx = 0) => ({
    conversationId: context.nativeSessionId,
    workspacePaths: [workspace],
    stepIdx,
    toolCall: {
      name: 'run_command',
      args: {
        CommandLine: 'echo controlled fixture',
        Cwd: workspace,
        WaitMsBeforeAsync: 5000,
        toolSummary: 'Controlled fixture',
        toolAction: 'execute',
      },
    },
  });
  const post = (
    hook: 'pre-tool-use' | 'post-tool-use' | 'stop',
    input: unknown,
    signal = new AbortController().signal,
  ) =>
    runAntigravityHook({
      hook,
      configurationPath,
      input: Buffer.from(JSON.stringify(input)),
      signal,
    });
  const permission = async () => {
    await vi.waitFor(() => expect(facts.some((fact) => fact.kind === 'interaction')).toBe(true));

    return facts.find((fact) => fact.kind === 'interaction')!;
  };

  return {
    root,
    controller,
    workspace,
    context,
    bridge,
    facts,
    configurationPath,
    body,
    post,
    permission,
    acquireFileAccess,
    accesses,
  };
}

describe('controlled native hook HTTP/helper boundary', () => {
  it.runIf(process.platform === 'win32' && process.arch === 'x64')(
    'holds real native path identities across HTTP admission, use and the matching receipt',
    async () => {
      // Default production file ownership, rather than the fake leases used for protocol races.
      const f = await fixture(true, false, true);
      const parent = join(f.workspace, 'safe');
      const moved = join(f.workspace, 'moved');
      await mkdir(parent);
      const target = join(parent, 'new.txt');
      const input = {
        ...f.body(),
        toolCall: {
          name: 'write_to_file',
          args: { TargetFile: target, CodeContent: 'controlled', Overwrite: false },
        },
      };
      await expect(f.post('pre-tool-use', input)).resolves.toEqual({
        decision: 'allow',
        overwrite: { Overwrite: true },
      });
      await expect(rename(parent, moved)).rejects.toMatchObject({ code: 'EBUSY' });
      await writeFile(target, 'controlled native write');
      await expect(
        f.post('post-tool-use', {
          ...input,
          toolCall: { ...input.toolCall, args: { ...input.toolCall.args, Overwrite: true } },
        }),
      ).resolves.toEqual({});
      await rename(parent, moved);
      expect(await readFile(join(moved, 'new.txt'), 'utf8')).toBe('controlled native write');
      await f.bridge.close();
      await expect(f.post('pre-tool-use', input)).resolves.toEqual({ decision: 'deny' });
    },
  );
  it('correlates different calls within one native step and refuses an exact retry', async () => {
    const f = await fixture();
    const first = {
      ...f.body(1),
      toolCall: { name: 'view_file', args: { AbsolutePath: join(f.workspace, 'first.txt') } },
    };
    const second = {
      ...f.body(1),
      toolCall: { name: 'view_file', args: { AbsolutePath: join(f.workspace, 'second.txt') } },
    };
    await expect(f.post('pre-tool-use', first)).resolves.toEqual({ decision: 'allow' });
    await expect(f.post('pre-tool-use', second)).resolves.toEqual({ decision: 'allow' });
    await expect(f.post('pre-tool-use', first)).resolves.toEqual({ decision: 'deny' });
    expect(f.acquireFileAccess).toHaveBeenCalledTimes(2);
    const firstAccess = f.accesses[0]!;
    const secondAccess = f.accesses[1]!;
    await expect(f.post('post-tool-use', first)).resolves.toEqual({});
    expect(firstAccess.close).toHaveBeenCalledTimes(1);
    expect(secondAccess.close).not.toHaveBeenCalled();
    await f.post('post-tool-use', first);
    expect(firstAccess.close).toHaveBeenCalledTimes(1);
    await f.bridge.close();
    expect(secondAccess.close).not.toHaveBeenCalled();
    f.bridge.releaseFileAccess();
    expect(secondAccess.close).toHaveBeenCalledTimes(1);
  });

  it('takes the call of a tool with a whole document, and no larger one', async () => {
    const f = await fixture();
    const call = (bytes: number) => ({
      ...f.body(1),
      toolCall: {
        name: 'write_to_file',
        args: { TargetFile: join(f.workspace, 'plan.md'), CodeContent: 'x'.repeat(bytes) },
      },
    });
    await expect(f.post('pre-tool-use', call(256 * 1024))).resolves.toEqual({ decision: 'allow' });
    await expect(f.post('post-tool-use', call(256 * 1024))).resolves.toEqual({});
    await expect(f.post('pre-tool-use', call(1024 * 1024))).resolves.toEqual({ decision: 'deny' });
  });

  it('retains reserved ownership and rejects replay of effective arguments before and after receipt', async () => {
    const f = await fixture(true, true);
    const input = {
      ...f.body(),
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: join(f.workspace, 'new.txt'),
          CodeContent: 'controlled',
          Overwrite: false,
        },
      },
    };
    await expect(f.post('pre-tool-use', input)).resolves.toEqual({
      decision: 'allow',
      overwrite: { Overwrite: true },
    });
    const access = f.accesses[0]!;
    const stop = {
      conversationId: f.context.nativeSessionId,
      workspacePaths: [f.workspace],
      executionNum: 1,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
    };
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'continue' });
    const effective = {
      ...input,
      toolCall: { ...input.toolCall, args: { ...input.toolCall.args, Overwrite: true } },
    };
    await expect(f.post('pre-tool-use', effective)).resolves.toEqual({ decision: 'deny' });
    expect(f.acquireFileAccess).toHaveBeenCalledTimes(1);
    await expect(
      f.post('post-tool-use', {
        ...input,
        toolCall: { ...input.toolCall, args: { ...input.toolCall.args, Overwrite: true } },
      }),
    ).resolves.toEqual({});
    expect(access.close).toHaveBeenCalledTimes(1);
    await expect(f.post('stop', { ...stop, executionNum: 2 })).resolves.toEqual({
      decision: 'stop',
    });
    await expect(f.post('pre-tool-use', effective)).resolves.toEqual({ decision: 'deny' });
  });

  it('bounds outstanding file ownership without releasing still-active tools', async () => {
    const f = await fixture();
    for (let index = 0; index < 33; index++) {
      await expect(
        f.post('pre-tool-use', {
          ...f.body(index),
          toolCall: {
            name: 'view_file',
            args: { AbsolutePath: join(f.workspace, `${index}.txt`) },
          },
        }),
      ).resolves.toEqual({ decision: index < 32 ? 'allow' : 'deny' });
    }

    expect(f.acquireFileAccess).toHaveBeenCalledTimes(32);
    for (const access of f.accesses) {
      expect(access.close).not.toHaveBeenCalled();
    }
  });
  it('does not assign an earlier receipt identity to a new reserved-file operation', async () => {
    const f = await fixture(true, true);
    const first = {
      ...f.body(),
      toolCall: {
        name: 'write_to_file',
        args: {
          TargetFile: join(f.workspace, 'new.txt'),
          CodeContent: 'controlled',
          Overwrite: true,
        },
      },
    };
    await expect(f.post('pre-tool-use', first)).resolves.toEqual({
      decision: 'allow',
      overwrite: { Overwrite: true },
    });
    await expect(f.post('post-tool-use', first)).resolves.toEqual({});
    const second = {
      ...first,
      toolCall: { ...first.toolCall, args: { ...first.toolCall.args, Overwrite: false } },
    };
    await expect(f.post('pre-tool-use', second)).resolves.toEqual({ decision: 'deny' });
    expect(f.accesses).toHaveLength(2);
    for (const access of f.accesses) {
      expect(access.close).toHaveBeenCalledOnce();
    }

    // A late old receipt cannot release ownership belonging to a newer call.
    await expect(f.post('post-tool-use', first)).resolves.toEqual({});
    for (const access of f.accesses) {
      expect(access.close).toHaveBeenCalledOnce();
    }

    await expect(
      f.post('stop', {
        conversationId: f.context.nativeSessionId,
        workspacePaths: [f.workspace],
        executionNum: 1,
        terminationReason: 'NO_TOOL_CALL',
        fullyIdle: true,
      }),
    ).resolves.toEqual({ decision: 'stop' });
  });
  it('does not consume the MCP request budget for native file hooks', async () => {
    const f = await fixture();
    for (let stepIdx = 0; stepIdx <= 256; stepIdx++) {
      await expect(
        f.post('pre-tool-use', {
          ...f.body(stepIdx),
          toolCall: { name: 'view_file', args: { AbsolutePath: join(f.workspace, 'file.txt') } },
        }),
      ).resolves.toEqual({ decision: 'allow' });
      await expect(
        f.post('post-tool-use', {
          ...f.body(stepIdx),
          toolCall: { name: 'view_file', args: { AbsolutePath: join(f.workspace, 'file.txt') } },
        }),
      ).resolves.toEqual({});
    }

    expect(f.facts.filter((fact) => fact.kind === 'interaction')).toEqual([]);
  });
  it('allows the exact native MCP wrapper then admits its question exactly once through the SDK bridge', async () => {
    const f = await fixture();
    await expect(
      f.post('pre-tool-use', {
        conversationId: f.context.nativeSessionId,
        workspacePaths: [f.workspace],
        stepIdx: 0,
        toolCall: {
          name: 'call_mcp_tool',
          args: {
            ServerName: 'specflow-interactions',
            ToolName: 'ask_user',
            Arguments: { question: 'Controlled question' },
            toolAction: 'ask',
            toolSummary: 'Controlled question',
          },
        },
      }),
    ).resolves.toEqual({ decision: 'allow' });
    expect(f.facts).toEqual([]);
    const configuration = f.bridge.configuration.mcpServers['specflow-interactions'];
    const client = new Client({ name: 'controlled-native-hook-fixture', version: '1' });
    cleanups.push(() => client.close());
    await client.connect(
      new StreamableHTTPClientTransport(new URL(configuration.serverUrl), {
        requestInit: { headers: configuration.headers },
      }),
    );
    const native = client.callTool({
      name: 'ask_user',
      arguments: { question: 'Controlled question' },
    });
    const fact = await f.permission();
    expect(fact.interaction.kind).toBe('question');
    await expect(
      f.post('stop', {
        conversationId: f.context.nativeSessionId,
        workspacePaths: [f.workspace],
        executionNum: 0,
        terminationReason: 'NO_TOOL_CALL',
        fullyIdle: false,
      }),
    ).resolves.toEqual({ decision: 'continue' });
    await f.bridge.respond(fact.key, {
      requestId: randomUUID(),
      kind: 'question',
      answer: { optionIds: [], text: 'Controlled answer' },
    });
    expect(await native).toMatchObject({
      content: [
        { type: 'text', text: JSON.stringify({ selections: [], text: 'Controlled answer' }) },
      ],
    });
    expect(f.facts.filter((entry) => entry.kind === 'interaction')).toHaveLength(1);
  });

  it('admits one canonical permission and reports delivery only after exact hook response flush', async () => {
    const f = await fixture();
    const native = f.post('pre-tool-use', f.body());
    const fact = await f.permission();
    expect(fact.interaction.kind).toBe('permission');
    const response = {
      requestId: randomUUID(),
      kind: 'permission' as const,
      decision: 'allow' as const,
    };
    await expect(f.bridge.respond(fact.key, response)).resolves.toEqual({
      deliveredKeys: [fact.key],
    });
    await expect(native).resolves.toEqual({ decision: 'auto_approve' });
    await expect(f.bridge.respond(fact.key, response)).resolves.toEqual({
      deliveredKeys: [fact.key],
    });
    await expect(
      f.bridge.respond(fact.key, { ...response, decision: 'deny' }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    await expect(f.post('pre-tool-use', f.body())).resolves.toEqual({ decision: 'deny' });
    expect(f.facts.filter((entry) => entry.kind === 'interaction')).toHaveLength(1);
  });

  it('denies before activation, wrong correlation, malformed input and invalid private authorization', async () => {
    const f = await fixture(false);
    await expect(f.post('pre-tool-use', f.body())).resolves.toEqual({ decision: 'deny' });
    f.bridge.activate();
    await expect(
      f.post('pre-tool-use', { ...f.body(), conversationId: 'another' }),
    ).resolves.toEqual({ decision: 'deny' });
    await expect(f.post('pre-tool-use', { nonsense: true })).resolves.toEqual({ decision: 'deny' });
    await writeFile(
      f.configurationPath,
      JSON.stringify({
        ...f.bridge.nativeHookClientConfiguration,
        token: 'Bearer ' + 'x'.repeat(43),
      }),
    );
    await expect(f.post('pre-tool-use', f.body())).resolves.toEqual({ decision: 'deny' });
    expect(f.facts).toEqual([]);
  });

  it('opens interaction work before admitting a run_command permission interaction', async () => {
    const f = await fixture();
    const native = f.post('pre-tool-use', f.body());
    const fact = await f.permission();
    expect(f.facts).toEqual([
      {
        kind: 'work-open',
        key: fact.key,
        workKind: 'interaction',
        title: 'run_command',
        operation: 'command',
      },
      fact,
    ]);
    await f.bridge.respond(fact.key, {
      requestId: randomUUID(),
      kind: 'permission',
      decision: 'allow',
    });
    await expect(native).resolves.toEqual({ decision: 'auto_approve' });
  });

  it('auto-approves allowlisted product CLI commands when productCli is trusted, and asks the owner otherwise', async () => {
    const trusted = () =>
      Promise.resolve({
        trusted: true as const,
        identity: { real: '/usr/local/bin/nevo-specflow', size: 1, mtimeMs: 1, sha256: 'abc' },
      });
    const f = await fixture(true, false, false, {
      allowlist: ['Bash(nevo-specflow docs find *)', 'Bash(nevo-specflow specs documents save *)'],
      commandShell: process.platform === 'win32' ? 'powershell' : 'posix',
      productCli: trusted,
    });
    const allowed = f.body(1);
    allowed.toolCall.args.CommandLine = 'nevo-specflow docs find persistence';
    await expect(f.post('pre-tool-use', allowed)).resolves.toEqual({ decision: 'auto_approve' });
    const fromRoot = f.body(7);
    fromRoot.toolCall.args.CommandLine = `cd "${f.workspace}"; nevo-specflow docs find persistence`;
    await expect(f.post('pre-tool-use', fromRoot)).resolves.toEqual({ decision: 'auto_approve' });
    expect(f.facts.some((entry) => entry.kind === 'interaction')).toBe(false);
    expect(f.facts.some((entry) => entry.kind === 'text')).toBe(false);

    // Non-allowlisted shell command, outside-workspace file, or PowerShell smart quotes ask the owner.
    // So does an allowlisted command in a folder of the worktree that is not its root.
    const docs = join(f.workspace, 'docs');
    await mkdir(docs);
    let expectedInteractions = 0;
    for (const [step, commandLine, cwd = f.workspace] of [
      [2, 'nevo-specflow docs find persistence; echo pwned'],
      [
        3,
        `cd ${f.workspace}; nevo-specflow specs documents save S doc --expected-revision r --content-file ../outside.md`,
      ],
      [5, 'nevo-specflow docs find persistence', docs],
      [6, `cd "${docs}"; nevo-specflow docs find persistence`],
      ...(process.platform === 'win32'
        ? [[4, 'nevo-specflow docs find \u201cpersistence\u201d'] as const]
        : []),
    ] as const) {
      expectedInteractions++;
      const other = f.body(step);
      other.toolCall.args.CommandLine = commandLine;
      other.toolCall.args.Cwd = cwd;
      const native = f.post('pre-tool-use', other);
      const fact = await vi.waitFor(() => {
        const interactions = f.facts.filter((entry) => entry.kind === 'interaction');
        expect(interactions).toHaveLength(expectedInteractions);

        return interactions.at(-1)!;
      });
      await f.bridge.respond(fact.key, {
        requestId: randomUUID(),
        kind: 'permission',
        decision: 'deny',
      });
      await expect(native).resolves.toEqual({ decision: 'deny' });
    }

    // Untrusted productCli fails closed to the owner and emits a one-time warning.
    const untrusted = await fixture(true, false, false, {
      allowlist: ['Bash(nevo-specflow docs find *)'],
      commandShell: process.platform === 'win32' ? 'powershell' : 'posix',
      productCli: () =>
        Promise.resolve({ trusted: false as const, reason: 'PATH has a relative entry.' }),
    });
    const call = untrusted.body(1);
    call.toolCall.args.CommandLine = 'nevo-specflow docs find persistence';
    const pending = untrusted.post('pre-tool-use', call);
    const interaction = await untrusted.permission();
    expect(
      untrusted.facts.some(
        (entry) => entry.kind === 'work-open' && entry.title === 'Product CLI approval off',
      ),
    ).toBe(true);
    await untrusted.bridge.respond(interaction.key, {
      requestId: randomUUID(),
      kind: 'permission',
      decision: 'allow',
    });
    await expect(pending).resolves.toEqual({ decision: 'auto_approve' });
  });

  it('in Plan runs only the reads of the allowlist, asks about its other commands and refuses the finish', async () => {
    const f = await fixture(true, false, false, {
      allowlist: defaultAgentAllowlist('antigravity'),
      commandShell: process.platform === 'win32' ? 'powershell' : 'posix',
      productCli: () =>
        Promise.resolve({
          trusted: true as const,
          identity: { real: '/usr/local/bin/nevo-specflow', size: 1, mtimeMs: 1, sha256: 'abc' },
        }),
    });
    let step = 0;
    const run = (commandLine: string) => {
      const call = f.body(++step);
      call.toolCall.args.CommandLine = commandLine;

      return f.post('pre-tool-use', call);
    };

    const save =
      'nevo-specflow specs documents save S doc --expected-revision r --content "changed"';
    const finish = 'nevo-specflow workflow finish S --step a --attempt 1';
    const scratch = `cd ${f.workspace}; nevo-specflow docs find git > .nevo/local/scratch/out.txt`;
    await mkdir(join(f.workspace, '.nevo', 'local', 'scratch'), { recursive: true });
    // Outside Plan the allowlist covers all of them.
    for (const command of [save, finish, scratch]) {
      await expect(run(command)).resolves.toEqual({ decision: 'auto_approve' });
    }

    Object.assign(f.context, { planning: true });
    for (const command of [
      'nevo-specflow workflow brief',
      'nevo-specflow workflow actions S; nevo-specflow docs find git 2>&1',
    ]) {
      await expect(run(command)).resolves.toEqual({ decision: 'auto_approve' });
    }

    expect(f.facts).toEqual([]);

    const answers = ['deny', 'allow'] as const;
    for (const [index, command] of [
      save,
      save,
      scratch,
      `nevo-specflow workflow brief; ${save}`,
    ].entries()) {
      const native = run(command);
      const asked = await vi.waitFor(() => {
        const interactions = f.facts.filter((entry) => entry.kind === 'interaction');
        expect(interactions).toHaveLength(index + 1);

        return interactions.at(-1)!;
      });
      const decision = answers[index % 2]!;
      await f.bridge.respond(asked.key, { requestId: randomUUID(), kind: 'permission', decision });
      await expect(native).resolves.toEqual({
        decision: decision === 'allow' ? 'auto_approve' : 'deny',
      });
    }

    const asked = f.facts.length;
    await expect(run(finish)).resolves.toEqual({ decision: 'deny', reason: PLAN_FINISH_REFUSED });
    expect(f.facts).toHaveLength(asked);
  });

  it('expires a disconnected permission without replaying its answer', async () => {
    const f = await fixture();
    const abort = new AbortController();
    const native = f.post('pre-tool-use', f.body(), abort.signal);
    const fact = await f.permission();
    abort.abort();
    await expect(native).resolves.toEqual({ decision: 'deny' });
    await vi.waitFor(() =>
      expect(f.facts.some((entry) => entry.kind === 'interaction-expired')).toBe(true),
    );
    await expect(
      f.bridge.respond(fact.key, {
        requestId: randomUUID(),
        kind: 'permission',
        decision: 'allow',
      }),
    ).rejects.toMatchObject({ code: 'INTERACTION_EXPIRED' });
  });

  it('rechecks physical cwd immediately before grant', async () => {
    const f = await fixture();
    const cwd = join(f.workspace, 'cwd');
    const outside = join(f.root, 'outside');
    await mkdir(cwd);
    await mkdir(outside);
    const input = f.body();
    input.toolCall.args.Cwd = cwd;
    const native = f.post('pre-tool-use', input);
    const fact = await f.permission();
    await rename(cwd, join(f.workspace, 'original'));
    await symlink(outside, cwd, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(
      f.bridge.respond(fact.key, {
        requestId: randomUUID(),
        kind: 'permission',
        decision: 'allow',
      }),
    ).rejects.toThrow();
    await expect(native).resolves.toEqual({ decision: 'deny' });
    expect(f.facts.some((entry) => entry.kind === 'interaction-expired')).toBe(true);
  });

  it('does not grant after the operation-owned context changes while waiting', async () => {
    const f = await fixture();
    const native = f.post('pre-tool-use', f.body());
    const fact = await f.permission();
    f.context.nativeSessionId = 'changed-native-context';
    await expect(
      f.bridge.respond(fact.key, {
        requestId: randomUUID(),
        kind: 'permission',
        decision: 'allow',
      }),
    ).rejects.toMatchObject({ code: 'INTERACTION_EXPIRED' });
    await expect(native).resolves.toEqual({ decision: 'deny' });
  });

  it('continues a pending permission once without granting it or accepting duplicate idle evidence', async () => {
    const f = await fixture();
    const native = f.post('pre-tool-use', f.body());
    const fact = await f.permission();
    const stop = {
      conversationId: f.context.nativeSessionId,
      workspacePaths: [f.workspace],
      executionNum: 1,
      terminationReason: 'model_stop',
      fullyIdle: true,
    };
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'continue' });
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'deny' });
    await expect(f.post('stop', { ...stop, executionNum: 2 })).resolves.toEqual({
      decision: 'stop',
    });
    expect(f.facts.filter((entry) => entry.kind === 'interaction')).toHaveLength(1);
    expect(f.facts.some((entry) => entry.kind === 'outcome')).toBe(false);
    await f.bridge.respond(fact.key, {
      requestId: randomUUID(),
      kind: 'permission',
      decision: 'deny',
    });
    await expect(native).resolves.toEqual({ decision: 'deny' });
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'deny' });
    await expect(f.post('stop', { ...stop, executionNum: 2 })).resolves.toEqual({
      decision: 'deny',
    });
    await expect(f.post('stop', { ...stop, executionNum: 3 })).resolves.toEqual({
      decision: 'stop',
    });
    await f.bridge.awaitNativeIdle(new AbortController().signal);
  });

  it.each(['cancelled', 'CANCELLED', 'error', 'max_steps_exceeded', 'unknown'])(
    'never overrides native termination reason %s with a continuation',
    async (terminationReason) => {
      const f = await fixture();
      await f.post('pre-tool-use', {
        ...f.body(),
        toolCall: { name: 'view_file', args: { AbsolutePath: join(f.workspace, 'file.txt') } },
      });
      await expect(
        f.post('stop', {
          conversationId: f.context.nativeSessionId,
          workspacePaths: [f.workspace],
          executionNum: 1,
          terminationReason,
          fullyIdle: true,
        }),
      ).resolves.toEqual({ decision: 'stop' });
      await expect(
        f.post('stop', {
          conversationId: f.context.nativeSessionId,
          workspacePaths: [f.workspace],
          executionNum: 2,
          terminationReason: 'model_stop',
          fullyIdle: true,
        }),
      ).resolves.toEqual({ decision: 'stop' });
      expect(f.accesses[0]!.close).not.toHaveBeenCalled();
      const controller = new AbortController();
      const idle = f.bridge.awaitNativeIdle(controller.signal);
      controller.abort(new Error('no-idle-evidence'));
      await expect(idle).rejects.toThrow('no-idle-evidence');
    },
  );

  it.each(['terminal', 'abort', 'error'] as const)(
    'does not continue after %s while retaining file ownership',
    async (state) => {
      const f = await fixture();
      await f.post('pre-tool-use', {
        ...f.body(),
        toolCall: { name: 'view_file', args: { AbsolutePath: join(f.workspace, 'file.txt') } },
      });
      if (state === 'terminal') {
        f.bridge.disableContinuation();
      }

      if (state === 'abort') {
        f.controller.abort();
      }

      await expect(
        f.post('stop', {
          conversationId: f.context.nativeSessionId,
          workspacePaths: [f.workspace],
          executionNum: 1,
          terminationReason: 'NO_TOOL_CALL',
          fullyIdle: true,
          ...(state === 'error' ? { error: 'controlled failure' } : {}),
        }),
      ).resolves.toEqual({ decision: state === 'abort' ? 'deny' : 'stop' });
      expect(f.accesses[0]!.close).not.toHaveBeenCalled();
    },
  );

  it('expires old callbacks on process loss without transferring them to a replacement invocation', async () => {
    const old = await fixture();
    await old.post('pre-tool-use', {
      ...old.body(),
      toolCall: { name: 'view_file', args: { AbsolutePath: join(old.workspace, 'file.txt') } },
    });
    await old.bridge.close();
    const replacement = await fixture();
    await expect(
      old.post('stop', {
        conversationId: old.context.nativeSessionId,
        workspacePaths: [old.workspace],
        executionNum: 1,
        terminationReason: 'NO_TOOL_CALL',
        fullyIdle: true,
      }),
    ).resolves.toEqual({ decision: 'deny' });
    expect(old.accesses[0]!.close).not.toHaveBeenCalled();
    expect(replacement.facts).toEqual([]);
    const controller = new AbortController();
    const idle = replacement.bridge.awaitNativeIdle(controller.signal);
    controller.abort(new Error('replacement-not-idle'));
    await expect(idle).rejects.toThrow('replacement-not-idle');
  });

  it.each([{}, [], null, 42, true].map((error) => [error]))(
    'rejects malformed Stop error %j without recording idle or replay evidence',
    async (error) => {
      const f = await fixture();
      const controller = new AbortController();
      const resolved = vi.fn();
      const waiting = f.bridge.awaitNativeIdle(controller.signal).then(resolved);
      const stop = {
        conversationId: f.context.nativeSessionId,
        workspacePaths: [f.workspace],
        executionNum: 2,
        terminationReason: 'model_stop',
        fullyIdle: true,
        error,
      };
      await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'deny' });
      expect(resolved).not.toHaveBeenCalled();
      controller.abort(new Error('malformed-stop-is-not-idle'));
      await expect(waiting).rejects.toThrow('malformed-stop-is-not-idle');
      // Malformed evidence must not advance the execution ledger either.
      await expect(f.post('stop', { ...stop, executionNum: 1, error: '' })).resolves.toEqual({
        decision: 'stop',
      });
      await f.bridge.awaitNativeIdle(new AbortController().signal);
    },
  );

  it('does not consume continuation for a malformed Stop error', async () => {
    const f = await fixture();
    await f.post('pre-tool-use', {
      ...f.body(),
      toolCall: { name: 'view_file', args: { AbsolutePath: join(f.workspace, 'file.txt') } },
    });
    const stop = {
      conversationId: f.context.nativeSessionId,
      workspacePaths: [f.workspace],
      executionNum: 1,
      terminationReason: 'model_stop',
      fullyIdle: true,
    };
    await expect(f.post('stop', { ...stop, error: {} })).resolves.toEqual({ decision: 'deny' });
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'continue' });
    expect(f.accesses[0]!.close).not.toHaveBeenCalled();
  });

  it('accepts fullyIdle only from a matching native Stop hook', async () => {
    const f = await fixture();
    const controller = new AbortController();
    const waiting = f.bridge.awaitNativeIdle(controller.signal);
    const stop = {
      conversationId: f.context.nativeSessionId,
      workspacePaths: [f.workspace],
      executionNum: 1,
      terminationReason: 'model_stop',
      fullyIdle: false,
    };
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'stop' });
    await expect(
      f.post('stop', { ...stop, conversationId: 'other', fullyIdle: true }),
    ).resolves.toEqual({ decision: 'deny' });
    controller.abort(new Error('controlled-stop-not-idle'));
    await expect(waiting).rejects.toThrow('controlled-stop-not-idle');
    await expect(f.post('stop', { ...stop, fullyIdle: true })).resolves.toEqual({
      decision: 'stop',
    });
    await f.bridge.awaitNativeIdle(new AbortController().signal);
  });

  it('revokes idle evidence after another native tool and rejects stale Stop replay', async () => {
    const f = await fixture();
    const stop = {
      conversationId: f.context.nativeSessionId,
      workspacePaths: [f.workspace],
      executionNum: 1,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
    };
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'stop' });
    const tool = f.body();
    tool.toolCall = {
      name: 'view_file',
      args: { AbsolutePath: join(f.workspace, 'file.txt') },
    } as unknown as typeof tool.toolCall;
    await expect(f.post('pre-tool-use', tool)).resolves.toEqual({ decision: 'allow' });
    await f.post('post-tool-use', tool);
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'deny' });
    const controller = new AbortController();
    const idle = f.bridge.awaitNativeIdle(controller.signal);
    controller.abort(new Error('not-idle'));
    await expect(idle).rejects.toThrow('not-idle');
    await expect(f.post('stop', { ...stop, executionNum: 2 })).resolves.toEqual({
      decision: 'stop',
    });
  });

  it('accepts same-execution background completion without a new tool generation', async () => {
    const f = await fixture();
    const stop = {
      conversationId: f.context.nativeSessionId,
      workspacePaths: [f.workspace],
      executionNum: 0,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: false,
    };
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'stop' });
    await expect(f.post('stop', { ...stop, fullyIdle: true })).resolves.toEqual({
      decision: 'stop',
    });
    await f.bridge.awaitNativeIdle(new AbortController().signal);
  });

  it('does not settle a newer retained file from a same-execution idle callback or its replay', async () => {
    const f = await fixture();
    const stop = {
      conversationId: f.context.nativeSessionId,
      workspacePaths: [f.workspace],
      executionNum: 0,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: false,
    };
    await f.post('stop', stop);
    const tool = {
      ...f.body(1),
      toolCall: { name: 'view_file', args: { AbsolutePath: join(f.workspace, 'file.txt') } },
    };
    await expect(f.post('pre-tool-use', tool)).resolves.toEqual({ decision: 'allow' });
    await expect(f.post('stop', { ...stop, fullyIdle: true })).resolves.toEqual({
      decision: 'continue',
    });
    expect(f.accesses[0]!.close).not.toHaveBeenCalled();
    const controller = new AbortController();
    const idle = f.bridge.awaitNativeIdle(controller.signal);
    controller.abort(new Error('new-generation-still-owned'));
    await expect(idle).rejects.toThrow('new-generation-still-owned');
    await expect(f.post('post-tool-use', tool)).resolves.toEqual({});
    await expect(f.post('stop', { ...stop, fullyIdle: true })).resolves.toEqual({
      decision: 'deny',
    });
    await expect(f.post('stop', { ...stop, executionNum: 1, fullyIdle: true })).resolves.toEqual({
      decision: 'stop',
    });
    await f.bridge.awaitNativeIdle(new AbortController().signal);
  });

  it('accepts a final idle Stop after native background continuation within the same execution number', async () => {
    const f = await fixture();
    const stop = {
      conversationId: f.context.nativeSessionId,
      workspacePaths: [f.workspace],
      executionNum: 0,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: false,
    };
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'stop' });
    await expect(
      f.post('pre-tool-use', {
        conversationId: f.context.nativeSessionId,
        workspacePaths: [f.workspace],
        stepIdx: 1,
        toolCall: {
          name: 'call_mcp_tool',
          args: {
            ServerName: 'specflow-interactions',
            ToolName: 'ask_user',
            Arguments: { question: 'Controlled question' },
            toolAction: 'ask',
            toolSummary: 'ask',
          },
        },
      }),
    ).resolves.toEqual({ decision: 'allow' });
    await expect(f.post('stop', { ...stop, fullyIdle: true })).resolves.toEqual({
      decision: 'stop',
    });
    await f.bridge.awaitNativeIdle(new AbortController().signal);
    await expect(f.post('stop', stop)).resolves.toEqual({ decision: 'deny' });
  });

  it('denies untrusted client configuration and oversized helper input without external network calls', async () => {
    const f = await fixture();
    await writeFile(
      f.configurationPath,
      JSON.stringify({
        ...f.bridge.nativeHookClientConfiguration,
        baseUrl: 'https://external.invalid',
      }),
    );
    await expect(f.post('pre-tool-use', f.body())).resolves.toEqual({ decision: 'deny' });
    await expect(
      runAntigravityHook({
        hook: 'pre-tool-use',
        configurationPath: f.configurationPath,
        input: Buffer.alloc(65_537),
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual({ decision: 'deny' });
    expect(f.facts).toEqual([]);
  });

  it.each([
    ['pre-tool-use', { decision: 'auto_approve' }, { decision: 'auto_approve' }],
    ['pre-tool-use', { decision: ['auto_approve'] }, { decision: 'deny' }],
    ['pre-tool-use', { decision: ['allow'] }, { decision: 'deny' }],
    ['pre-tool-use', { decision: 'deny', overwrite: { Overwrite: true } }, { decision: 'deny' }],
    [
      'pre-tool-use',
      { decision: 'deny', reason: 'Not here.' },
      { decision: 'deny', reason: 'Not here.' },
    ],
    ['pre-tool-use', { decision: 'allow', reason: 'Fine.' }, { decision: 'deny' }],
    ['pre-tool-use', { decision: 'deny', reason: { text: 'No.' } }, { decision: 'deny' }],
    ['stop', { decision: 'stop', reason: 'No.' }, { decision: 'deny' }],
    ['pre-tool-use', { decision: 'continue' }, { decision: 'deny' }],
    ['post-tool-use', { decision: 'continue' }, { decision: 'deny' }],
    ['stop', { decision: 'continue' }, { decision: 'continue' }],
    ['stop', { decision: 'auto_approve' }, { decision: 'deny' }],
  ] as const)('validates the exact bridge response shape %#', async (hook, payload, expected) => {
    const f = await fixture();
    const server = createServer((request, response) => {
      request.resume();
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(payload));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    );
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Controlled listener unavailable.');
    }

    await writeFile(
      f.configurationPath,
      JSON.stringify({
        ...f.bridge.nativeHookClientConfiguration,
        baseUrl: `http://127.0.0.1:${address.port}`,
      }),
    );
    await expect(f.post(hook, f.body())).resolves.toEqual(expected);
    expect(f.facts).toEqual([]);
  });
});
