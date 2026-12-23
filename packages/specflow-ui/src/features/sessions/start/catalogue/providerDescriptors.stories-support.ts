import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { providerDescriptor } from './startCatalogue.stories-support';

type NativeMode = NonNullable<ProviderDescriptor['providerModes']>[number];

const nativeMode = (
  modeId: string,
  title: string,
  overrides: Partial<NativeMode> = {},
): NativeMode => ({
  modeId,
  title,
  nativeMode: modeId,
  mode: modeId === 'plan' ? 'read-only' : 'workspace-write',
  readiness: 'ready',
  authorized: true,
  ...overrides,
});

const claudeEfforts = ['low', 'medium', 'high', 'xhigh', 'max'];
const claudeModel = (modelId: string, title: string, resolvedModelId?: string) => ({
  modelId,
  title,
  efforts: claudeEfforts,
  ...(resolvedModelId ? { resolvedModelId } : {}),
});
const claudeModels: ProviderDescriptor['models'] = [
  claudeModel('default', 'Default (recommended)', 'claude-opus-5-6'),
  claudeModel('opus', 'Opus 5.6', 'claude-opus-5-6'),
  claudeModel('fable', 'Fable 5.2', 'claude-fable-5-2'),
  claudeModel('sonnet', 'Sonnet 5.6', 'claude-sonnet-5-6'),
  claudeModel('haiku', 'Haiku 5.5', 'claude-haiku-5-5'),
  claudeModel('claude-opus-5-5', 'Opus 5.5'),
  claudeModel('claude-sonnet-5-5', 'Sonnet 5.5'),
  { modelId: 'claude-haiku-4-5-20251001', title: 'Haiku 4.5', efforts: [] },
];

/**
 * Claude as its CLI reports it (2.1.355, the current models): the first is the CLI's own default,
 * every model but Haiku 4.5 has efforts, and Haiku 4.5 does not run in Auto. The model lists of the
 * three agents are the CLIs' own; the adapters pass them on unchanged.
 */
export const claudeDescriptor = providerDescriptor({
  providerId: 'claude',
  title: 'Claude',
  models: claudeModels,
  modes: ['read-only', 'workspace-write', 'unrestricted'],
  providerModes: [
    nativeMode('auto', 'Auto', {
      modelIds: claudeModels.filter((model) => model.efforts.length > 0).map((m) => m.modelId),
    }),
    nativeMode('acceptEdits', 'Accept edits'),
    nativeMode('manual', 'Manual'),
    nativeMode('dontAsk', "Don't ask"),
    nativeMode('bypassPermissions', 'Bypass permissions', { mode: 'unrestricted' }),
    nativeMode('plan', 'Plan'),
  ],
});

const codexEfforts = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Codex as its app server lists it (0.167.0): efforts on every model, one more on the larger ones. */
export const codexDescriptor = providerDescriptor({
  providerId: 'codex',
  title: 'Codex',
  models: [
    { modelId: 'gpt-6.3-astra', title: 'GPT-6.3-Astra', efforts: [...codexEfforts, 'ultra'] },
    { modelId: 'gpt-6.2-astra', title: 'GPT-6.2-Astra', efforts: [...codexEfforts, 'ultra'] },
    { modelId: 'gpt-6.2-sol', title: 'GPT-6.2-Sol', efforts: [...codexEfforts, 'ultra'] },
    { modelId: 'gpt-6.1-terra', title: 'GPT-6.1 Terra', efforts: [...codexEfforts, 'ultra'] },
    { modelId: 'gpt-6.1-sol', title: 'GPT-6.1-Sol', efforts: [...codexEfforts, 'ultra'] },
    { modelId: 'gpt-6-astra', title: 'GPT-6-Astra', efforts: [...codexEfforts, 'ultra'] },
    { modelId: 'gpt-6-sol', title: 'GPT-6-Sol', efforts: [...codexEfforts, 'ultra'] },
    { modelId: 'gpt-6-luna', title: 'GPT-6-Luna', efforts: codexEfforts },
    { modelId: 'gpt-5.6-luna', title: 'GPT-5.6-Luna', efforts: codexEfforts },
  ],
  modes: ['read-only', 'workspace-write', 'unrestricted'],
  defaultModeId: 'default',
  providerModes: [
    nativeMode('default', 'Agent'),
    nativeMode('unrestricted', 'Full access', { mode: 'unrestricted' }),
    nativeMode('plan', 'Plan'),
  ],
  executable: {
    path: 'C:\\Users\\dev\\AppData\\Local\\OpenAI\\Codex\\bin\\5449c1f0f26f1f98\\codex.exe',
    source: 'discovered',
    location: 'codex-desktop-app',
    version: '0.167.0',
  },
});

/**
 * Antigravity as `agy models` lists it (1.5.31). The effort is part of the model ("Gemini Neon
 * (High)"), so the adapter reports no efforts and there is no Effort setting.
 */
export const antigravityDescriptor = providerDescriptor({
  providerId: 'antigravity',
  title: 'Antigravity',
  models: [
    ['gemini-4-neon-high', 'Gemini Neon (High)'],
    ['gemini-4-neon-xhigh', 'Gemini Neon (XHigh)'],
    ['gemini-4-neon-medium', 'Gemini Neon (Medium)'],
    ['gemini-4-neon-low', 'Gemini Neon (Low)'],
    ['gemini-4-carbon-medium', 'Gemini Carbon (Medium)'],
    ['gemini-4-carbon-high', 'Gemini Carbon (High)'],
    ['gemini-4-carbon-low', 'Gemini Carbon (Low)'],
    ['gemini-helium-high', 'Gemini Helium (High)'],
    ['gemini-helium-xhigh', 'Gemini Helium (XHigh)'],
    ['gemini-helium-medium', 'Gemini Helium (Medium)'],
    ['gemini-helium-low', 'Gemini Helium (Low)'],
    ['gemini-4-hydrogen-high', 'Gemini Hydrogen (High)'],
    ['gemini-4-hydrogen-xhigh', 'Gemini Hydrogen (XHigh)'],
    ['gemini-4-hydrogen-medium', 'Gemini Hydrogen (Medium)'],
    ['gemini-4-hydrogen-low', 'Gemini Hydrogen (Low)'],
    ['gemini-pro-orchestrator-neon', 'Orchestrator (Neon)'],
    ['gemini-pro-orchestrator', 'Orchestrator (Carbon)'],
    ['claude-opus-5-5-low', 'Claude Opus 5.5 (Low)'],
    ['claude-opus-5-5-medium', 'Claude Opus 5.5 (Medium)'],
    ['claude-opus-5-5-high', 'Claude Opus 5.5 (High)'],
    ['claude-sonnet-5-5-low', 'Claude Sonnet 5.5 (Low)'],
    ['claude-sonnet-5-5-medium', 'Claude Sonnet 5.5 (Medium)'],
    ['claude-sonnet-5-5-high', 'Claude Sonnet 5.5 (High)'],
  ].map(([modelId, title]) => ({ modelId: modelId!, title: title!, efforts: [] })),
  modes: ['workspace-write', 'unrestricted'],
  defaultModeId: 'accept-edits',
  providerModes: [
    nativeMode('accept-edits', 'Agent'),
    nativeMode('unrestricted', 'Unrestricted (local host)', { mode: 'unrestricted' }),
    nativeMode('plan', 'Plan (workspace write)', { mode: 'workspace-write' }),
  ],
});

/** The managed Runtime's catalogue: Claude, Codex and Antigravity, all ready. */
export const managedProviders: ProviderDescriptor[] = [
  claudeDescriptor,
  codexDescriptor,
  antigravityDescriptor,
];

const profile = 'C:\\Users\\dev';
const npmPrefix = profile + '\\AppData\\Roaming\\npm';

/**
 * Codex enabled but not found: discovery looked on PATH, in the Codex desktop app and in the npm
 * global package, as the Runtime reports it (the app is not installed).
 */
export function codexNotFound(): ProviderDescriptor {
  const npm = '\\node_modules\\@openai';
  const binary = '\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe';

  return {
    ...codexDescriptor,
    executable: undefined,
    readiness: 'unavailable',
    reasonCode: 'EXECUTABLE_NOT_FOUND',
    reason: 'No Codex CLI was found on PATH or in its install locations.',
    checkedLocations: [
      { source: 'path', path: 'codex.exe, codex.cmd, codex.bat' },
      {
        source: 'discovered',
        path: profile + '\\AppData\\Local\\OpenAI\\Codex\\bin\\*\\codex.exe',
        location: 'codex-desktop-app',
      },
      {
        source: 'discovered',
        path: npmPrefix + npm + '\\codex\\node_modules\\@openai\\codex-win32-x64' + binary,
        location: 'npm-global-package',
      },
      {
        source: 'discovered',
        path: npmPrefix + npm + '\\codex-win32-x64' + binary,
        location: 'npm-global-package',
      },
      {
        source: 'discovered',
        path: npmPrefix + npm + '\\codex' + binary,
        location: 'npm-global-package',
      },
    ],
  };
}

/** Codex installed through npm, but the package's native executable is missing. */
export function codexLauncherWithoutExecutable(): ProviderDescriptor {
  return {
    ...codexNotFound(),
    reason: `${npmPrefix}\\codex.cmd is the npm launcher of @openai/codex, but the package's native executable is missing.`,
    unresolvedLauncher: { path: npmPrefix + '\\codex.cmd', package: '@openai/codex' },
  };
}

/** Antigravity turned off on this workstation: only a restart sees the configuration change. */
export const antigravityTurnedOff: ProviderDescriptor = {
  ...antigravityDescriptor,
  readiness: 'unavailable',
  reasonCode: 'NOT_ENABLED_ON_WORKSTATION',
  reason: 'Antigravity is turned off on this workstation.',
};

/** Codex's availability check did not finish: undetermined, not unavailable. */
export function codexCheckInterrupted(): ProviderDescriptor {
  return {
    ...codexNotFound(),
    checkedLocations: undefined,
    reasonCode: 'PROCESS_SETTLEMENT_UNVERIFIED',
    reason: 'The availability check process did not exit.',
  };
}

/** Every provider confirmed unavailable: sign-in, CLI not found, turned off. */
export const unavailableProviders: ProviderDescriptor[] = [
  { ...claudeDescriptor, readiness: 'authenticationRequired', signInCommand: 'claude auth login' },
  codexNotFound(),
  antigravityTurnedOff,
];

/** No provider available, and one check gave no result: availability is not determined. */
export const undeterminedProviders: ProviderDescriptor[] = [
  {
    ...claudeDescriptor,
    readiness: 'unavailable',
    reasonCode: 'KNOWN_INCOMPATIBILITY',
    reason: 'Claude Code 3.4.0 is recorded as incompatible.',
    executable: {
      path: 'C:\\Users\\dev\\.local\\bin\\claude.exe',
      source: 'path',
      version: '3.4.0',
    },
  },
  codexCheckInterrupted(),
  {
    ...antigravityDescriptor,
    readiness: 'unavailable',
    reasonCode: 'INSTALLATION_UNAVAILABLE',
    reason: 'Antigravity uses a machine-managed policy.',
  },
];
