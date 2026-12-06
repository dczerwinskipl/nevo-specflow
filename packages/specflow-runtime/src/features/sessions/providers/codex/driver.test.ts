import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { SessionError } from '../../errors';
import { createCodexDriver } from './driver';
import { codexArguments } from './installation';
import { ProviderUnavailableError } from '../unavailable';
import type { launchOwnedProcess } from '../process';
import * as operationModule from './operation';

function fixture(options: { write?: boolean; managed?: boolean; modes?: string[] } = {}) {
  let fingerprint = 'a'.repeat(64);
  const installation = () => ({
    executable: resolve('codex.exe'),
    home: resolve('private-native-home'),
    accountScope: 'account-scope',
    authenticationFingerprint: 'synthetic-login',
    secrets: [],
    environment: { values: {}, sources: {} },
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
    Promise.resolve([
      {
        windowId: 'synthetic-window',
        scope: 'account' as const,
        unit: 'percent' as const,
        used: '25',
      },
    ]),
  );
  const driver = createCodexDriver(
    {
      workspace: resolve('workspace'),
      temporaryRoot: resolve('temporary'),
      homeRoot: resolve('private-native-home'),
      managedWrites: options.managed !== false,
    },
    { inspect, probe, readLimits },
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

    return Promise.resolve([]);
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
  expect(args).toContain('sandbox_workspace_write.network_access=false');
  expect(args).not.toContain('danger-full-access');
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

it('runs in a separate Specification worktree with per-workspace inspection, cwd and arguments', async () => {
  const worktree = resolve('spec-worktree');
  let capturedOperationOptions:
    Parameters<typeof operationModule.createCodexOperation>[3] | undefined;
  const spy = vi
    .spyOn(operationModule, 'createCodexOperation')
    .mockImplementationOnce((_invocation, _emit, _signal, options) => {
      capturedOperationOptions = options;

      return {
        done: Promise.resolve(),
        respond: () => Promise.resolve({ deliveredKeys: [] }),
      };
    });
  try {
    const inspect = vi.fn((_signal: AbortSignal, workspace: string = resolve('workspace')) =>
      Promise.resolve({
        executable: resolve('codex.exe'),
        home: resolve('private-native-home'),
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
    const launch = vi.fn(() =>
      Promise.resolve({
        write: () => Promise.resolve(),
        lines: async function* () {
          // empty
        },
        dispose: () => Promise.resolve({ process: { state: 'stopped' as const } }),
      } as unknown as Awaited<ReturnType<typeof launchOwnedProcess>>),
    );
    const driver = createCodexDriver(
      {
        workspace: resolve('workspace'),
        temporaryRoot: resolve('temporary'),
        homeRoot: resolve('private-native-home'),
        managedWrites: true,
      },
      { inspect, probe, launch },
    );

    expect(driver.supportsSessionWorkspaces).toBe(true);
    await driver.refresh!(signal());

    const invocationId = randomUUID();
    driver.start(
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
          scope: driver.contextScope!(),
        },
        beforeDispatch: () => Promise.resolve(),
      },
      () => Promise.resolve(),
      signal(),
    );

    expect(capturedOperationOptions?.workspace).toBe(worktree);
    await capturedOperationOptions!.launch(signal());
    expect(inspect).toHaveBeenCalledWith(expect.any(AbortSignal), worktree);
    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: worktree,
        args: codexArguments(worktree, false, {
          providerId: 'codex',
          mode: 'workspace-write',
          providerModeId: 'default',
          modelId: 'native-model',
          effort: 'low',
        }),
      }),
    );
    await capturedOperationOptions!.beforeInput!(signal());
    expect(inspect).toHaveBeenLastCalledWith(expect.any(AbortSignal), worktree);
  } finally {
    spy.mockRestore();
  }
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
