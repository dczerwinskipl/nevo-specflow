import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DriverFact } from '../../persistence/protocol';
import { SessionError } from '../../errors';
import { createCodexDriver } from './driver';
import { codexArguments, disabledCodexFeatures } from './installation';
import { ProviderUnavailableError } from '../unavailable';
import { webContentRule } from '../../web-access/rule';
import type { launchOwnedProcess } from '../process';

function fixture(
  options: {
    write?: boolean;
    managed?: boolean;
    modes?: string[];
    defaultModeId?: string;
    launch?: typeof launchOwnedProcess;
    temporaryRoot?: string;
    /** The `PATH` of the installation's environment; none by default. */
    path?: string;
  } = {},
) {
  let fingerprint = 'a'.repeat(64);
  const values: Record<string, string> = options.path === undefined ? {} : { PATH: options.path };
  const installation = () => ({
    executable: resolve('codex.exe'),
    home: resolve('private-native-home'),
    accountScope: 'account-scope',
    authenticationFingerprint: 'synthetic-login',
    secrets: [],
    environment: { values, sources: {} },
    sha256: fingerprint,
    fingerprint,
    version: '9.0.0',
    platform: 'win32' as const,
    architecture: 'x64' as const,
  });
  const inspect = vi.fn(() => Promise.resolve(installation()));
  const probe = vi.fn(() =>
    Promise.resolve({
      models: [{ modelId: 'native-model', title: 'Native', efforts: ['low'] }],
      modes: options.modes ?? ['default', 'plan'],
      boundary: { readOnly: true, write: options.write !== false },
    }),
  );
  const readLimits = vi.fn(() =>
    Promise.resolve({
      windows: [
        {
          windowId: 'synthetic-window',
          scope: 'account' as const,
          unit: 'percent' as const,
          used: '25',
        },
      ],
    }),
  );
  const driver = createCodexDriver(
    {
      workspace: resolve('workspace'),
      temporaryRoot: options.temporaryRoot ?? resolve('temporary'),
      homeRoot: resolve('private-native-home'),
      managedWrites: options.managed !== false,
      ...(options.defaultModeId ? { defaultModeId: options.defaultModeId } : {}),
    },
    { inspect, probe, readLimits, ...(options.launch ? { launch: options.launch } : {}) },
  );

  return {
    driver,
    probe,
    inspect,
    readLimits,
    update() {
      fingerprint = 'b'.repeat(64);
    },
  };
}

const signal = () => new AbortController().signal;
it('refreshes only read-only limits under the exact inspected account and credential generation', async () => {
  const f = fixture();
  const telemetry = f.driver.telemetry!;
  const binding = await telemetry.binding(signal());
  expect(binding).toEqual({
    accountScope: 'account-scope',
    credentialGeneration: 'synthetic-login',
  });
  expect(await telemetry.refresh({ groups: ['limits'], binding }, signal())).toEqual([
    {
      kind: 'measurement',
      metric: 'limits',
      sampleId: 'codex-account-limits',
      value: {
        windows: [{ windowId: 'synthetic-window', scope: 'account', unit: 'percent', used: '25' }],
      },
    },
  ]);
  expect(f.probe).not.toHaveBeenCalled();
  await expect(telemetry.refresh({ groups: ['context'], binding }, signal())).rejects.toMatchObject(
    { code: 'CAPABILITY_UNSUPPORTED' },
  );
  await expect(
    telemetry.refresh(
      { groups: ['limits'], binding: { ...binding, credentialGeneration: 'old-login' } },
      signal(),
    ),
  ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  expect(f.readLimits).toHaveBeenCalledOnce();
});

it('discards a late account observation when the installation changes during the read', async () => {
  const f = fixture();
  const telemetry = f.driver.telemetry!;
  const binding = await telemetry.binding(signal());
  f.readLimits.mockImplementationOnce(() => {
    f.update();

    return Promise.resolve({ windows: [] });
  });
  await expect(telemetry.refresh({ groups: ['limits'], binding }, signal())).rejects.toMatchObject({
    code: 'PROVIDER_UNAVAILABLE',
  });
});

it('admits an unpinned future version provisionally with native Agent as its default', async () => {
  const f = fixture();
  const descriptor = await f.driver.refresh!(signal());
  expect(descriptor).toMatchObject({
    readiness: 'ready',
    defaultModeId: 'default',
    compatibility: { classification: 'provisional', version: '9.0.0' },
  });
  expect(descriptor.providerModes).toContainEqual({
    modeId: 'default',
    nativeMode: 'default',
    title: 'Agent',
    mode: 'workspace-write',
    compatibility: 'provisional',
    readiness: 'ready',
  });
  await f.driver.validate({
    providerId: 'codex',
    mode: 'workspace-write',
    modelId: 'native-model',
    effort: 'low',
  });
  expect(f.driver.contextScope!()).toBe('account-scope');
  expect(JSON.stringify(f.driver.describe())).not.toContain('private-native-home');
  expect(f.probe).toHaveBeenCalledOnce();
  f.update();
  await f.driver.validate({ providerId: 'codex', mode: 'workspace-write' });
  expect(f.probe).toHaveBeenCalledTimes(2);
});

it('keeps Codex full access opt-in on Windows when its native mode is verified', async () => {
  const f = fixture({ modes: ['default', 'unrestricted', 'plan'] });
  const descriptor = await f.driver.refresh!(signal());
  expect(descriptor.defaultModeId).toBe('default');

  const optIn = fixture({
    modes: ['default', 'unrestricted', 'plan'],
    defaultModeId: 'unrestricted',
  });
  expect((await optIn.driver.refresh!(signal())).defaultModeId).toBe('unrestricted');
});
it('lists a missing CLI as not found with the places discovery checked', async () => {
  const f = fixture();
  const checkedLocations = [
    { source: 'path' as const, path: 'codex.exe, codex.cmd, codex.bat' },
    {
      source: 'discovered' as const,
      path: 'C:\\Users\\dev\\AppData\\Local\\OpenAI\\Codex\\bin\\*\\codex.exe',
      location: 'codex-desktop-app' as const,
    },
  ];
  f.inspect.mockRejectedValue(
    new ProviderUnavailableError('EXECUTABLE_NOT_FOUND', 'No Codex CLI was found.', {
      checkedLocations,
    }),
  );

  expect(await f.driver.refresh!(signal())).toMatchObject({
    readiness: 'unavailable',
    reasonCode: 'EXECUTABLE_NOT_FOUND',
    reason: 'No Codex CLI was found.',
    checkedLocations,
    signInCommand: 'codex login',
  });
});
it('keeps an unverifiable probe settlement as its own reason', async () => {
  const f = fixture();
  f.probe.mockRejectedValue(
    new ProviderUnavailableError('PROCESS_SETTLEMENT_UNVERIFIED', 'Settlement is unknown.'),
  );

  expect(await f.driver.refresh!(signal())).toMatchObject({
    readiness: 'unavailable',
    reasonCode: 'PROCESS_SETTLEMENT_UNVERIFIED',
  });
});
it.each([{ write: false }, { managed: false }, { modes: ['plan'] }])(
  'refuses an unavailable writer without substituting Plan: %j',
  async (options) => {
    const f = fixture(options);
    await expect(
      f.driver.validate({ providerId: 'codex', mode: 'workspace-write' }),
    ).rejects.toMatchObject({ code: 'CAPABILITY_UNSUPPORTED' });
    await expect(
      f.driver.validate({ providerId: 'codex', mode: 'read-only', providerModeId: 'plan' }),
    ).resolves.toBeUndefined();
  },
);
it('revalidates model/effort and never invents a model for an effort-only override', async () => {
  const f = fixture();
  await expect(
    f.driver.validate({ providerId: 'codex', mode: 'workspace-write', effort: 'low' }),
  ).rejects.toMatchObject({ code: 'MODEL_UNSUPPORTED' });
  await expect(
    f.driver.validate({
      providerId: 'codex',
      mode: 'workspace-write',
      modelId: 'native-model',
      effort: 'unknown',
    }),
  ).rejects.toMatchObject({ code: 'CAPABILITY_UNSUPPORTED' });
  f.inspect.mockRejectedValue(
    new SessionError('PROVIDER_AUTH_REQUIRED', 'External CLI login must be renewed.'),
  );
  expect(await f.driver.refresh!(signal())).toMatchObject({
    readiness: 'authenticationRequired',
    models: [],
  });
});
it('keeps native execution restrictions and dotted Windows paths as literal arguments', () => {
  const workspace = 'C:\\repo.with.dots\\.nevo\\workspace';
  const args = codexArguments(workspace, false, { providerId: 'codex', mode: 'workspace-write' });
  expect(args).toContain('projects={' + JSON.stringify(workspace) + '={trust_level="untrusted"}}');
  expect(args).toContain('windows.sandbox="unelevated"');
  expect(args).toContain('skills.bundled.enabled=false');
  expect(args).toContain('mcp_servers={}');
  expect(args).toContain('sandbox_workspace_write.network_access=false');
  expect(args).not.toContain('danger-full-access');
});

it.each(['read-only', 'workspace-write', 'unrestricted'] as const)(
  'has the web in %s only in a Turn that may use it, and commands get no network by it',
  (mode) => {
    const args = (web?: boolean) =>
      codexArguments('C:\\repo', false, { providerId: 'codex', mode }, undefined, web);
    const others = (web?: boolean) => args(web).filter((arg) => !arg.startsWith('web_search='));

    expect(args(true)).toContain('web_search="live"');
    expect(args(false)).toContain('web_search="disabled"');
    expect(args()).toContain('web_search="disabled"');
    expect(others(true)).toEqual(others(false));
  },
);

it('gives the process of a Turn its artifact tools, and their token to nothing it runs', async () => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'nevo-codex-driver-'));
  const launch = vi.fn<typeof launchOwnedProcess>(() => Promise.reject(new Error('Not started.')));
  const f = fixture({ launch, temporaryRoot });
  const operation = f.driver.start(
    {
      sessionId: randomUUID(),
      turnId: randomUUID(),
      invocationId: randomUUID(),
      request: { requestId: randomUUID(), message: 'Hello' },
      selection: { providerId: 'codex', mode: 'read-only', providerModeId: 'plan' },
      executionContext: { kind: 'read-only', workspace: resolve('workspace'), temporaryRoot },
      providerContext: { nativeSessionId: 'reservation', resume: false, scope: 'account-scope' },
      beforeDispatch: () => Promise.resolve(),
      artifacts: { publish: vi.fn(), list: vi.fn(), read: vi.fn(), view: vi.fn() },
    },
    () => Promise.resolve(),
    signal(),
  );
  await operation.done;
  await rm(temporaryRoot, { recursive: true, force: true });
  const { args, environment, secrets } = launch.mock.calls[0]![0];
  expect(args).toContainEqual(
    expect.stringMatching(/^mcp_servers=\{"specflow-artifacts"=\{url="http:[^{}]+\}\}$/),
  );
  expect(args).toContain('shell_environment_policy.exclude=["NEVO_ARTIFACTS_TOKEN"]');
  const token = environment.values.NEVO_ARTIFACTS_TOKEN;
  expect(token).toBeTruthy();
  expect(secrets).toContain(token);
  expect(args.join()).not.toContain(token);
  expect(args).toContain('web_search="live"');
});

it('maps unrestricted mode to danger-full-access and approval never without mutating workspace-write', () => {
  const workspace = 'C:\\repo.with.dots\\.nevo\\workspace';
  const unrestrictedArgs = codexArguments(workspace, false, {
    providerId: 'codex',
    mode: 'unrestricted',
  });
  expect(unrestrictedArgs).toContain('sandbox_mode="danger-full-access"');
  expect(unrestrictedArgs).toContain('approval_policy="never"');
  expect(unrestrictedArgs).not.toContain('windows.sandbox="unelevated"');
  expect(unrestrictedArgs).not.toContain('allow_login_shell=false');

  const writeArgs = codexArguments(workspace, false, {
    providerId: 'codex',
    mode: 'workspace-write',
  });
  expect(writeArgs).toContain('sandbox_mode="workspace-write"');
  expect(writeArgs).toContain('approval_policy="on-request"');
  // A command SpecFlow approves outside the sandbox starts without the user's shell profile.
  expect(writeArgs).toContain('allow_login_shell=false');
});

it('reads automatic account limits with the checked installation, without inspecting it', async () => {
  const f = fixture();
  const telemetry = f.driver.telemetry!;
  expect(telemetry.checkedBinding!()).toBeUndefined();
  await f.driver.refresh!(signal());
  const binding = telemetry.checkedBinding!()!;
  expect(binding).toEqual({
    accountScope: 'account-scope',
    credentialGeneration: 'synthetic-login',
  });
  const inspections = f.inspect.mock.calls.length;
  await expect(telemetry.readLimits!(binding, signal())).resolves.toHaveLength(1);
  expect(f.inspect.mock.calls.length).toBe(inspections);
  expect(f.readLimits).toHaveBeenCalledWith(
    expect.objectContaining({
      home: resolve('private-native-home'),
      accountScope: 'account-scope',
    }),
  );
  await expect(
    telemetry.readLimits!({ ...binding, accountScope: 'other' }, signal()),
  ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
});

function worktreeCodexFixture(options: {
  worktree: string;
  reportedCwd?: string;
  reportedWritableRoots?: string[];
  /** The process writes this to its error output and ends without finishing the Turn. */
  dyingWords?: string;
  logStop?: (reason: string, stderr?: string) => void;
  logErrorOutput?: boolean;
}) {
  const mainWorkspace = resolve('workspace');
  const home = resolve('private-native-home');
  const sent: { id?: number | string; method?: string; params?: Record<string, unknown> }[] = [];
  const inspect = vi.fn((_signal: AbortSignal, workspace: string = mainWorkspace) =>
    Promise.resolve({
      executable: resolve('codex.exe'),
      home,
      accountScope: 'account-scope',
      authenticationFingerprint: 'synthetic-login',
      secrets: [],
      environment: { values: {}, sources: {} },
      sha256: 'a'.repeat(64),
      fingerprint: 'fp:' + resolve(workspace),
      version: '9.0.0',
      platform: 'win32' as const,
      architecture: 'x64' as const,
    }),
  );
  const probe = vi.fn(() =>
    Promise.resolve({
      models: [{ modelId: 'native-model', title: 'Native', efforts: ['low'] }],
      modes: ['default', 'plan'],
      boundary: { readOnly: true, write: true },
    }),
  );
  const launch = vi.fn((launchOptions: Parameters<typeof launchOwnedProcess>[0]) => {
    const incoming: string[] = [];
    let ended = false;
    let wake: (() => void) | undefined;
    const push = (frame: unknown) => {
      incoming.push(JSON.stringify(frame));
      wake?.();
    };

    const threadResponse = {
      model: 'native-model',
      cwd: options.reportedCwd ?? options.worktree,
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user',
      sandbox: {
        type: 'workspaceWrite',
        networkAccess: false,
        writableRoots: options.reportedWritableRoots ?? [options.worktree],
        excludeTmpdirEnvVar: true,
        excludeSlashTmp: true,
      },
      thread: { id: 'worktree-thread', ephemeral: false, turns: [] },
    };

    return Promise.resolve({
      write(line: string) {
        const frame = JSON.parse(line) as (typeof sent)[number];
        sent.push(frame);
        if (frame.id !== undefined && frame.method) {
          const responses: Record<string, unknown> = {
            initialize: { userAgent: 'controlled-codex', codexHome: home },
            'configRequirements/read': { requirements: null },
            'experimentalFeature/list': {
              data: [
                ...disabledCodexFeatures.map((name) => ({ name, enabled: false })),
                { name: 'code_mode_host', enabled: true },
              ],
            },
            'config/read': { layers: [] },
            'mcpServerStatus/list': { data: [] },
            'account/read': { account: { type: 'chatgpt' } },
            'model/list': {
              data: [
                {
                  model: 'native-model',
                  displayName: 'Native',
                  supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
                },
              ],
            },
            'thread/start': threadResponse,
            'thread/resume': threadResponse,
            'turn/start': { turn: { id: 'native-turn', status: 'inProgress' } },
          };
          if (!(frame.method in responses)) {
            throw new Error('Unexpected RPC: ' + frame.method);
          }

          push({ id: frame.id, result: responses[frame.method] });
          if (frame.method === 'turn/start') {
            push({
              method: 'turn/started',
              params: {
                threadId: 'worktree-thread',
                turn: { id: 'native-turn', status: 'inProgress' },
              },
            });
            if (options.dyingWords) {
              const capture = launchOptions.diagnostics!.open(launchOptions.invocationId, []);
              capture.write('stderr', Buffer.from(options.dyingWords));
              capture.finish();
            } else {
              push({
                method: 'turn/completed',
                params: {
                  threadId: 'worktree-thread',
                  turn: { id: 'native-turn', status: 'completed' },
                },
              });
            }

            ended = true;
            wake?.();
          }
        }

        return Promise.resolve();
      },
      async *lines() {
        while (!ended || incoming.length) {
          if (incoming.length) {
            yield incoming.shift()!;
          } else {
            await new Promise<void>((resolveWait) => {
              wake = resolveWait;
            });
          }
        }
      },
      async dispose() {
        ended = true;
        wake?.();
        const cleanup = await launchOptions.scope.close();

        return { process: { state: 'stopped' as const, reason: 'group-exited' as const }, cleanup };
      },
    } as unknown as Awaited<ReturnType<typeof launchOwnedProcess>>);
  });

  const driver = createCodexDriver(
    {
      workspace: mainWorkspace,
      temporaryRoot: resolve('temporary'),
      homeRoot: home,
      managedWrites: true,
      ...(options.logStop ? { logStop: options.logStop } : {}),
      ...(options.logErrorOutput ? { logErrorOutput: true } : {}),
    },
    { inspect, probe, launch },
  );

  return { driver, inspect, launch, sent };
}

it('runs thread/start and thread/resume in a separate Specification worktree with full protocol verification', async () => {
  const worktree = resolve('spec-worktree');
  const f = worktreeCodexFixture({ worktree });
  expect(f.driver.supportsSessionWorkspaces).toBe(true);
  await f.driver.refresh!(signal());

  const runTurn = async (resume: boolean) => {
    const invocationId = randomUUID();
    const facts: DriverFact[] = [];
    const beforeDispatch = vi.fn(() => Promise.resolve());
    const operation = f.driver.start(
      {
        sessionId: randomUUID(),
        turnId: randomUUID(),
        invocationId,
        request: { requestId: randomUUID(), message: resume ? 'Continue' : 'Review worktree' },
        selection: {
          providerId: 'codex',
          mode: 'workspace-write',
          providerModeId: 'default',
          modelId: 'native-model',
          effort: 'low',
        },
        executionContext: {
          kind: 'workspace-write',
          workspace: worktree,
          temporaryRoot: resolve('temporary'),
          workspaceIdentity: 'worktree-id',
          specId: 'S1',
          admission: { operationId: invocationId, scope: 'project', workspace: worktree },
        },
        providerContext: {
          nativeSessionId: resume ? 'worktree-thread' : randomUUID(),
          resume,
          scope: f.driver.contextScope!(),
        },
        beforeDispatch,
      },
      (fact) => {
        facts.push(fact);

        return Promise.resolve();
      },
      signal(),
    );

    await operation.done;
    const settlement = await operation.settlement;

    return { facts, beforeDispatch, settlement };
  };

  const first = await runTurn(false);
  expect(first.beforeDispatch).toHaveBeenCalledOnce();
  expect(first.settlement).toMatchObject({ process: 'stopped', source: 'native-result' });
  expect(first.facts).toContainEqual({ kind: 'correlation', providerSessionId: 'worktree-thread' });
  expect(first.facts.find((fact) => fact.kind === 'outcome')).toMatchObject({
    kind: 'outcome',
    outcome: 'completed',
  });
  expect(f.inspect).toHaveBeenCalledWith(expect.any(AbortSignal), worktree);
  expect(f.launch).toHaveBeenCalledWith(
    expect.objectContaining({
      cwd: worktree,
      args: codexArguments(
        worktree,
        false,
        {
          providerId: 'codex',
          mode: 'workspace-write',
          providerModeId: 'default',
          modelId: 'native-model',
          effort: 'low',
        },
        undefined,
        true,
      ),
    }),
  );
  const threadStart = f.sent.find((frame) => frame.method === 'thread/start');
  expect(threadStart?.params).toMatchObject({
    cwd: worktree,
    developerInstructions: webContentRule,
  });
  const turnStart = f.sent.find((frame) => frame.method === 'turn/start');
  expect(turnStart?.params).toMatchObject({ cwd: worktree });

  const resumed = await runTurn(true);
  expect(resumed.beforeDispatch).toHaveBeenCalledOnce();
  expect(resumed.facts.find((fact) => fact.kind === 'outcome')).toMatchObject({
    kind: 'outcome',
    outcome: 'completed',
  });
  const threadResume = f.sent.find((frame) => frame.method === 'thread/resume');
  expect(threadResume?.params).toMatchObject({
    threadId: 'worktree-thread',
    cwd: worktree,
    developerInstructions: webContentRule,
  });
});

it.each([
  ['only the reason by default', false, undefined],
  ['the end of the error output when asked to', true, 'thread panicked\n'],
])('logs %s when Codex ends without finishing the Turn', async (_label, logErrorOutput, logged) => {
  const worktree = resolve('spec-worktree');
  const logStop = vi.fn();
  const f = worktreeCodexFixture({
    worktree,
    dyingWords: 'thread panicked\n',
    logStop,
    logErrorOutput,
  });
  await f.driver.refresh!(signal());
  const invocationId = randomUUID();
  const operation = f.driver.start(
    {
      sessionId: randomUUID(),
      turnId: randomUUID(),
      invocationId,
      request: { requestId: randomUUID(), message: 'Review worktree' },
      selection: {
        providerId: 'codex',
        mode: 'workspace-write',
        providerModeId: 'default',
        modelId: 'native-model',
        effort: 'low',
      },
      executionContext: {
        kind: 'workspace-write',
        workspace: worktree,
        temporaryRoot: resolve('temporary'),
        workspaceIdentity: 'worktree-id',
        specId: 'S1',
        admission: { operationId: invocationId, scope: 'project', workspace: worktree },
      },
      providerContext: {
        nativeSessionId: randomUUID(),
        resume: false,
        scope: f.driver.contextScope!(),
      },
      beforeDispatch: () => Promise.resolve(),
    },
    () => Promise.resolve(),
    signal(),
  );

  await operation.done.catch(() => undefined);
  await operation.settlement;
  expect(logStop).toHaveBeenCalledExactlyOnceWith(expect.any(String), logged);
});

it.each([
  ['mismatched cwd', { reportedCwd: resolve('workspace') }],
  ['foreign writableRoots', { reportedWritableRoots: [resolve('other-worktree')] }],
])('rejects Codex in a separate worktree when native thread reports %s', async (_label, extra) => {
  const worktree = resolve('spec-worktree');
  const f = worktreeCodexFixture({ worktree, ...extra });
  await f.driver.refresh!(signal());

  const invocationId = randomUUID();
  const facts: DriverFact[] = [];
  const beforeDispatch = vi.fn(() => Promise.resolve());
  const operation = f.driver.start(
    {
      sessionId: randomUUID(),
      turnId: randomUUID(),
      invocationId,
      request: { requestId: randomUUID(), message: 'Review worktree' },
      selection: {
        providerId: 'codex',
        mode: 'workspace-write',
        providerModeId: 'default',
        modelId: 'native-model',
        effort: 'low',
      },
      executionContext: {
        kind: 'workspace-write',
        workspace: worktree,
        temporaryRoot: resolve('temporary'),
        workspaceIdentity: 'worktree-id',
        specId: 'S1',
        admission: { operationId: invocationId, scope: 'project', workspace: worktree },
      },
      providerContext: {
        nativeSessionId: randomUUID(),
        resume: false,
        scope: f.driver.contextScope!(),
      },
      beforeDispatch,
    },
    (fact) => {
      facts.push(fact);

      return Promise.resolve();
    },
    signal(),
  );

  await operation.done;
  expect(beforeDispatch).not.toHaveBeenCalled();
  expect(f.sent.some((frame) => frame.method === 'turn/start')).toBe(false);
  const failed = facts.find((fact) => fact.kind === 'outcome');
  expect(failed).toMatchObject({ kind: 'outcome', outcome: 'failed' });
});

it('rejects Codex start when admission workspace does not match execution workspace', async () => {
  const f = fixture();
  await f.driver.refresh!(signal());
  const invocationId = randomUUID();
  expect(() =>
    f.driver.start(
      {
        sessionId: randomUUID(),
        turnId: randomUUID(),
        invocationId,
        request: { requestId: randomUUID(), message: 'Hello' },
        selection: { providerId: 'codex', mode: 'workspace-write', providerModeId: 'default' },
        executionContext: {
          kind: 'workspace-write',
          workspace: resolve('worktree-a'),
          temporaryRoot: resolve('temporary'),
          workspaceIdentity: 'worktree-a',
          admission: {
            operationId: invocationId,
            scope: 'project',
            workspace: resolve('worktree-b'),
          },
        },
        providerContext: {
          nativeSessionId: randomUUID(),
          resume: false,
          scope: f.driver.contextScope!(),
        },
        beforeDispatch: () => Promise.resolve(),
      },
      () => Promise.resolve(),
      signal(),
    ),
  ).toThrow(expect.objectContaining({ code: 'CAPABILITY_UNSUPPORTED' }));
});

it('refuses, before the start, an agent that could not hand over its work from the sandbox', async () => {
  // This installation's environment has no PATH, so no product CLI and no PowerShell.
  const f = fixture({ modes: ['default', 'unrestricted', 'plan'] });
  const sandboxed = { providerId: 'codex', mode: 'workspace-write' } as const;
  await expect(
    f.driver.validate(sandboxed, signal(), { productCommandsIn: resolve('worktree') }),
  ).rejects.toMatchObject({
    code: 'PROVIDER_UNAVAILABLE',
    message: expect.stringContaining('Codex cannot hand over its work in this work mode') as string,
  });
  // A Session without the product commands, and a mode without a sandbox, start as before.
  await f.driver.validate(sandboxed, signal());
  await f.driver.validate({ providerId: 'codex', mode: 'unrestricted' }, signal(), {
    productCommandsIn: resolve('worktree'),
  });
});

it.runIf(process.platform === 'win32')(
  'judges the product CLI before the start for the checkout of the Turn',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'codex-validate-'));
    try {
      // `pnpm exec` puts the programs of the Runtime's own checkout on PATH.
      const main = join(directory, 'main');
      const bin = join(main, 'node_modules', '.bin');
      const worktree = join(directory, 'worktree');
      await mkdir(bin, { recursive: true });
      await mkdir(worktree);
      await writeFile(join(bin, 'nevo-specflow.ps1'), '');
      await writeFile(join(bin, 'powershell.exe'), '');
      const { driver } = fixture({ path: bin });
      const sandboxed = { providerId: 'codex', mode: 'workspace-write' } as const;

      await driver.validate(sandboxed, signal(), { productCommandsIn: worktree });
      await expect(
        driver.validate(sandboxed, signal(), { productCommandsIn: main }),
      ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
