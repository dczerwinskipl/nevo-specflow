import type { Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { sectionTranslationKey } from '../../specs/overview/model';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import { ValueRow } from '../parts/ValueRow';

export function GeneralPage({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const { name, path, hostName, overviewSections, yaml } = settings.project;

  return (
    <>
      <PageIntro
        title={t('settings.menu.pages.general')}
        intro={t('settings.general.intro')}
        aside={<ScopeLabel scope="project" />}
      />
      <Section title={t('settings.general.project')}>
        <SettingRow label={t('settings.general.name')} value={name} />
        <SettingRow
          label={t('settings.general.folder')}
          value={path}
          code
          origin={<ScopeLabel scope="host" />}
        />
      </Section>
      <Section title={t('settings.general.list')}>
        <ValueRow
          label={t('settings.general.groups')}
          setting={overviewSections}
          show={(sections) => sections.map((id) => t(sectionTranslationKey[id])).join(', ')}
        />
      </Section>
      <Section title={t('settings.general.scopes')} text={t('settings.general.scopesText')}>
        <SettingRow
          label={t('settings.scope.project')}
          value={t('settings.general.scopeProject')}
        />
        <SettingRow
          label={t('settings.scope.host')}
          value={t('settings.general.scopeHost', { host: hostName })}
        />
        <SettingRow label={t('settings.scope.server')} value={t('settings.general.scopeServer')} />
      </Section>
      <ConfigurationFiles
        files={settings.files}
        yaml={yaml}
        keys={['specs.overview.current.sections']}
        host={t('settings.technical.hostAll')}
      />
    </>
  );
}
