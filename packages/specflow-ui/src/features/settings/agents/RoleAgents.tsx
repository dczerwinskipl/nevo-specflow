import type { ReactNode } from 'react';
import type { AgentRoleSettings, AgentSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Badge, cn } from '@nevo/ui';
import { catalogueModelTitle, SessionProviderIcon } from '../../sessions';
import { preferredAgent } from '../definitions/definitions';
import { ProblemMark } from '../parts/ProblemMark';
import { TargetLink } from '../parts/TargetLink';
import { modelHasNoEfforts, roleMode, type AgentPrograms } from './agentPrograms';
import { AgentStateReset, AgentStateText } from './AgentStateLabel';

type RoleAgent = AgentRoleSettings['providers'][number];

// A table where five columns fit. Below that two lines beside the icon: the name with the state,
// then what the agent runs with; the reset of a limit has a line of its own under them.
const columnsClassName =
  '@min-[50rem]/settings:grid @min-[50rem]/settings:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,1.4fr)] @min-[50rem]/settings:gap-x-4';

/** One thing the agent runs with. Absent: a dash in the table, nothing in the line. */
function Fact({
  label,
  tableOnly = false,
  children,
}: {
  /** Said before it in the line, when it does not speak for itself without the heading. */
  label?: string;
  tableOnly?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      role="cell"
      className={cn(
        'min-w-0 [overflow-wrap:anywhere] not-first:before:mx-1.5 not-first:before:text-content-muted not-first:before:content-["·"] @min-[50rem]/settings:before:hidden',
        tableOnly && 'hidden @min-[50rem]/settings:inline',
      )}
    >
      {label ? <span className="@min-[50rem]/settings:hidden">{label}: </span> : null}
      {children}
    </span>
  );
}

function RoleAgentRow({
  agent,
  preferred,
  settings,
  programs,
}: {
  agent: RoleAgent;
  preferred: boolean;
  settings: AgentSettings | undefined;
  programs: AgentPrograms;
}) {
  const { t } = useTranslation();
  const { provider: providerId, model, effort } = agent;
  const state = programs.state(providerId);
  const mode = roleMode(
    model,
    settings,
    programs.providers?.find((provider) => provider.providerId === providerId),
  );
  const noEffort =
    effort === undefined &&
    model !== undefined &&
    modelHasNoEfforts(programs.providers, providerId, model);
  // Without a model there is nothing to say of its effort yet.
  const effortText =
    effort ??
    (model === undefined
      ? undefined
      : noEffort
        ? t('settings.agents.noEffort')
        : t('settings.roles.defaultEffort'));

  return (
    <div
      role="row"
      className="flex items-center gap-3 py-2.5 text-body-md @min-[50rem]/settings:items-start"
    >
      <span className="flex shrink-0 text-content-secondary @min-[50rem]/settings:hidden">
        <SessionProviderIcon providerId={providerId} size="md" />
      </span>
      <span className="hidden h-[1lh] shrink-0 items-center text-content-secondary @min-[50rem]/settings:flex">
        <SessionProviderIcon providerId={providerId} />
      </span>
      <div
        role="presentation"
        className={cn('flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3', columnsClassName)}
      >
        <span role="cell" className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <TargetLink place={{ page: 'agents', item: providerId }}>
            {programs.name(providerId)}
          </TargetLink>
          {preferred ? <Badge>{t('settings.roles.preferred')}</Badge> : null}
        </span>
        <div
          role="presentation"
          className="order-2 basis-full text-body-sm text-content-secondary @min-[50rem]/settings:contents @min-[50rem]/settings:text-body-md"
        >
          <Fact>
            {model === undefined
              ? t('settings.roles.chosenAtStart')
              : (catalogueModelTitle(programs.providers, providerId, model) ?? model)}
          </Fact>
          <Fact
            label={
              effortText === undefined || noEffort ? undefined : t('settings.roles.column.effort')
            }
            tableOnly={effortText === undefined || noEffort}
          >
            {effortText ?? '–'}
          </Fact>
          <Fact
            label={mode === undefined ? undefined : t('settings.agents.workMode')}
            tableOnly={mode === undefined}
          >
            {mode?.mode === 'unrestricted' ? (
              <span className="mr-1.5 inline-flex translate-y-0.5">
                <ProblemMark level="warning" />
              </span>
            ) : null}
            {mode?.title ?? '–'}
          </Fact>
        </div>
        <span role="cell" className="contents @min-[50rem]/settings:block">
          <span className="order-1 text-body-sm text-content-secondary @min-[50rem]/settings:text-body-md">
            <AgentStateText state={state} />
          </span>
          <AgentStateReset
            state={state}
            className="order-3 basis-full text-body-sm text-content-secondary @min-[50rem]/settings:block @min-[50rem]/settings:pl-5"
          />
        </span>
      </div>
    </div>
  );
}

/**
 * The agents of a role in the order of its file, each with its state and what a step starts with.
 * The table roles are given, because the grid and the two lines would take them from a `<table>`.
 */
export function RoleAgents({
  role,
  agents,
  programs,
}: {
  role: AgentRoleSettings;
  agents: readonly AgentSettings[];
  programs: AgentPrograms;
}) {
  const { t } = useTranslation();
  const preferred = preferredAgent(role);

  return (
    <div
      role="table"
      aria-label={t('settings.roles.agentAndModel')}
      className="relative divide-y divide-divider"
    >
      <div
        role="row"
        className={cn(
          'sr-only text-body-sm text-content-muted @min-[50rem]/settings:not-sr-only @min-[50rem]/settings:py-2 @min-[50rem]/settings:pl-7',
          columnsClassName,
        )}
      >
        <span role="columnheader" className="@min-[50rem]/settings:-ml-7">
          {t('settings.roles.column.agent')}
        </span>
        <span role="columnheader">{t('settings.roles.column.model')}</span>
        <span role="columnheader">{t('settings.roles.column.effort')}</span>
        <span role="columnheader">{t('settings.agents.workMode')}</span>
        <span role="columnheader">{t('settings.roles.column.state')}</span>
      </div>
      {role.providers.map((agent) => (
        <RoleAgentRow
          key={agent.provider}
          agent={agent}
          preferred={agent === preferred}
          settings={agents.find(({ providerId }) => providerId === agent.provider)}
          programs={programs}
        />
      ))}
    </div>
  );
}
