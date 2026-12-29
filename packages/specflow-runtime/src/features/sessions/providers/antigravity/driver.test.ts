import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile, readFile, symlink, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { createAntigravityDriver } from './driver';
import { inspectAntigravityInstallation } from './installation';
import { SessionError } from '../../errors';
import { randomUUID } from 'node:crypto';
import type { EmitFact, Invocation } from '../driver';
import * as operationModule from './operation';
import type { launchOwnedProcess } from '../process';
import type { DriverFact } from '../../persistence/protocol';
import { runAntigravityHook } from './hook-client';
import { AntigravityUsageUnsupported, type readAntigravityLimits } from './telemetry';

const roots: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const root of roots.splice(0).reverse()) {
    await rm(root, { recursive: true, force: true });
  }
});

async function fixture(
  managedWrites = true,
  launch?: typeof launchOwnedProcess,
  extra: Pick<NonNullable<Parameters<typeof createAntigravityDriver>[1]>, 'readLimits'> & {
    /** The version the executable reports at each inspection. */
    version?: () => string | undefined;
  } = {},
) {
  // Model Engine admission with a physical workspace, including aliased OS temp paths.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'agy-')));
  roots.push(root);
  const workspace = join(root, 'workspace');
  const executable = join(root, 'fixture.exe');
  await mkdir(workspace);
  await writeFile(executable, 'not executable, never launched');
  let accountScope = 'fixture-account';
  let authenticationFingerprint = 'fixture-access-one';
  let authRequired = false;
  const options = {
    workspace,
    executable,
    homeRoot: join(root, 'private'),
    temporaryRoot: join(root, 'temporary'),
    managedWrites,
  };
  const inspect = (_signal: AbortSignal, targetWorkspace: string = workspace) => {
    if (authRequired) {
      return Promise.reject(new SessionError('PROVIDER_AUTH_REQUIRED', 'Synthetic login expired.'));
    }

    const version = extra.version?.();

    return inspectAntigravityInstallation(
      {
        ...options,
        workspace: targetWorkspace,
        ...(version !== undefined ? { version } : {}),
        signal: new AbortController().signal,
      },
      {
        platform: 'win32',
        architecture: 'x64',
        host: { SYSTEMROOT: root },
        account: () =>
          Promise.resolve({
            accountScope,
            authenticationFingerprint,
            source: 'windows-keyring',
            authenticationMode: 'consumer',
          }),
      },
    );
  };

  const probe = vi.fn(() =>
    Promise.resolve({
      models: [{ modelId: 'fixture-model', title: 'Fixture', efforts: [] }],
      initialization: {
        conversationId: 'fixture-native',
        cwd: workspace,
        permissionMode: 'proceed-in-sandbox',
        tools: ['view_file', 'write_to_file', 'run_command', 'call_mcp_tool'],
      },
    }),
  );
  const driver = createAntigravityDriver(options, {
    inspect,
    probe,
    launch,
    helper: join(root, 'synthetic-hook.js'),
    ...(extra.readLimits ? { readLimits: extra.readLimits } : {}),
  });

  return {
    driver,
    probe,
    executable,
    workspace,
    refresh: () => driver.refresh!(new AbortController().signal),
    rotateToken() {
      authenticationFingerprint = 'fixture-access-two';
    },
    switchAccount() {
      accountScope = 'fixture-account-two';
    },
    expireLogin() {
      authRequired = true;
    },
  };
}

describe('Antigravity driver discovery and admission', () => {
  it('checks the required APIs while tolerating added tools in a compatible update', async () => {
    const test = await fixture();
    const original = test.probe.getMockImplementation()!;
    test.probe.mockImplementationOnce(async () => {
      const result = await original();
      result.initialization.tools.push('future_optional_tool');

      return result;
    });
    expect(await test.refresh()).toMatchObject({
      readiness: 'ready',
      compatibility: { classification: 'provisional' },
    });
  });

  it.each(['view_file', 'write_to_file', 'run_command'])(
    'rejects a native installation missing required API %s rather than an unlisted hash',
    async (missing) => {
      const test = await fixture();
      const original = test.probe.getMockImplementation()!;
      test.probe.mockImplementationOnce(async () => {
        const result = await original();
        result.initialization.tools = result.initialization.tools.filter(
          (tool) => tool !== missing,
        );

        return result;
      });
      expect(await test.refresh()).toMatchObject({ readiness: 'unavailable' });
    },
  );
  it('exposes native Agent and Plan only after managed admission', async () => {
    const test = await fixture();
    expect(await test.refresh()).toMatchObject({
      readiness: 'ready',
      defaultModeId: 'accept-edits',
      compatibility: { classification: 'provisional' },
      providerModes: [
        { modeId: 'accept-edits', mode: 'workspace-write', readiness: 'ready' },
        { modeId: 'unrestricted', mode: 'unrestricted', readiness: 'ready' },
        { modeId: 'plan', mode: 'workspace-write', readiness: 'ready' },
      ],
    });
    expect(test.probe).toHaveBeenCalledOnce();
    const planning = ['accept-edits', 'plan', undefined].map((providerModeId) =>
      test.driver.plansOnly!({
        providerId: 'antigravity',
        mode: 'workspace-write',
        ...(providerModeId ? { providerModeId } : {}),
      }),
    );
    expect(planning).toEqual([false, true, false]);
    await test.driver.validate({
      providerId: 'antigravity',
      mode: 'workspace-write',
      modelId: 'fixture-model',
    });
    expect(test.probe).toHaveBeenCalledOnce();
  });

  it('keeps discovery available without authorizing native workspace execution', async () => {
    const test = await fixture(false);
    expect(await test.refresh()).toMatchObject({
      readiness: 'unavailable',
      reason: 'Managed Antigravity requires Engine write admission.',
      compatibility: { classification: 'provisional' },
      providerModes: [
        { modeId: 'accept-edits', readiness: 'unavailable' },
        { modeId: 'unrestricted', readiness: 'unavailable' },
        { modeId: 'plan', readiness: 'unavailable' },
      ],
    });
    expect(test.driver.supportsManagedWrites).toBe(false);
    for (const providerModeId of ['accept-edits', 'plan']) {
      await expect(
        test.driver.validate({
          providerId: 'antigravity',
          mode: 'workspace-write',
          providerModeId,
        }),
      ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    }

    expect(test.probe).toHaveBeenCalledOnce();
  });

  it('reuses account affinity after token rotation and rechecks a switched account', async () => {
    const test = await fixture();
    await test.refresh();
    const scope = test.driver.contextScope!();
    test.rotateToken();
    await test.refresh();
    expect(test.driver.contextScope!()).toBe(scope);
    expect(test.probe).toHaveBeenCalledOnce();
    test.switchAccount();
    await test.refresh();
    expect(test.driver.contextScope!()).not.toBe(scope);
    expect(test.probe).toHaveBeenCalledTimes(2);
  });

  it('invalidates a changed executable and rejects changes during discovery', async () => {
    const test = await fixture();
    await test.refresh();
    await writeFile(test.executable, 'updated fixture');
    const stableProbe = test.probe.getMockImplementation()!;
    test.probe.mockImplementationOnce(async () => {
      await writeFile(test.executable, 'second update during probe');

      return stableProbe();
    });
    expect(await test.refresh()).toMatchObject({ readiness: 'unavailable' });
    expect(test.driver.contextScope!()).toBe('');
  });

  it('requires explicit supported model and effort selections', async () => {
    const test = await fixture();
    await expect(
      test.driver.validate({
        providerId: 'antigravity',
        mode: 'workspace-write',
        modelId: 'missing',
      }),
    ).rejects.toMatchObject({ code: 'MODEL_UNSUPPORTED' });
    await expect(
      test.driver.validate({
        providerId: 'antigravity',
        mode: 'workspace-write',
        modelId: 'fixture-model',
        effort: 'high',
      }),
    ).rejects.toMatchObject({ code: 'CAPABILITY_UNSUPPORTED' });
  });

  it('publishes bounded authentication-required state without native requests or replay', async () => {
    const test = await fixture();
    await test.refresh();
    test.expireLogin();
    expect(await test.refresh()).toMatchObject({
      readiness: 'authenticationRequired',
      reasonCode: 'AUTHENTICATION_REQUIRED',
    });
    expect(test.probe).toHaveBeenCalledOnce();
    expect(test.driver.contextScope!()).toBe('');
  });
});

async function invocationFixture(
  resume = false,
  beforeResult?: Promise<void>,
  managedWrites = true,
  artifacts?: Invocation['artifacts'],
) {
  const order: string[] = [];
  const writes: string[] = [];
  const nativeId = 'controlled-native-conversation';
  const input = Promise.withResolvers<void>();
  const exit = Promise.withResolvers<{ code: number | null; signal: NodeJS.Signals | null }>();
  let stopped = false;
  let naturalExit = false;
  let launchOptions: Parameters<typeof launchOwnedProcess>[0] | undefined;
  const launch: typeof launchOwnedProcess = vi.fn(
    (options: Parameters<typeof launchOwnedProcess>[0]) => {
      launchOptions = options;

      return Promise.resolve({
        done: exit.promise,
        write: vi.fn((line: string) => {
          order.push('input');
          writes.push(line);
          input.resolve();

          return Promise.resolve();
        }),
        async endInput() {
          order.push('eof');
          const configurationPath = options.environment.values.NEVO_ANTIGRAVITY_HOOK_CONFIG!;
          expect(
            await runAntigravityHook({
              hook: 'stop',
              configurationPath,
              input: Buffer.from(
                JSON.stringify({
                  conversationId: nativeId,
                  workspacePaths: [options.cwd],
                  executionNum: 1,
                  terminationReason: 'model_stop',
                  fullyIdle: true,
                }),
              ),
              signal: options.signal,
            }),
          ).toEqual({ decision: 'stop' });
          order.push('native-idle');
          naturalExit = true;
          exit.resolve({ code: 0, signal: null });
        },
        async dispose() {
          stopped = true;
          input.resolve();
          exit.resolve({ code: 0, signal: null });
          const cleanup = await options.scope.close();

          return {
            process: {
              state: 'stopped' as const,
              reason: naturalExit ? ('group-exited' as const) : ('tree-killed' as const),
            },
            cleanup,
          };
        },
        endedMidLine: () => false,
        async *lines() {
          order.push('init');
          yield JSON.stringify({
            event: 'init',
            conversation_id: nativeId,
            init: {
              cwd: options.cwd,
              permission_mode: 'proceed-in-sandbox',
              tools: ['view_file', 'write_to_file', 'run_command', 'call_mcp_tool'],
            },
          });
          await input.promise;
          await beforeResult;
          if (stopped) {
            return;
          }

          yield JSON.stringify({
            event: 'result',
            result: {
              conversation_id: nativeId,
              status: 'SUCCESS',
              response: 'Controlled short answer',
            },
          });
        },
      });
    },
  );
  const test = await fixture(managedWrites, launch);
  await test.refresh();
  const facts: DriverFact[] = [];
  const firstInteraction = Promise.withResolvers<Extract<DriverFact, { kind: 'interaction' }>>();
  const invocationId = randomUUID();
  const beforeDispatch = vi.fn(() => {
    order.push('before-dispatch');

    return Promise.resolve();
  });
  const invocation: Invocation = {
    sessionId: randomUUID(),
    turnId: randomUUID(),
    invocationId,
    request: {
      requestId: randomUUID(),
      message: '/literal @file\nA short controlled test; do not execute commands.',
    },
    selection: {
      providerId: 'antigravity',
      mode: 'workspace-write',
      providerModeId: 'accept-edits',
      modelId: 'fixture-model',
    },
    executionContext: {
      kind: 'workspace-write',
      workspace: test.workspace,
      temporaryRoot: test.workspace,
      workspaceIdentity: 'controlled-workspace',
      admission: { operationId: invocationId, scope: 'project', workspace: test.workspace },
    },
    providerContext: {
      nativeSessionId: resume ? nativeId : randomUUID(),
      resume,
      scope: test.driver.contextScope!(),
    },
    beforeDispatch,
    ...(artifacts ? { artifacts } : {}),
  };
  const start = () =>
    test.driver.start(
      invocation,
      (fact) => {
        facts.push(fact);
        if (fact.kind === 'interaction') {
          firstInteraction.resolve(fact);
        }

        order.push(fact.kind);

        return Promise.resolve();
      },
      new AbortController().signal,
    );

  return {
    ...test,
    invocation,
    facts,
    order,
    writes,
    input: input.promise,
    firstInteraction: firstInteraction.promise,
    launch,
    nativeId,
    beforeDispatch,
    start,
    options: () => launchOptions!,
  };
}

describe('controlled Antigravity driver invocation composition', () => {
  it('rejects start before launching the CLI even with a matching Engine admission', async () => {
    const test = await invocationFixture(false, undefined, false);
    expect(test.start).toThrow(expect.objectContaining({ code: 'CAPABILITY_UNSUPPORTED' }));
    expect(test.launch).not.toHaveBeenCalled();
    expect(test.invocation.beforeDispatch).not.toHaveBeenCalled();
    expect(test.facts).toEqual([]);
  });

  it('keeps a rotated cached login available when a dispatched older login later reports authentication failure', async () => {
    const resultGate = Promise.withResolvers<void>();
    let emitFromOperation: EmitFact | undefined;
    const original = operationModule.createAntigravityOperation;
    vi.spyOn(operationModule, 'createAntigravityOperation').mockImplementationOnce(
      (invocation, emit, signal, options) => {
        emitFromOperation = emit;

        return original(invocation, emit, signal, options);
      },
    );
    const test = await invocationFixture(false, resultGate.promise);
    const operation = test.start();
    try {
      await vi.waitFor(() => expect(test.writes).toHaveLength(1));
      test.rotateToken();
      expect(await test.refresh()).toMatchObject({ readiness: 'ready' });
      expect(test.probe).toHaveBeenCalledOnce();
      await emitFromOperation!({
        kind: 'outcome',
        outcome: 'failed',
        error: { code: 'PROVIDER_AUTH_REQUIRED', message: 'Synthetic old login rejected.' },
      });
      expect(test.driver.describe()).toMatchObject({ readiness: 'ready' });
      expect(await test.refresh()).toMatchObject({ readiness: 'ready' });
      expect(test.probe).toHaveBeenCalledOnce();
    } finally {
      resultGate.resolve();
      await operation.done;
    }
  });

  it('asks for a plan, refuses a file change of the agent and settles in Plan', async () => {
    const resultGate = Promise.withResolvers<void>();
    const test = await invocationFixture(false, resultGate.promise);
    Object.assign(test.invocation.selection, { providerModeId: 'plan' });
    const operation = test.start();
    await vi.waitFor(() => expect(test.writes).toHaveLength(1));
    const sent = JSON.parse(test.writes[0]!) as { message: { content: string } };
    expect(sent.message.content).toMatch(/^Note from SpecFlow, not from the owner: /);
    expect(sent.message.content.endsWith('\n\n' + test.invocation.request.message)).toBe(true);
    const target = join(test.workspace, 'new.txt');
    const refused = await runAntigravityHook({
      hook: 'pre-tool-use',
      configurationPath: test.options().environment.values.NEVO_ANTIGRAVITY_HOOK_CONFIG!,
      input: Buffer.from(
        JSON.stringify({
          conversationId: test.nativeId,
          workspacePaths: [test.options().cwd],
          stepIdx: 1,
          toolCall: { name: 'write_to_file', args: { TargetFile: target, CodeContent: 'x' } },
        }),
      ),
      signal: new AbortController().signal,
    });
    expect(refused).toEqual({
      decision: 'deny',
      reason: expect.stringContaining('Plan mode') as string,
    });
    // Nothing was reserved for the refused change: no file, and no wait at the end of the Turn.
    await expect(readFile(target)).rejects.toMatchObject({ code: 'ENOENT' });
    resultGate.resolve();
    await operation.done;
    expect(await operation.settlement).toMatchObject({
      process: 'stopped',
      result: { outcome: 'completed' },
    });
  });

  it('correlates before dispatch, sends literal input and settles after the authenticated native Stop hook', async () => {
    const test = await invocationFixture();
    const operation = test.start();
    await operation.done;
    expect(test.order.slice(0, 4)).toEqual(['init', 'correlation', 'before-dispatch', 'input']);
    expect(test.writes).toEqual([
      JSON.stringify({ event: 'user', message: { content: test.invocation.request.message } }) +
        '\n',
    ]);
    expect(test.options().args).not.toContain(test.invocation.request.message);
    const hookFile = test.options().environment.values.NEVO_ANTIGRAVITY_HOOK_CONFIG!;
    expect(relative(test.workspace, hookFile).split(sep)[0]).toBe('..');
    expect(test.options().args).not.toContain('--conversation');
    const home = test.options().environment.values.HOME!;
    const configuration = JSON.parse(
      await readFile(join(home, '.gemini', 'config', 'mcp_config.json'), 'utf8'),
    ) as { mcpServers: Record<string, { enabledTools: string[] }> };
    expect(configuration.mcpServers['specflow-discovery']?.enabledTools).toEqual([
      'list_directory',
      'find_files',
      'search_text',
    ]);
    const settings = JSON.parse(
      await readFile(join(home, '.gemini', 'antigravity-cli', 'settings.json'), 'utf8'),
    ) as { permissions: { allow: string[] } };
    expect(settings.permissions.allow).toEqual([
      'mcp(specflow-interactions/ask_user)',
      'mcp(specflow-discovery/list_directory)',
      'mcp(specflow-discovery/find_files)',
      'mcp(specflow-discovery/search_text)',
    ]);
    expect(test.facts.find((fact) => fact.kind === 'correlation')).toMatchObject({
      providerSessionId: test.nativeId,
    });
    expect(test.facts.at(-1)).toMatchObject({ kind: 'outcome', outcome: 'completed' });
    expect(test.order.indexOf('outcome')).toBeGreaterThan(test.order.indexOf('native-idle'));
    expect(await operation.settlement).toMatchObject({
      process: 'stopped',
      source: 'native-result',
    });
  });

  it.each([false, true])(
    'continues the same invocation around a pending permission without a second dispatch (linked temp: %s)',
    async (linkedTemp) => {
      if (linkedTemp) {
        const parent = await mkdtemp(join(tmpdir(), 'agy-tmp-'));
        roots.push(parent);
        const physical = join(parent, 'p');
        const alias = join(parent, 'l');
        await mkdir(physical);
        await symlink(physical, alias, process.platform === 'win32' ? 'junction' : 'dir');
        vi.stubEnv(process.platform === 'win32' ? 'TEMP' : 'TMPDIR', alias);
      }

      const gate = Promise.withResolvers<void>();
      const test = await invocationFixture(false, gate.promise);
      const operation = test.start();
      try {
        await Promise.race([test.input, operation.done]);
        expect(test.writes, JSON.stringify(test.facts)).toHaveLength(1);
        const configurationPath = test.options().environment.values.NEVO_ANTIGRAVITY_HOOK_CONFIG!;
        const hook = (role: 'pre-tool-use' | 'stop', body: object) =>
          runAntigravityHook({
            hook: role,
            configurationPath,
            signal: new AbortController().signal,
            input: Buffer.from(
              JSON.stringify({
                conversationId: test.nativeId,
                workspacePaths: [test.workspace],
                ...body,
              }),
            ),
          });
        const permission = hook('pre-tool-use', {
          stepIdx: 0,
          toolCall: {
            name: 'run_command',
            args: {
              CommandLine: 'echo controlled fixture',
              toolSummary: 'Controlled fixture',
              toolAction: 'execute',
              Cwd: test.workspace,
              WaitMsBeforeAsync: 5000,
            },
          },
        });
        const fact = await Promise.race([
          test.firstInteraction,
          permission.then(() => {
            throw new Error('The permission hook settled before emitting its Interaction.');
          }),
        ]);
        await expect(
          hook('stop', { executionNum: 0, terminationReason: 'NO_TOOL_CALL', fullyIdle: true }),
        ).resolves.toEqual({ decision: 'continue' });
        expect(test.facts.some((fact) => fact.kind === 'outcome')).toBe(false);
        await operation.respond(fact.key, {
          requestId: randomUUID(),
          kind: 'permission',
          decision: 'deny',
        });
        await expect(permission).resolves.toEqual({ decision: 'deny' });
      } finally {
        gate.resolve();
        await operation.done;
      }

      expect(test.launch).toHaveBeenCalledOnce();
      expect(test.beforeDispatch).toHaveBeenCalledOnce();
      expect(test.writes).toHaveLength(1);
      expect(await operation.settlement).toMatchObject({
        process: 'stopped',
        source: 'native-result',
        result: { outcome: 'completed' },
      });
    },
  );

  it.each([[{ fetchImage: vi.fn() }], [{}]])(
    'offers photographs only to a Turn that may use the web: %o',
    async (web) => {
      const port = { publish: vi.fn(), list: vi.fn(), read: vi.fn(), view: vi.fn(), ...web };
      const test = await invocationFixture(false, undefined, true, port);
      let offered: string[] = [];
      test.beforeDispatch.mockImplementationOnce(async () => {
        const home = join(test.options().environment.values.HOME!, '.gemini');
        offered = await Promise.all(
          ['config/mcp_config.json', 'antigravity-cli/settings.json'].map((file) =>
            readFile(join(home, file), 'utf8'),
          ),
        );
      });
      await test.start().done;
      expect(offered.map((text) => text.includes('fetch_image'))).toEqual(
        Array(2).fill('fetchImage' in web),
      );
    },
  );

  it('gives a Turn its artifact tools and lets it read their descriptions', async () => {
    const gate = Promise.withResolvers<void>();
    const test = await invocationFixture(false, gate.promise, true, {
      publish: vi.fn(),
      list: vi.fn(),
      read: vi.fn(),
      view: vi.fn(),
    });
    const operation = test.start();
    try {
      await Promise.race([test.input, operation.done]);
      const { HOME: home, NEVO_ANTIGRAVITY_HOOK_CONFIG: configurationPath } =
        test.options().environment.values;
      const cli = join(home!, '.gemini', 'antigravity-cli');
      const read = async (path: string) => JSON.parse(await readFile(path, 'utf8')) as object;
      expect(await read(join(home!, '.gemini', 'config', 'mcp_config.json'))).toHaveProperty([
        'mcpServers',
        'specflow-artifacts',
      ]);
      expect(await read(join(cli, 'settings.json'))).toHaveProperty(
        'permissions.allow',
        expect.arrayContaining(['mcp(specflow-artifacts/publish_artifact)']),
      );
      for (const toolCall of [
        {
          name: 'call_mcp_tool',
          args: {
            ServerName: 'specflow-artifacts',
            ToolName: 'list_artifacts',
            Arguments: {},
            toolSummary: 'List',
            toolAction: 'List',
          },
        },
        {
          name: 'view_file',
          args: { AbsolutePath: join(cli, 'mcp', 'specflow-artifacts', 'publish_artifact.json') },
        },
      ]) {
        await expect(
          runAntigravityHook({
            hook: 'pre-tool-use',
            configurationPath: configurationPath!,
            signal: new AbortController().signal,
            input: Buffer.from(
              JSON.stringify({
                conversationId: test.nativeId,
                workspacePaths: [test.workspace],
                stepIdx: 0,
                toolCall,
              }),
            ),
          }),
        ).resolves.toEqual({ decision: 'allow' });
      }
    } finally {
      gate.resolve();
      await operation.done;
    }
  });

  it('resumes exactly the admitted native conversation without replacing its identity', async () => {
    const test = await invocationFixture(true);
    const operation = test.start();
    await operation.done;
    const args = test.options().args;
    expect(args[args.indexOf('--conversation') + 1]).toBe(test.nativeId);
    expect(test.facts.find((fact) => fact.kind === 'correlation')).toMatchObject({
      providerSessionId: test.nativeId,
    });
    expect(await operation.settlement).toMatchObject({ source: 'native-result' });
  });

  it('rejects a switched account at the durable dispatch barrier without sending input', async () => {
    const test = await invocationFixture();
    test.beforeDispatch.mockImplementationOnce(() => {
      test.switchAccount();

      return Promise.resolve();
    });
    const operation = test.start();
    await operation.done;
    expect(test.launch).toHaveBeenCalledOnce();
    expect(test.beforeDispatch).toHaveBeenCalledOnce();
    expect(test.writes).toEqual([]);
    expect(test.facts.at(-1)).toMatchObject({
      kind: 'outcome',
      outcome: 'failed',
      error: { code: 'SESSION_RECOVERY_REQUIRED' },
    });
    expect(await operation.settlement).toMatchObject({ process: 'stopped', source: 'not-started' });
  });
});

describe('Antigravity account limits read', () => {
  const windows = [
    {
      windowId: 'gemini-5h',
      scope: 'model' as const,
      modelGroup: 'Gemini Models',
      unit: 'percent' as const,
      used: '1',
    },
  ];

  it('reads only with the checked installation of a CLI that has the usage command', async () => {
    const readLimits = vi.fn<typeof readAntigravityLimits>(() => Promise.resolve(windows));
    let version: string | undefined = '1.5.25';
    const test = await fixture(true, undefined, { readLimits, version: () => version });
    const telemetry = test.driver.telemetry!;
    const signal = AbortSignal.timeout(5000);
    // Before its check, nothing is offered and nothing is read; limits are a group of the provider
    // (unobserved, not unsupported) as for Claude and Codex.
    expect(test.driver.telemetryGroups).toEqual(['usage', 'limits']);
    expect(telemetry.refreshableGroups).toEqual([]);
    expect(telemetry.checkedBinding!()).toBeUndefined();
    await expect(telemetry.binding(signal)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });

    await test.refresh();
    expect(test.driver.telemetryGroups).toEqual(['usage', 'limits']);
    expect(telemetry.refreshableGroups).toEqual(['limits']);
    const binding = telemetry.checkedBinding!()!;
    expect(binding).toEqual({
      accountScope: 'fixture-account',
      credentialGeneration: 'fixture-access-one',
    });
    // The automatic read is a window update with the checked installation; nothing is inspected.
    await expect(telemetry.readLimits!(binding, signal)).resolves.toEqual([
      {
        kind: 'measurement',
        metric: 'limits',
        sampleId: 'antigravity-account-limits',
        windowUpdate: true,
        // Its credits are switched off in SpecFlow, so they are never extra usage.
        value: { windows, extraUsage: 'off' },
      },
    ]);
    expect(readLimits.mock.calls[0]![0].installation).toMatchObject({
      accountScope: 'fixture-account',
    });
    await expect(
      telemetry.readLimits!({ ...binding, accountScope: 'other' }, signal),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    await expect(telemetry.refresh({ groups: ['limits'], binding }, signal)).resolves.toHaveLength(
      1,
    );
    expect(readLimits).toHaveBeenCalledTimes(2);

    // A renewed access token of the same account renews the binding; another account never.
    test.rotateToken();
    await expect(telemetry.binding(signal)).resolves.toEqual({
      accountScope: 'fixture-account',
      credentialGeneration: 'fixture-access-two',
    });
    expect(telemetry.checkedBinding!()).toEqual({
      accountScope: 'fixture-account',
      credentialGeneration: 'fixture-access-two',
    });
    test.switchAccount();
    await expect(telemetry.binding(signal)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });

    // An older CLI is never asked, and has no limits group.
    version = '1.5.21';
    await test.driver.refresh!(signal, { recheck: true });
    expect(test.driver.describe().readiness).toBe('ready');
    expect(telemetry.refreshableGroups).toEqual([]);
    expect(test.driver.telemetryGroups).toEqual(['usage']);
    await expect(telemetry.readLimits!(telemetry.checkedBinding!()!, signal)).rejects.toMatchObject(
      { code: 'CAPABILITY_UNSUPPORTED' },
    );
    expect(readLimits).toHaveBeenCalledTimes(2);
  });

  it('stops asking a CLI that answers outside the contract without failing Antigravity', async () => {
    const readLimits = vi.fn<typeof readAntigravityLimits>(() =>
      Promise.reject(new AntigravityUsageUnsupported()),
    );
    const test = await fixture(true, undefined, { readLimits, version: () => '1.5.25' });
    await test.refresh();
    const telemetry = test.driver.telemetry!;
    const signal = AbortSignal.timeout(5000);
    await expect(telemetry.readLimits!(telemetry.checkedBinding!()!, signal)).rejects.toMatchObject(
      { code: 'CAPABILITY_UNSUPPORTED' },
    );
    expect(telemetry.refreshableGroups).toEqual([]);
    expect(test.driver.describe().readiness).toBe('ready');
    // The stored readings stay visible: only the read stops.
    expect(test.driver.telemetryGroups).toEqual(['usage', 'limits']);
    // Also after a login renewal (the executable is the same).
    test.rotateToken();
    await telemetry.binding(signal);
    expect(telemetry.refreshableGroups).toEqual([]);
    expect(readLimits).toHaveBeenCalledOnce();
    // A login that expires leaves Antigravity unchecked: limits stay unobserved, not unsupported.
    test.expireLogin();
    await test.driver.refresh!(signal, { recheck: true });
    expect(test.driver.describe().readiness).toBe('authenticationRequired');
    expect(test.driver.telemetryGroups).toEqual(['usage', 'limits']);
  });
});

describe('Antigravity separate Specification worktrees', () => {
  it('runs in a separate Specification worktree with per-workspace profile, cwd and init validation', async () => {
    const worktreeRoot = await realpath(await mkdtemp(join(tmpdir(), 'agy-worktree-')));
    roots.push(worktreeRoot);
    const worktree = join(worktreeRoot, 'spec-worktree');
    await mkdir(worktree);

    let launchOptions: Parameters<typeof launchOwnedProcess>[0] | undefined;
    const writes: string[] = [];
    const input = Promise.withResolvers<void>();
    const launch = vi.fn((options: Parameters<typeof launchOwnedProcess>[0]) => {
      launchOptions = options;
      let stopped = false;
      let naturalExit = false;
      const exit = Promise.withResolvers<{ code: number | null; signal: NodeJS.Signals | null }>();

      return Promise.resolve({
        done: exit.promise,
        write: (line: string) => {
          writes.push(line);
          input.resolve();

          return Promise.resolve();
        },
        async endInput() {
          const configurationPath = options.environment.values.NEVO_ANTIGRAVITY_HOOK_CONFIG!;
          expect(
            await runAntigravityHook({
              hook: 'stop',
              configurationPath,
              input: Buffer.from(
                JSON.stringify({
                  conversationId: 'worktree-native',
                  workspacePaths: [options.cwd],
                  executionNum: 1,
                  terminationReason: 'model_stop',
                  fullyIdle: true,
                }),
              ),
              signal: options.signal,
            }),
          ).toEqual({ decision: 'stop' });
          naturalExit = true;
          exit.resolve({ code: 0, signal: null });
        },
        async dispose() {
          stopped = true;
          input.resolve();
          exit.resolve({ code: 0, signal: null });
          const cleanup = await options.scope.close();

          return {
            process: {
              state: 'stopped' as const,
              reason: naturalExit ? ('group-exited' as const) : ('tree-killed' as const),
            },
            cleanup,
          };
        },
        endedMidLine: () => false,
        async *lines() {
          try {
            yield JSON.stringify({
              event: 'init',
              conversation_id: 'worktree-native',
              init: {
                cwd: worktree,
                permission_mode: 'proceed-in-sandbox',
                tools: ['view_file', 'write_to_file', 'run_command', 'call_mcp_tool'],
              },
            });
            await input.promise;
            if (stopped) {
              return;
            }

            yield JSON.stringify({
              event: 'result',
              result: {
                conversation_id: 'worktree-native',
                status: 'SUCCESS',
                response: 'done',
              },
            });
          } finally {
            // Mirrors owned-process.ts: stdout EOF disposes the owned process and closes its scope
            // during graceful drain before reader.next() returns { done: true }.
            await options.scope.close();
          }
        },
      } as unknown as Awaited<ReturnType<typeof launchOwnedProcess>>);
    });

    const test = await fixture(true, launch);
    expect(test.driver.supportsSessionWorkspaces).toBe(true);
    expect(test.driver.supportsPermissionAllowlist).toBe(true);
    await test.refresh();

    const invocationId = randomUUID();
    const facts: DriverFact[] = [];
    const operation = test.driver.start(
      {
        sessionId: randomUUID(),
        turnId: randomUUID(),
        invocationId,
        request: { requestId: randomUUID(), message: 'Inspect worktree' },
        selection: {
          providerId: 'antigravity',
          mode: 'workspace-write',
          providerModeId: 'accept-edits',
          modelId: 'fixture-model',
        },
        executionContext: {
          kind: 'workspace-write',
          workspace: worktree,
          temporaryRoot: worktree,
          workspaceIdentity: 'worktree-identity',
          specId: 'S1',
          admission: { operationId: invocationId, scope: 'project', workspace: worktree },
        },
        providerContext: {
          nativeSessionId: randomUUID(),
          resume: false,
          scope: test.driver.contextScope!(),
        },
        beforeDispatch: () => Promise.resolve(),
      },
      (fact) => {
        facts.push(fact);

        return Promise.resolve();
      },
      new AbortController().signal,
    );

    await operation.done;

    expect(writes.length).toBeGreaterThan(0);
    expect(launchOptions!.cwd).toBe(worktree);
    const home = launchOptions!.environment.values.HOME!;
    const settings = JSON.parse(
      await readFile(join(home, '.gemini', 'antigravity-cli', 'settings.json'), 'utf8'),
    ) as { trustedWorkspaces: string[] };
    expect(settings.trustedWorkspaces).toEqual([worktree]);
    const marker = JSON.parse(await readFile(join(home, '.specflow-profile.json'), 'utf8')) as {
      workspace: string;
    };
    expect(marker.workspace).toBe(worktree);
    expect(facts).toContainEqual(
      expect.objectContaining({ kind: 'outcome', outcome: 'completed' }),
    );
  });

  it('rejects a separate Specification worktree containing forbidden .agents customization files', async () => {
    const worktreeRoot = await realpath(await mkdtemp(join(tmpdir(), 'agy-worktree-bad-')));
    roots.push(worktreeRoot);
    const worktree = join(worktreeRoot, 'spec-worktree');
    await mkdir(join(worktree, '.agents'), { recursive: true });
    await writeFile(join(worktree, '.agents', 'hooks.json'), '{}');

    const launch = vi.fn<typeof launchOwnedProcess>();
    const test = await fixture(true, launch);
    await test.refresh();

    const invocationId = randomUUID();
    const facts: DriverFact[] = [];
    const operation = test.driver.start(
      {
        sessionId: randomUUID(),
        turnId: randomUUID(),
        invocationId,
        request: { requestId: randomUUID(), message: 'Inspect worktree' },
        selection: {
          providerId: 'antigravity',
          mode: 'workspace-write',
          providerModeId: 'accept-edits',
          modelId: 'fixture-model',
        },
        executionContext: {
          kind: 'workspace-write',
          workspace: worktree,
          temporaryRoot: worktree,
          workspaceIdentity: 'worktree-identity',
          specId: 'S1',
          admission: { operationId: invocationId, scope: 'project', workspace: worktree },
        },
        providerContext: {
          nativeSessionId: randomUUID(),
          resume: false,
          scope: test.driver.contextScope!(),
        },
        beforeDispatch: () => Promise.resolve(),
      },
      (fact) => {
        facts.push(fact);

        return Promise.resolve();
      },
      new AbortController().signal,
    );

    await operation.done;
    expect(launch).not.toHaveBeenCalled();
    const failedOutcome = facts.find((fact) => fact.kind === 'outcome');
    expect(failedOutcome).toMatchObject({
      kind: 'outcome',
      outcome: 'failed',
      error: { code: 'PROVIDER_UNAVAILABLE' },
    });
  });

  it('rejects start when admission workspace does not match execution workspace', async () => {
    const test = await fixture(true);
    await test.refresh();
    const invocationId = randomUUID();
    expect(() =>
      test.driver.start(
        {
          sessionId: randomUUID(),
          turnId: randomUUID(),
          invocationId,
          request: { requestId: randomUUID(), message: 'Hello' },
          selection: {
            providerId: 'antigravity',
            mode: 'workspace-write',
            providerModeId: 'accept-edits',
            modelId: 'fixture-model',
          },
          executionContext: {
            kind: 'workspace-write',
            workspace: join(test.workspace, '..', 'worktree-a'),
            temporaryRoot: test.workspace,
            workspaceIdentity: 'worktree-a',
            admission: {
              operationId: invocationId,
              scope: 'project',
              workspace: join(test.workspace, '..', 'worktree-b'),
            },
          },
          providerContext: {
            nativeSessionId: randomUUID(),
            resume: false,
            scope: test.driver.contextScope!(),
          },
          beforeDispatch: () => Promise.resolve(),
        },
        () => Promise.resolve(),
        new AbortController().signal,
      ),
    ).toThrow(expect.objectContaining({ code: 'CAPABILITY_UNSUPPORTED' }));
  });
});
