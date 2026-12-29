import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { resolve } from 'node:path';
import type { Invocation } from '../driver';
import { object, ClaudeProtocolError, shown } from './protocol';
import { partitionAgentPermissionRules } from '@nevo/specflow-contracts/documents';
import { artifactServerName, type ArtifactToolName } from '../../turn-artifacts/tools';
import { claudeArtifactTools, claudeMode, toolsForClaudeMode, type ClaudeMode } from './modes';
import { claudeWebRules, claudeWebTools } from './web';

/**
 * The `--settings` of a Turn. Setting sources are off (`--setting-sources ''`), so no owner or
 * project permission is ever merged. SpecFlow adds no Bash rule of its own: the native permission
 * mode decides each Bash call as it does in Claude Code (`auto`: its classifier; `manual` and
 * `acceptEdits`: its read-only check, else a prompt; `dontAsk`: refused; `plan`: no Bash tool),
 * and only what Claude itself would ask reaches the host. No `Bash(...)` rule is ever forwarded as a
 * native `allow` (Claude matches it as a prefix); an allowlisted product CLI command that Claude
 * asks about is approved by the host instead (see `createClaudeOperation`). Only the scoped
 * read-tool rules of an agent step execution Turn become native `allow` rules.
 *
 * `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR` starts every Bash command in the worktree's root. A
 * permission request does not name the folder, and without the setting an earlier `cd` stays in effect,
 * so the host's approval depends on it.
 */
export function claudeSettings(
  permissions?: { readonly allow: readonly string[] },
  /** The rules of the web tools, in a Turn that has them (`claudeWebRules`). */
  web?: ReturnType<typeof claudeWebRules>,
): string {
  const allow = [
    ...(permissions ? partitionAgentPermissionRules(permissions.allow).accepted : []).filter(
      (rule) => !rule.startsWith('Bash('),
    ),
    ...(web?.allow ?? []),
  ];
  const ask = web?.ask ?? [];

  return JSON.stringify({
    disableAllHooks: true,
    ...(allow.length > 0 ? { permissions: { allow, ...(ask.length > 0 ? { ask } : {}) } } : {}),
    env: { CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1' },
  });
}

export function claudeArguments(
  selection?: Invocation['selection'],
  context?: Invocation['providerContext'],
  permissions?: Invocation['permissions'],
  /** A Turn with an artifact port: its server is the only one, and only its tools are allowed. */
  artifacts: readonly ArtifactToolName[] = [],
  /** Whether the Turn may use the web; a probe and a usage read never do. */
  web = false,
): string[] {
  const mode = claudeMode(selection);

  return [
    '--print',
    '--verbose',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--safe-mode',
    ...(mode.mode === 'unrestricted' ? [] : ['--restricted']),
    '--tools',
    [...toolsForClaudeMode(mode), ...(web ? claudeWebTools : [])].join(','),
    '--permission-mode',
    mode.modeId,
    '--permission-prompts',
    'host',
    '--permission-prompt-tool',
    'stdio',
    '--strict-mcp-config',
    '--mcp-config',
    JSON.stringify({
      mcpServers:
        artifacts.length > 0
          ? { [artifactServerName]: { type: 'sdk', name: artifactServerName } }
          : {},
    }),
    ...(artifacts.length > 0 ? ['--allowedTools', claudeArtifactTools(artifacts).join(',')] : []),
    '--setting-sources',
    '',
    '--settings',
    claudeSettings(permissions, web ? claudeWebRules(mode) : undefined),
    // Each message Claude takes from its input comes back once, with its uuid and `isReplay`: the
    // point an owner message written into a running Turn was read.
    '--replay-user-messages',
    '--disable-slash-commands',
    '--no-chrome',
    ...(context ? [context.resume ? '--resume' : '--session-id', context.nativeSessionId] : []),
    ...(selection?.modelId ? ['--model', selection.modelId] : []),
    ...(selection?.effort ? ['--effort', selection.effort] : []),
  ];
}

/**
 * The models of a native mode. For `auto`, when Claude reports `supportsAutoMode` (2.1.312), only
 * the models it marks: Claude would run any other model in `default` instead, so the choice is
 * refused before dispatch. A Claude that reports the field for no model keeps every model; a
 * fallback there is still refused by its `system/status` frame (`verifyClaudeStatus`).
 */
export function claudeModels(
  payload: Record<string, unknown>,
  modeId?: ClaudeMode['modeId'],
): ProviderDescriptor['models'] {
  if (!Array.isArray(payload.models) || payload.models.length > 64) {
    throw new ClaudeProtocolError();
  }

  const reported = payload.models.some((entry) => 'supportsAutoMode' in object(entry));
  const entries = payload.models.filter(
    (entry) => modeId !== 'auto' || !reported || object(entry).supportsAutoMode === true,
  );
  const models = entries.map((entry) => {
    const model = object(entry);
    if (
      typeof model.value !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/.test(model.value) ||
      typeof model.displayName !== 'string' ||
      !model.displayName ||
      Buffer.byteLength(model.displayName) > 256
    ) {
      throw new ClaudeProtocolError();
    }

    const efforts = model.supportsEffort === true ? model.supportedEffortLevels : [];
    if (
      !Array.isArray(efforts) ||
      efforts.length > 16 ||
      efforts.some(
        (value) => typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value),
      )
    ) {
      throw new ClaudeProtocolError();
    }

    const resolved =
      typeof model.resolvedModel === 'string' &&
      model.resolvedModel !== model.value &&
      /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/.test(model.resolvedModel)
        ? model.resolvedModel
        : undefined;

    return {
      modelId: model.value,
      title: model.displayName,
      efforts: efforts as string[],
      ...(resolved ? { resolvedModelId: resolved } : {}),
    };
  });
  if (new Set(models.map((model) => model.modelId)).size !== models.length) {
    throw new ClaudeProtocolError();
  }

  return models;
}

/**
 * A launch the restricted profile refuses, naming the field that failed. Still a protocol error (the
 * process is stopped and the Turn is lost as rejected); its message becomes the provider's reason.
 */
export class ClaudeRestrictionError extends ClaudeProtocolError {
  constructor(reason: string) {
    super(reason);
    this.name = 'ClaudeRestrictionError';
    this.message = reason;
  }
}

const BUILTIN_PLUGIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * Claude reports the permission mode it applies in `system/status`, also before `system/init`. It
 * falls back silently to another mode (2.1.312: `default` for a model without auto mode); a Turn
 * never runs in a mode other than the admitted one.
 */
export function verifyClaudeStatus(
  frame: Record<string, unknown>,
  selection?: Invocation['selection'],
  version = 'of an unknown version',
) {
  const mode = claudeMode(selection);
  if (frame.permissionMode !== undefined && frame.permissionMode !== mode.nativeMode) {
    throw new ClaudeRestrictionError(
      `Claude ${version} switched to permission mode ${shown(frame.permissionMode)} instead of ${mode.nativeMode}.`,
    );
  }
}

/**
 * Validates `system/init` against the admitted Launch profile and returns the names of loaded
 * built-in plugins. Plugin origin (`path === 'builtin'` and `source === '<name>@builtin'`) is
 * provider-reported metadata from the already-admitted CLI executable, not independent security
 * attestation or OS-level isolation.
 */
export function verifyClaudeInit(
  frame: Record<string, unknown>,
  workspace: string,
  expectedVersion?: string,
  selection?: Invocation['selection'],
  /** The artifact tools the Turn was launched with; no other server is ever accepted. */
  artifacts: readonly ArtifactToolName[] = [],
  /** Whether the web tools were asked for. An account may not have them: a missing one is no error. */
  web = false,
): readonly string[] {
  const mode = claudeMode(selection);
  const requiredTools = [...toolsForClaudeMode(mode), ...claudeArtifactTools(artifacts)];
  const allowedTools = [...requiredTools, ...(web ? claudeWebTools : []), 'EndConversation'];
  const version = claudeVersion(frame) ?? 'of an unknown version';
  if (frame.type !== 'system' || frame.subtype !== 'init') {
    throw new ClaudeRestrictionError(
      `Claude ${version} sent ${shown(frame.type)} output before its system/init frame.`,
    );
  }

  if (expectedVersion !== undefined && claudeVersion(frame) !== expectedVersion) {
    throw new ClaudeRestrictionError(
      `Claude reported version ${version} at init but ${expectedVersion} at initialize.`,
    );
  }

  if (typeof frame.cwd !== 'string' || resolve(frame.cwd) !== resolve(workspace)) {
    throw new ClaudeRestrictionError(
      `Claude ${version} started in another working directory than the Turn's workspace.`,
    );
  }

  if (frame.permissionMode !== mode.nativeMode) {
    throw new ClaudeRestrictionError(
      `Claude ${version} started in permission mode ${shown(frame.permissionMode)} instead of ${mode.nativeMode}.`,
    );
  }

  const tools: unknown[] = Array.isArray(frame.tools) ? frame.tools : [];
  const missing = requiredTools.filter((tool) => !tools.includes(tool));
  const extra = tools.filter((tool) => typeof tool !== 'string' || !allowedTools.includes(tool));
  if (!Array.isArray(frame.tools) || missing.length || extra.length) {
    throw new ClaudeRestrictionError(
      `Claude ${version} reported other tools than the restricted set` +
        (missing.length ? `; missing ${missing.join(', ')}` : '') +
        (extra.length ? `; not allowed ${extra.slice(0, 8).map(shown).join(', ')}` : '') +
        '.',
    );
  }

  if (
    !Array.isArray(frame.mcp_servers) ||
    frame.mcp_servers.length !== (artifacts.length > 0 ? 1 : 0)
  ) {
    throw new ClaudeRestrictionError(
      artifacts.length > 0
        ? `Claude ${version} reported other MCP servers than the one of SpecFlow's artifacts.`
        : `Claude ${version} reported MCP servers, but the restricted profile allows none.`,
    );
  }

  for (const value of frame.mcp_servers as unknown[]) {
    const server = object(value);
    if (
      server.name !== artifactServerName ||
      server.status !== 'connected' ||
      (server.source !== undefined && server.source !== 'sdk')
    ) {
      throw new ClaudeRestrictionError(
        `Claude ${version} did not connect SpecFlow's artifact server as expected (${shown(server.name)}: ${shown(server.status)}).`,
      );
    }
  }

  if (frame.plugins === undefined) {
    return [];
  }

  if (!Array.isArray(frame.plugins)) {
    throw new ClaudeRestrictionError(`Claude ${version} reported its plugins in an unknown form.`);
  }

  const loadedBuiltinPlugins: string[] = [];
  for (const value of frame.plugins as unknown[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new ClaudeRestrictionError(
        `Claude ${version} reported its plugins in an unknown form.`,
      );
    }

    const plugin = value as Record<string, unknown>;
    if (
      typeof plugin.name !== 'string' ||
      !BUILTIN_PLUGIN_NAME.test(plugin.name) ||
      plugin.path !== 'builtin' ||
      plugin.source !== `${plugin.name}@builtin`
    ) {
      throw new ClaudeRestrictionError(
        `Claude ${version} loaded the plugin ${shown(plugin.name)}, which is not allowed.`,
      );
    }

    loadedBuiltinPlugins.push(plugin.name);
  }

  return loadedBuiltinPlugins;
}

/** Missing/non-version diagnostic text must not become a fabricated version or leak native prose. */
export function claudeVersion(payload: Record<string, unknown>): string | undefined {
  const value = payload.claude_code_version;

  return typeof value === 'string' &&
    /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(value) &&
    value.length <= 128
    ? value
    : undefined;
}
