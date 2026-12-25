import type { AgentRoleSettings, Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';
import { preferredAgent, workflowsOfRole, type Definitions } from '../definitions/definitions';
import { Lines } from '../parts/Chips';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { TargetsRow } from '../parts/TargetsRow';
import { DefinitionFile } from '../parts/TechnicalDetails';
import { ValueRow } from '../parts/ValueRow';
import type { AgentPrograms } from './agentPrograms';
import { RoleAgents } from './RoleAgents';

export function AgentRolePage({
  role,
  settings,
  definitions,
  programs,
}: {
  role: AgentRoleSettings;
  settings: Settings;
  definitions: Definitions;
  programs: AgentPrograms;
}) {
  const { t } = useTranslation();
  const workflows = workflowsOfRole(definitions, role);
  const { value: sessionPolicy, declared } = role.sessionPolicy;

  return (
    <>
      <PageIntro
        title={role.title}
        icon={<Icon name={productIcons.agent} size="sm" />}
        intro={role.description}
      />
      <Section
        title={t('settings.roles.agentAndModel')}
        text={t(
          preferredAgent(role)
            ? 'settings.roles.agentAndModelText'
            : 'settings.roles.noPreferredText',
        )}
        as="div"
      >
        <RoleAgents role={role} agents={settings.agents} programs={programs} />
      </Section>
      <Section title={t('settings.roles.work')}>
        <ValueRow<typeof sessionPolicy>
          label={t('settings.roles.session')}
          setting={
            declared
              ? { value: sessionPolicy, source: 'project', defaultValue: 'any' }
              : { value: sessionPolicy, source: 'default' }
          }
          show={(policy) => t(`settings.roles.sessionPolicy.${policy}`)}
          help={t(`settings.roles.sessionPolicyHelp.${sessionPolicy}`)}
          file={role.file}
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
        {role.providers.map(({ provider, allowedTools }) =>
          allowedTools?.length ? (
            <SettingRow
              key={provider}
              label={t('settings.roles.allowedTools', { agent: programs.name(provider) })}
              value={<Lines items={allowedTools} />}
              code
            />
          ) : null,
        )}
      </Section>
      <Section title={t('settings.roles.usedBy')}>
        <TargetsRow
          label={t('settings.menu.pages.workflows')}
          targets={workflows.map(({ workflow, steps }) => ({
            place: { page: 'workflows', item: workflow.id },
            title: workflow.title,
            note: steps.map((step) => step.title).join(', '),
          }))}
        />
      </Section>
      <DefinitionFile file={role.file} yaml={role.yaml} />
    </>
  );
}
