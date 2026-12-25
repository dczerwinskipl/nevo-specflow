import type { Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { FileLink } from '../files/FileLink';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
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
      />
      <Section>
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
        <ValueRow
          label={t('settings.execution.instructions')}
          setting={agentInstructions}
          link={(path) => <FileLink path={path} />}
          code
          help={t('settings.execution.fileHelp')}
          byDefault={t('settings.execution.withoutInstructions')}
          unsetHelp={t('settings.execution.fileUnset')}
        />
      </Section>
      <ConfigurationFiles
        files={settings.files}
        yaml={yaml}
        keys={['sessions.enabled', 'sessions.maxConcurrentAgents', 'sessions.agentInstructions']}
      />
    </>
  );
}
