import { isAbsolute } from 'node:path';

import { ENV_VAR_NAME } from '@nevo/specflow-docs';

import { RuntimeConfigError } from '../../config/parsing/runtime-config-error';
import { onlyKeys, record } from '../../config/parsing/value-parsers';

const NATIVE_PROVIDERS = ['claude', 'codex', 'antigravity'] as const;
const PROVIDERS = ['mock', ...NATIVE_PROVIDERS] as const;

export type NativeSessionProviderId = (typeof NATIVE_PROVIDERS)[number];
export type SessionProviderId = (typeof PROVIDERS)[number];

/**
 * Why a provider the Runtime knows runs no driver while managed Sessions are enabled:
 * it is disabled by configuration (`enabled: false` or omitted).
 */
export interface WithheldSessionProvider {
  readonly providerId: SessionProviderId;
  readonly reason: 'not-enabled';
}

export interface ProviderCompatibilityOverrides {
  /** @deprecated No-op at runtime; genuine Claude built-in plugins are admitted by origin. */
  readonly additionalBuiltinPlugins?: string[];
  /** No-op at runtime for Codex, which ignores and logs every unknown notification by itself. */
  readonly ignoreUnknownFrames?: string[];
}

/**
 * The effective Session configuration: Product defaults -> Project config -> Local overrides.
 */
export interface SessionsFeatureConfig {
  enabled: boolean;
  providers: {
    mock: { enabled: boolean };
    claude?: {
      enabled: boolean;
      executable?: string;
      compatibility?: ProviderCompatibilityOverrides;
      defaultModeId?: string;
    };
    codex?: {
      enabled: boolean;
      executable?: string;
      compatibility?: ProviderCompatibilityOverrides;
      defaultModeId?: string;
      /** Workstation-local: log what Codex wrote to its error output when it stops without a result. */
      logErrorOutput?: boolean;
    };
    antigravity?: {
      enabled: boolean;
      executable?: string;
      compatibility?: ProviderCompatibilityOverrides;
      defaultModeId?: string;
    };
  };
  /** Known providers that run no driver, listed in the catalogue with the reason. */
  withheld?: readonly WithheldSessionProvider[];
  /**
   * How many agents may write at once in this project (`sessions.maxConcurrentAgents`, project
   * policy, default {@link DEFAULT_MAX_CONCURRENT_AGENTS}): each runs a native provider process. Two
   * agents never share a checkout whatever the limit; this caps agents in different checkouts.
   * Always set by the parser; a configuration built in code without it has the default.
   */
  maxConcurrentAgents?: number;
  /**
   * The repository's instructions for agents (`sessions.agentInstructions`, project policy): a
   * repository-relative file every agent attempt's brief tells the agent to read first. Absent: the
   * brief points to `AGENTS.md` at the repository root, when there is one.
   */
  agentInstructions?: string;
  /**
   * The browser that draws pages for agents (`sessions.browser.executable`), workstation-local.
   * Absent: an installed Chrome, Edge or Chromium.
   */
  browserExecutable?: string;
  /**
   * The environment variable that holds the key of the photo service (`sessions.photos.apiKeyEnv`,
   * default {@link DEFAULT_PHOTOS_KEY_ENV}). The key itself is never in a configuration file.
   */
  photosKeyEnv?: string;
  /**
   * Whether agents may search the web and read public pages (`sessions.web.enabled`, on by default):
   * off when the project or this workstation switched it off. A role may switch it off for itself,
   * never on again. Always set by the
   * parser; a configuration built in code without it has the web on.
   */
  webEnabled?: boolean;
}

export const DEFAULT_PHOTOS_KEY_ENV = 'PIXABAY_API_KEY';
/** Three agents in three worktrees: parallel work without saturating a workstation by default. */
export const DEFAULT_MAX_CONCURRENT_AGENTS = 3;
const MAX_CONCURRENT_AGENTS_CEILING = 16;

export interface SessionsConfigurationDocuments {
  /** The project config's `sessions` value. */
  readonly project: unknown;
  /** The local config's `sessions` value; absent with no local file or no `sessions` there. */
  readonly local?: unknown;
}

const PROJECT_FILE = '.nevo/config.yaml';
const LOCAL_FILE = '.nevo/local/config.yaml';

/**
 * Product defaults -> Project config (`.nevo/config.yaml`) -> Local config (`.nevo/local/config.yaml`).
 * Local overrides project for `enabled`, `maxConcurrentAgents`, `agentInstructions`, `photos`, and per-provider
 * `enabled` / `defaultModeId`; `web` may be switched off in either. `browser`, `executable` and `logErrorOutput` are workstation-local only. Legacy project
 * `providers.<id>.allowed` is
 * accepted as an alias for `enabled` during migration.
 */
export function parseSessionsFeatureConfig(
  documents: SessionsConfigurationDocuments,
): SessionsFeatureConfig {
  const {
    enabled,
    maxConcurrentAgents,
    agentInstructions,
    browserExecutable,
    photosKeyEnv,
    webEnabled,
    providers,
    withheld,
  } = resolveSessionsConfiguration(documents);

  return {
    enabled,
    // No provider runs while managed Sessions are off, whatever the files say about it.
    providers: enabled ? providers : { mock: { enabled: false } },
    ...(enabled && withheld.length > 0 ? { withheld } : {}),
    maxConcurrentAgents,
    ...(agentInstructions === undefined ? {} : { agentInstructions }),
    ...(browserExecutable === undefined ? {} : { browserExecutable }),
    ...(photosKeyEnv === undefined ? {} : { photosKeyEnv }),
    webEnabled,
  };
}

export interface ResolvedSessionsConfiguration {
  readonly enabled: boolean;
  readonly maxConcurrentAgents: number;
  readonly agentInstructions?: string;
  readonly browserExecutable?: string;
  readonly photosKeyEnv?: string;
  readonly webEnabled: boolean;
  readonly providers: Required<SessionsFeatureConfig['providers']>;
  readonly withheld: readonly WithheldSessionProvider[];
}

/**
 * What the files set, resolved over the three layers, also for the providers of a project whose
 * managed Sessions are off (`parseSessionsFeatureConfig` leaves those out: they do not run).
 */
export function resolveSessionsConfiguration(
  documents: SessionsConfigurationDocuments,
): ResolvedSessionsConfiguration {
  const project = parseLayer(documents.project, 'project');
  const local = parseLayer(documents.local, 'local');

  const enabled = local.enabled ?? project.enabled ?? false;
  const maxConcurrentAgents =
    local.maxConcurrentAgents ?? project.maxConcurrentAgents ?? DEFAULT_MAX_CONCURRENT_AGENTS;
  const agentInstructions = local.agentInstructions ?? project.agentInstructions;
  const photosKeyEnv = local.photosKeyEnv ?? project.photosKeyEnv;

  const effectiveEnabled = (providerId: SessionProviderId): boolean =>
    local.providers[providerId]?.enabled ?? project.providers[providerId]?.enabled ?? false;

  const withheld: WithheldSessionProvider[] = [];
  for (const providerId of PROVIDERS) {
    if (!effectiveEnabled(providerId)) {
      if (providerId !== 'mock' || project.providers.mock?.enabled === true) {
        withheld.push({ providerId, reason: 'not-enabled' });
      }
    }
  }

  const native = (providerId: NativeSessionProviderId) => {
    const executable = local.providers[providerId]?.executable;
    const compatibility = local.providers[providerId]?.compatibility;
    const logErrorOutput = local.providers[providerId]?.logErrorOutput;
    const defaultModeId =
      local.providers[providerId]?.defaultModeId ?? project.providers[providerId]?.defaultModeId;

    return {
      enabled: effectiveEnabled(providerId),
      ...(executable === undefined ? {} : { executable }),
      ...(compatibility === undefined ? {} : { compatibility }),
      ...(defaultModeId === undefined ? {} : { defaultModeId }),
      ...(logErrorOutput === undefined ? {} : { logErrorOutput }),
    };
  };

  return {
    enabled,
    providers: {
      mock: { enabled: effectiveEnabled('mock') },
      claude: native('claude'),
      codex: native('codex'),
      antigravity: native('antigravity'),
    },
    withheld,
    maxConcurrentAgents,
    ...(agentInstructions === undefined ? {} : { agentInstructions }),
    ...(local.browserExecutable === undefined
      ? {}
      : { browserExecutable: local.browserExecutable }),
    ...(photosKeyEnv === undefined ? {} : { photosKeyEnv }),
    // Off in either place is off: a workstation never switches on what the project switched off.
    webEnabled: project.webEnabled !== false && local.webEnabled !== false,
  };
}

interface ParsedProviderLayer {
  readonly enabled?: boolean;
  readonly executable?: string;
  readonly compatibility?: ProviderCompatibilityOverrides;
  readonly defaultModeId?: string;
  readonly logErrorOutput?: boolean;
}

interface ParsedSessionsLayer {
  readonly enabled?: boolean;
  readonly maxConcurrentAgents?: number;
  readonly agentInstructions?: string;
  readonly browserExecutable?: string;
  readonly photosKeyEnv?: string;
  readonly webEnabled?: boolean;
  readonly providers: Partial<Record<SessionProviderId, ParsedProviderLayer>>;
}

function parseLayer(value: unknown, source: 'project' | 'local'): ParsedSessionsLayer {
  if (value === undefined) {
    return { providers: {} };
  }

  const sessions = record(value, 'sessions');
  onlyKeys(
    sessions,
    new Set([
      'enabled',
      'providers',
      'maxConcurrentAgents',
      'agentInstructions',
      'browser',
      'photos',
      'web',
    ]),
    'sessions',
  );
  const enabled = boolean(sessions.enabled, 'sessions.enabled');
  const agentInstructions = repositoryPath(
    sessions.agentInstructions,
    'sessions.agentInstructions',
  );

  let maxConcurrentAgents: number | undefined;
  if (sessions.maxConcurrentAgents !== undefined) {
    const limit = sessions.maxConcurrentAgents;
    if (
      typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_CONCURRENT_AGENTS_CEILING
    ) {
      throw new RuntimeConfigError(
        `sessions.maxConcurrentAgents must be a whole number from 1 to ${String(MAX_CONCURRENT_AGENTS_CEILING)}.`,
      );
    }

    maxConcurrentAgents = limit;
  }

  if (source === 'project' && sessions.browser !== undefined) {
    throw new RuntimeConfigError(
      `sessions.browser names a program of the workstation and cannot be set in ${PROJECT_FILE}. Move it to sessions.browser in ${LOCAL_FILE}.`,
    );
  }

  const browserExecutable = browserPath(sessions.browser);
  const photosKeyEnv = photosKeyVariable(sessions.photos);
  const webEnabled = webSwitch(sessions.web);
  const providers: Partial<Record<SessionProviderId, ParsedProviderLayer>> = {};
  for (const [providerId, entry] of providerEntries(sessions.providers)) {
    const path = `sessions.providers.${providerId}`;
    if (source === 'project') {
      if ('executable' in entry) {
        throw new RuntimeConfigError(
          `${path}.executable is a workstation path and cannot be set in ${PROJECT_FILE}. Move it to ${path}.executable in ${LOCAL_FILE}.`,
        );
      }

      if ('compatibility' in entry) {
        throw new RuntimeConfigError(
          `${path}.compatibility is a workstation-local override and cannot be set in ${PROJECT_FILE}. Move it to ${path}.compatibility in ${LOCAL_FILE}.`,
        );
      }

      if (providerId === 'codex' && 'logErrorOutput' in entry) {
        throw new RuntimeConfigError(
          `${path}.logErrorOutput is a workstation-local setting and cannot be set in ${PROJECT_FILE}. Move it to ${path}.logErrorOutput in ${LOCAL_FILE}.`,
        );
      }

      onlyKeys(entry, new Set(['enabled', 'allowed', 'defaultModeId']), path);
      const explicitEnabled = boolean(entry.enabled, `${path}.enabled`);
      const legacyAllowed = boolean(entry.allowed, `${path}.allowed`);
      if (explicitEnabled !== undefined && legacyAllowed !== undefined) {
        throw new RuntimeConfigError(
          `${path}: specify either 'enabled' or legacy 'allowed', not both.`,
        );
      }

      const providerEnabled = explicitEnabled ?? legacyAllowed;
      const defaultModeId = providerModeId(
        providerId,
        entry.defaultModeId,
        `${path}.defaultModeId`,
      );
      if (providerId === 'mock' && defaultModeId !== undefined) {
        throw new RuntimeConfigError(
          `${path}.defaultModeId is available only for native providers.`,
        );
      }

      providers[providerId] = {
        ...(providerEnabled === undefined ? {} : { enabled: providerEnabled }),
        ...(defaultModeId === undefined ? {} : { defaultModeId }),
      };
    } else {
      if ('allowed' in entry) {
        throw new RuntimeConfigError(
          `${path}.allowed is deprecated; use ${path}.enabled in ${LOCAL_FILE}.`,
        );
      }

      onlyKeys(
        entry,
        new Set(
          providerId === 'mock'
            ? ['enabled']
            : [
                'enabled',
                'executable',
                'compatibility',
                'defaultModeId',
                ...(providerId === 'codex' ? ['logErrorOutput'] : []),
              ],
        ),
        path,
      );
      const providerEnabled = boolean(entry.enabled, `${path}.enabled`);
      const executable = executablePath(entry.executable, `${path}.executable`);

      const compatibility =
        providerId === 'mock'
          ? undefined
          : parseCompatibilityOverrides(entry.compatibility, providerId, `${path}.compatibility`);
      const defaultModeId = providerModeId(
        providerId,
        entry.defaultModeId,
        `${path}.defaultModeId`,
      );
      const logErrorOutput = boolean(entry.logErrorOutput, `${path}.logErrorOutput`);

      providers[providerId] = {
        ...(providerEnabled === undefined ? {} : { enabled: providerEnabled }),
        ...(executable === undefined ? {} : { executable }),
        ...(compatibility === undefined ? {} : { compatibility }),
        ...(defaultModeId === undefined ? {} : { defaultModeId }),
        ...(logErrorOutput === undefined ? {} : { logErrorOutput }),
      };
    }
  }

  return {
    ...(enabled === undefined ? {} : { enabled }),
    ...(maxConcurrentAgents === undefined ? {} : { maxConcurrentAgents }),
    ...(agentInstructions === undefined ? {} : { agentInstructions }),
    ...(browserExecutable === undefined ? {} : { browserExecutable }),
    ...(photosKeyEnv === undefined ? {} : { photosKeyEnv }),
    ...(webEnabled === undefined ? {} : { webEnabled }),
    providers,
  };
}

function webSwitch(value: unknown): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }

  const web = record(value, 'sessions.web');
  onlyKeys(web, new Set(['enabled']), 'sessions.web');

  return boolean(web.enabled, 'sessions.web.enabled');
}

function browserPath(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const browser = record(value, 'sessions.browser');
  onlyKeys(browser, new Set(['executable']), 'sessions.browser');

  return executablePath(browser.executable, 'sessions.browser.executable');
}

function photosKeyVariable(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const { apiKeyEnv, ...others } = record(value, 'sessions.photos');
  onlyKeys(others, new Set(), 'sessions.photos');
  if (apiKeyEnv !== undefined && (typeof apiKeyEnv !== 'string' || !ENV_VAR_NAME.test(apiKeyEnv))) {
    // The value may be the key itself, so it is not repeated.
    throw new RuntimeConfigError(
      'sessions.photos.apiKeyEnv must be the name of an environment variable, not the key.',
    );
  }

  return apiKeyEnv;
}

function executablePath(value: unknown, path: string): string | undefined {
  if (
    value !== undefined &&
    (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0'))
  ) {
    throw new RuntimeConfigError(`${path} must be an absolute native executable path.`);
  }

  return value;
}

/** A file of the repository named by its path from the repository root, with `/` separators. */
function repositoryPath(value: unknown, path: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 500 ||
    value.includes('\\') ||
    value.includes('\0') ||
    value.startsWith('/') ||
    /^[A-Za-z]:/u.test(value) ||
    value.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new RuntimeConfigError(
      `${path} must be a file of the repository, named by its path from the repository root with / separators (for example AGENTS.md or docs/agents.md).`,
    );
  }

  return value;
}

function providerEntries(value: unknown): [SessionProviderId, Record<string, unknown>][] {
  if (value === undefined) {
    return [];
  }

  const providers = record(value, 'sessions.providers');
  onlyKeys(providers, new Set(PROVIDERS), 'sessions.providers');

  return Object.entries(providers).map(([providerId, entry]) => [
    providerId as SessionProviderId,
    record(entry, `sessions.providers.${providerId}`),
  ]);
}

function providerModeId(
  providerId: SessionProviderId,
  value: unknown,
  path: string,
): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const known: Readonly<Record<NativeSessionProviderId, readonly string[]>> = {
    claude: ['acceptEdits', 'auto', 'manual', 'dontAsk', 'bypassPermissions', 'plan'],
    codex: ['default', 'unrestricted', 'plan'],
    antigravity: ['accept-edits', 'unrestricted', 'plan'],
  };
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u.test(value) ||
    providerId === 'mock' ||
    !known[providerId].includes(value)
  ) {
    throw new RuntimeConfigError(`${path} must name a supported mode for provider ${providerId}.`);
  }

  return value;
}

function parseCompatibilityOverrides(
  value: unknown,
  providerId: NativeSessionProviderId,
  path: string,
): ProviderCompatibilityOverrides | undefined {
  if (value === undefined) {
    return undefined;
  }

  const compat = record(value, path);
  onlyKeys(
    compat,
    new Set(
      providerId === 'claude'
        ? ['additionalBuiltinPlugins', 'ignoreUnknownFrames']
        : ['ignoreUnknownFrames'],
    ),
    path,
  );

  const additionalBuiltinPlugins =
    providerId === 'claude'
      ? exactCompatibilityNames(
          compat.additionalBuiltinPlugins,
          `${path}.additionalBuiltinPlugins`,
          /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u,
        )
      : undefined;
  const ignoreUnknownFrames = exactCompatibilityNames(
    compat.ignoreUnknownFrames,
    `${path}.ignoreUnknownFrames`,
    /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u,
    NON_PASSIVE_FRAME_PATTERN,
  );

  if (!additionalBuiltinPlugins?.length && !ignoreUnknownFrames?.length) {
    return undefined;
  }

  return {
    ...(additionalBuiltinPlugins?.length ? { additionalBuiltinPlugins } : {}),
    ...(ignoreUnknownFrames?.length ? { ignoreUnknownFrames } : {}),
  };
}

const NON_PASSIVE_FRAME_PATTERN =
  /^(?:turn\/|item\/|step_update$|result$|assistant$|user$|control_request$|control_response$)|(?:approval|permission|request|error|tool)/iu;

function exactCompatibilityNames(
  value: unknown,
  path: string,
  pattern: RegExp,
  disallowed?: RegExp,
): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value)) {
    throw new RuntimeConfigError(`${path} must be an array of exact names.`);
  }

  if (value.length > 32) {
    throw new RuntimeConfigError(`${path} may contain at most 32 entries.`);
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !pattern.test(item)) {
      throw new RuntimeConfigError(`${path} entries must be valid exact names.`);
    }

    if (disallowed?.test(item)) {
      throw new RuntimeConfigError(
        `${path} entry '${item}' cannot ignore execution, error, approval, or terminal frames.`,
      );
    }

    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }

  return result;
}

function boolean(value: unknown, path: string): boolean | undefined {
  if (value !== undefined && typeof value !== 'boolean') {
    throw new RuntimeConfigError(`${path} must be boolean.`);
  }

  return value;
}
