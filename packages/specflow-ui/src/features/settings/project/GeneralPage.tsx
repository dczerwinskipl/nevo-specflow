import type { Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { sectionTranslationKey } from '../../specs/overview/model';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import { ValueRow } from '../parts/ValueRow';

export function GeneralPage({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const { name, path, overviewSections, yaml } = settings.project;

  return (
    <>
      <PageIntro title={t('settings.menu.pages.general')} />
      <Section title={t('settings.general.project')}>
        <SettingRow label={t('settings.general.name')} value={name} />
        <SettingRow label={t('settings.general.folder')} value={path} code />
      </Section>
      <Section title={t('settings.general.list')}>
        <ValueRow
          label={t('settings.general.groups')}
          setting={overviewSections}
          show={(sections) => sections.map((id) => t(sectionTranslationKey[id])).join(', ')}
        />
      </Section>
      <ConfigurationFiles
        files={settings.files}
        yaml={yaml}
        keys={['specs.overview.current.sections']}
      />
    </>
  );
}
