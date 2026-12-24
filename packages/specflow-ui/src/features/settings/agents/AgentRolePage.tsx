import type { AgentRoleSettings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { catalogueModelTitle, SessionProviderIcon } from '../../sessions';
import { roleAgents, stepsOfRole, type Definitions } from '../definitions/definitions';
import { PlaceLink } from '../pages/settingsPlace';
import { Lines } from '../parts/Chips';
import { LinkTable, type TableCell } from '../parts/LinkTable';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { DefinitionFile } from '../parts/TechnicalDetails';
import { DefaultLabel } from '../parts/ValueRow';
import { AgentStateLabel } from './AgentStateLabel';
import { modelHasNoEfforts, type AgentPrograms } from './agentPrograms';

type RoleAgent = AgentRoleSettings['providers'][number];

export function AgentRolePage({
  role,
  definitions,
  programs,
}: {
  role: AgentRoleSettings;
  definitions: Definitions;
  programs: AgentPrograms;
}) {
  const { t } = useTranslation();
  const steps = stepsOfRole(definitions, role);
  const { value: sessionPolicy, declared } = role.sessionPolicy;
  const effortCell = ({ provider, model, effort }: RoleAgent): TableCell => {
    if (effort !== undefined) {
      return { value: effort, label: t('settings.roles.column.effort') };
    }

    // Without a model there is nothing to say of its effort yet.
    if (model === undefined) {
      return {};
    }

    return modelHasNoEfforts(programs.providers, provider, model)
      ? { value: t('settings.agents.noEffort') }
      : {
          value: t('settings.roles.chosenByAgent', { agent: programs.name(provider) }),
          label: t('settings.roles.column.effort'),
        };
  };

  return (
    <>
      <PageIntro
        title={role.title}
        icon={<Icon name={productIcons.agent} size="sm" />}
        aside={<ScopeLabel scope="project" />}
        intro={role.description}
      />
      <Section
        title={t('settings.roles.agentAndModel')}
        text={t('settings.roles.agentAndModelText')}
        as="div"
      >
        <LinkTable
          label={t('settings.roles.agentAndModel')}
          columns={[
            t('settings.roles.column.agent'),
            t('settings.roles.column.model'),
            t('settings.roles.column.effort'),
            t('settings.roles.column.state'),
          ]}
          rows={roleAgents(role).map((agent) => ({
            key: agent.provider,
            icon: <SessionProviderIcon providerId={agent.provider} />,
            name: programs.name(agent.provider),
            ...(agent.provider === role.preferredProvider
              ? { badge: t('settings.roles.preferred') }
              : {}),
            cells: [
              {
                value:
                  agent.model === undefined ? (
                    t('settings.roles.chosenAtStart')
                  ) : (
                    <span className="text-content-primary">
                      {catalogueModelTitle(programs.providers, agent.provider, agent.model) ??
                        agent.model}
                    </span>
                  ),
              },
              effortCell(agent),
              { value: <AgentStateLabel state={programs.state(agent.provider)} /> },
            ],
            opens: { page: 'agents', item: agent.provider },
          }))}
        />
      </Section>
      <Section title={t('settings.roles.work')}>
        <SettingRow
          label={t('settings.roles.steps')}
          muted={steps.length === 0}
          value={
            steps.length === 0 ? (
              t('settings.value.none')
            ) : (
              <span className="grid gap-1">
                {steps.map(({ workflow, step }) => (
                  <span key={`${workflow.id}/${step.id}`}>
                    {step.title}
                    <span className="text-content-muted"> · </span>
                    <PlaceLink
                      place={{ page: 'workflows', item: workflow.id }}
                      className="text-content-link outline-none hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
                    >
                      {workflow.title}
                    </PlaceLink>
                  </span>
                ))}
              </span>
            )
          }
        />
        <SettingRow
          label={t('settings.roles.session')}
          value={t(`settings.roles.sessionPolicy.${sessionPolicy}`)}
          help={t(`settings.roles.sessionPolicyHelp.${sessionPolicy}`)}
          origin={declared ? undefined : <DefaultLabel />}
        />
        {role.profile === undefined ? null : (
          <SettingRow
            label={t('settings.roles.profile')}
            value={role.profile}
            code
            help={t('settings.roles.profileHelp')}
          />
        )}
        {role.instructions === undefined && role.profile !== undefined ? null : (
          <SettingRow
            prose={role.instructions !== undefined}
            label={t('settings.roles.instructions')}
            value={role.instructions ?? t('settings.value.notSet')}
            muted={role.instructions === undefined}
          />
        )}
        {roleAgents(role).map(({ provider, allowedTools }) =>
          allowedTools?.length ? (
            <SettingRow
              key={provider}
              label={t('settings.roles.allowedTools', { agent: programs.name(provider) })}
              value={<Lines items={allowedTools} />}
              code
              help={t('settings.roles.allowedToolsHelp')}
            />
          ) : null,
        )}
      </Section>
      <DefinitionFile file={role.file} yaml={role.yaml} />
    </>
  );
}
