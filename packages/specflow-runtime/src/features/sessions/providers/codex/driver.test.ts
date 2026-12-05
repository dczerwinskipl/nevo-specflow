import { expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { SessionError } from '../../errors';
import { createCodexDriver } from './driver';
import { codexArguments } from './installation';
import { ProviderUnavailableError } from '../unavailable';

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
