import type { Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import { ValueRow } from '../parts/ValueRow';

export function ExecutionRulesPage({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const { sessionsEnabled, maxConcurrentAgents, agentInstructions, yaml } = settings.execution;
  const off = sessionsEnabled.value === false;

  return (
    <>
      <PageIntro
        title={t('settings.menu.pages.execution-rules')}
        intro={t('settings.execution.intro')}
        aside={<ScopeLabel scope="project" />}
      />
      <Section title={t('settings.execution.starting')}>
        <ValueRow
          label={t('settings.execution.sessions')}
          setting={sessionsEnabled}
          show={(value) => t(value ? 'settings.value.onPlural' : 'settings.value.offPlural')}
          help={off ? t('settings.execution.sessionsOffHelp') : undefined}
        />
        <ValueRow
          label={t('settings.execution.concurrent')}
          setting={maxConcurrentAgents}
          show={(count) => t('settings.execution.upToAgents', { count })}
          help={t('settings.execution.concurrentHelp')}
        />
      </Section>
      <Section title={t('settings.execution.choice')}>
        <SettingRow
          label={t('settings.execution.agentAndModel')}
          value={t('settings.execution.byRole')}
          help={t('settings.execution.byRoleHelp')}
          opens={{ page: 'agent-roles' }}
        />
      </Section>
      <Section title={t('settings.execution.instructions')}>
        <ValueRow
          label={t('settings.execution.file')}
          setting={agentInstructions}
          code
          help={t('settings.execution.fileHelp')}
          unsetHelp={t('settings.execution.fileUnset')}
        />
      </Section>
      <ConfigurationFiles
        files={settings.files}
        yaml={yaml}
        keys={['sessions.enabled', 'sessions.maxConcurrentAgents', 'sessions.agentInstructions']}
        host={t('settings.technical.hostAll')}
      />
    </>
  );
}
