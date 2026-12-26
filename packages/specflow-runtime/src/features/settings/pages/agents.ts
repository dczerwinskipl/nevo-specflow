import { access } from 'node:fs/promises';
import { join } from 'node:path';

import {
  SETTINGS_AGENT_PROVIDERS,
  type AgentSettings,
  type ExecutionSettings,
} from '@nevo/specflow-contracts/settings';

import type { LoadedRuntimeConfig } from '../../../config/types';
import { isRecord } from '../../../config/parsing/value-parsers';
import { resolveSessionsConfiguration, type ResolvedSessionsConfiguration } from '../../sessions';
import { settingOf } from '../preview/setting';
import { yamlPreview, type PreviewShape } from '../preview/yaml-preview';

/** The file every agent is told to read when `sessions.agentInstructions` names none. */
const DEFAULT_AGENT_INSTRUCTIONS = 'AGENTS.md';

/** What the Sessions feature uses for a project that sets nothing. */
const sessionsDefaults = (): ResolvedSessionsConfiguration =>
  resolveSessionsConfiguration({ project: undefined });

const logsErrorOutput = ({ providers }: ResolvedSessionsConfiguration): boolean =>
  providers.codex.logErrorOutput === true;

const EXECUTION_SHAPE = {
  sessions: {
    enabled: 'text',
    maxConcurrentAgents: 'text',
    agentInstructions: 'text',
    browser: { executable: 'text' },
    photos: { apiKeyEnv: 'text' },
    web: { enabled: 'text' },
    providers: 'elsewhere',
  },
} as const;

const AGENT_SHAPE: PreviewShape = {
  enabled: 'text',
  allowed: 'text',
  defaultModeId: 'text',
  executable: 'text',
  logErrorOutput: 'text',
  compatibility: { additionalBuiltinPlugins: 'text', ignoreUnknownFrames: 'text' },
};

export async function executionSettings(
  loaded: LoadedRuntimeConfig,
  projectRoot: string,
): Promise<ExecutionSettings> {
  const { documents } = loaded;
  const sessions = sessionsConfiguration(loaded);
  const defaults = sessionsDefaults();
  const defaultInstructions = (await exists(join(projectRoot, DEFAULT_AGENT_INSTRUCTIONS)))
    ? DEFAULT_AGENT_INSTRUCTIONS
    : undefined;
  const setting = <T>(key: string, value: T | undefined, defaultValue: T | undefined) =>
    settingOf({ documents, path: `sessions.${key}`, value, defaultValue });

  return {
    sessionsEnabled: setting('enabled', sessions.enabled, defaults.enabled),
    maxConcurrentAgents: setting(
      'maxConcurrentAgents',
      sessions.maxConcurrentAgents,
      defaults.maxConcurrentAgents,
    ),
    agentInstructions: setting(
      'agentInstructions',
      sessions.agentInstructions ?? defaultInstructions,
      defaultInstructions,
    ),
    yaml: yamlPreview(documents, EXECUTION_SHAPE),
  };
}

export function agentSettings(loaded: LoadedRuntimeConfig): AgentSettings[] {
  const { documents } = loaded;
  const sessions = sessionsConfiguration(loaded);
  const defaults = sessionsDefaults();

  return SETTINGS_AGENT_PROVIDERS.map((providerId) => {
    const provider = sessions.providers[providerId];
    const path = `sessions.providers.${providerId}`;
    const setting = <T>(key: string, value: T | undefined, defaultValue?: T) =>
      settingOf({ documents, path: `${path}.${key}`, value, defaultValue });
    const ignored = provider.compatibility?.ignoreUnknownFrames;

    return {
      providerId,
      enabled: settingOf({
        documents,
        path: `${path}.enabled`,
        projectAlias: `${path}.allowed`,
        value: provider.enabled,
        defaultValue: defaults.providers[providerId].enabled,
      }),
      defaultModeId: setting('defaultModeId', provider.defaultModeId),
      executable: setting('executable', provider.executable),
      // Codex ignores every unknown message by itself, so the list has no effect there.
      ...(providerId === 'codex'
        ? {
            logErrorOutput: setting(
              'logErrorOutput',
              logsErrorOutput(sessions),
              logsErrorOutput(defaults),
            ),
          }
        : {
            ignoreUnknownFrames: setting(
              'compatibility.ignoreUnknownFrames',
              ignored && [...ignored],
            ),
          }),
      yaml: yamlPreview(documents, {
        sessions: {
          enabled: 'elsewhere',
          maxConcurrentAgents: 'elsewhere',
          agentInstructions: 'elsewhere',
          providers: { '*': 'elsewhere', [providerId]: AGENT_SHAPE },
        },
      }),
    };
  });
}

function sessionsConfiguration(loaded: LoadedRuntimeConfig): ResolvedSessionsConfiguration {
  const { project, local } = loaded.documents;

  return resolveSessionsConfiguration({
    project: isRecord(project) ? project.sessions : undefined,
    local: isRecord(local) ? local.sessions : undefined,
  });
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}
