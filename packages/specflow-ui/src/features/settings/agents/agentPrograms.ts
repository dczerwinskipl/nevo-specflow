import {
  providerLimitState,
  workModeFor,
  type ProviderDescriptor,
  type ProviderLimitState,
} from '@nevo/specflow-contracts/sessions';
import type { AgentSettings, Settings } from '@nevo/specflow-contracts/settings';
import { message, type Message } from '../../../i18n/message';
import {
  startCatalogueFromProviders,
  type ProviderLimitsSource,
  type ProviderLimitsState,
} from '../../sessions';
import type { ProblemLevel } from '../parts/ProblemMark';

/** The names of the agents the settings know, for when the catalogue cannot be read. */
const programNames: Record<AgentSettings['providerId'], string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
};

/** The name of an agent, as the catalogue has it. */
export function agentName(
  providerId: string,
  providers: readonly ProviderDescriptor[] | undefined,
): string {
  return (
    providers?.find((provider) => provider.providerId === providerId)?.title ??
    (programNames as Record<string, string | undefined>)[providerId] ??
    providerId
  );
}

/** How the read of the agents' state went; `sessions-off`: with Sessions off nobody checks. */
export type AgentReadStatus = 'pending' | 'failed' | 'sessions-off' | 'ready';

/** Whether an agent can work now, as the rows and headings say it. */
export interface AgentState {
  readonly text: Message;
  /**
   * `attention`: set up, but its account limit is used up or holds a start; it passes by itself. A
   * program nobody turned on, only the default did, is a warning when it cannot work: the project
   * may not need it.
   */
  readonly tone: 'success' | 'attention' | 'neutral' | ProblemLevel;
  /** When the limit resets, if that is known. */
  readonly until?: string;
}

const quiet = (text: Message): AgentState => ({ text, tone: 'neutral' });

/**
 * The state of one agent: what the catalogue says of it (the words of the start screen), or why
 * that is not known. An agent the settings turn off is off whatever the catalogue answers. One with
 * a used-up limit can still be started, as on the start screen, but is not called ready.
 */
export function agentState(
  settings: AgentSettings | undefined,
  provider: ProviderDescriptor | undefined,
  read: AgentReadStatus,
  limit?: ProviderLimitState,
  limitsRead?: ProviderLimitsState['status'],
): AgentState {
  if (settings?.enabled.value === false) {
    return quiet(message('sessionStart.provider.status.turnedOff'));
  }

  if (read === 'pending') {
    return quiet(message('settings.agents.state.checking'));
  }

  if (read === 'sessions-off') {
    return quiet(message('settings.agents.state.sessionsOff'));
  }

  const [start] = provider ? startCatalogueFromProviders([provider]).providers : [];
  if (!start) {
    return quiet(message('sessionStart.provider.status.unknown'));
  }

  if (start.available && limit?.state === 'used-up') {
    return {
      text: message('create.provider.limitUsedUp'),
      tone: 'attention',
      ...(limit.until === undefined ? {} : { until: limit.until }),
    };
  }

  // Ready only when the limits say nothing against it, or nobody may see them.
  if (start.available && limitsRead === 'pending') {
    return quiet(message('settings.agents.state.checking'));
  }

  if (start.available && limitsRead === 'initial-error') {
    return quiet(message('settings.agents.limits.failed'));
  }

  if (start.available) {
    return { text: message('settings.agents.state.ready'), tone: 'success' };
  }

  const text = start.status ?? message('sessionStart.provider.status.unknown');
  if (start.held) {
    return { text, tone: 'attention', ...start.held };
  }

  return {
    text,
    tone: start.undetermined
      ? 'neutral'
      : settings?.enabled.source === 'default'
        ? 'warning'
        : 'error',
  };
}

type NativeMode = NonNullable<ProviderDescriptor['providerModes']>[number];

/** The mode an agent starts in: the settings' choice, else the program's own default. */
export function startMode(
  settings: AgentSettings,
  provider: ProviderDescriptor | undefined,
): NativeMode | undefined {
  const modes = provider?.providerModes ?? [];
  const id = settings.defaultModeId.value ?? provider?.defaultModeId;

  return id === undefined ? modes[0] : modes.find((mode) => mode.modeId === id);
}

/**
 * The mode a step of a role starts in. The role has none of its own: it is the agent's, or the one
 * SpecFlow takes when the role's model does not run in it. Unknown until the catalogue answers.
 */
export function roleMode(
  model: string | undefined,
  settings: AgentSettings | undefined,
  provider: ProviderDescriptor | undefined,
): Pick<NativeMode, 'title' | 'mode'> | undefined {
  if (settings?.enabled.value !== true || !provider) {
    return undefined;
  }

  const mode = startMode(settings, provider);

  return mode && model !== undefined
    ? workModeFor({ ...provider, defaultModeId: mode.modeId }, model)
    : mode;
}

export interface AgentModel {
  readonly id: string;
  readonly title: string;
  readonly efforts: readonly string[];
  /** What the program takes when nothing else is chosen. */
  readonly isDefault: boolean;
  /** False: it does not run in the mode the agent starts in. */
  readonly runsInStartMode: boolean;
}

/**
 * The models of an agent. A program's own "Default" entry only points at one of them, so it is not
 * a row: the model it runs is marked.
 */
export function agentModels(
  provider: ProviderDescriptor,
  mode: NativeMode | undefined,
): readonly AgentModel[] {
  const own = provider.models.find((model) => model.modelId === 'default')?.resolvedModelId;

  return provider.models
    .filter((model) => model.modelId !== 'default')
    .map((model) => ({
      id: model.modelId,
      title: model.title,
      efforts: model.efforts,
      isDefault: own !== undefined && (model.resolvedModelId ?? model.modelId) === own,
      runsInStartMode: mode?.modelIds === undefined || mode.modelIds.includes(model.modelId),
    }));
}

/** Whether the catalogue knows the model and that it has no effort to choose. */
export function modelHasNoEfforts(
  providers: readonly ProviderDescriptor[] | undefined,
  providerId: string,
  modelId: string,
): boolean {
  return (
    providers
      ?.find((provider) => provider.providerId === providerId)
      ?.models.find((model) => model.modelId === modelId)?.efforts.length === 0
  );
}

/** The agents of the settings with what is known of each. */
export interface AgentPrograms {
  readonly status: AgentReadStatus;
  readonly providers: readonly ProviderDescriptor[] | undefined;
  readonly name: (providerId: string) => string;
  readonly state: (providerId: string) => AgentState;
  /** The use of the agents' accounts; nothing of it without the permission to view it. */
  readonly limits: ProviderLimitsState;
  /** Where they are read; absent while they are not. */
  readonly limitsSource?: ProviderLimitsSource | undefined;
  readonly retry: () => void;
}

export function agentPrograms({
  agents,
  now,
  ...read
}: Pick<AgentPrograms, 'status' | 'providers' | 'limits' | 'limitsSource' | 'retry'> & {
  agents: Settings['agents'];
  now: number;
}): AgentPrograms {
  const { providers, status, limits } = read;

  return {
    ...read,
    name: (providerId) => agentName(providerId, providers),
    state: (providerId) =>
      agentState(
        agents.find((agent) => agent.providerId === providerId),
        providers?.find((provider) => provider.providerId === providerId),
        status,
        providerLimitState(limits.readings?.get(providerId), now),
        limits.status,
      ),
  };
}
