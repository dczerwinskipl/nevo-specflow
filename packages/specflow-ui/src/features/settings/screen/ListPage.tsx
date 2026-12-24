import { useTranslation } from 'react-i18next';
import { Alert, EmptyState } from '@nevo/ui';
import type { Settings } from '@nevo/specflow-contracts/settings';
import { PageProblems } from '../definitions/DefinitionProblems';
import {
  definitionFolder,
  isDefinitionPage,
  type DefinitionPageId,
} from '../definitions/definitions';
import { settingsPageIcons, type SettingsListPageId } from '../pages/settingsPages';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { EntryRows } from './EntryList';
import type { SettingsEntry } from './settingsEntries';

/** What the page of a list says of its definitions: they cannot be read, or some files are faulty. */
function DefinitionNotice({ page, settings }: { page: DefinitionPageId; settings: Settings }) {
  const { t } = useTranslation();
  const { definitions } = settings;

  return definitions.status === 'unavailable' ? (
    <Alert tone="attention" title={t('settings.definitions.unreadable')}>
      {t('settings.definitions.unreadableHelp')}
    </Alert>
  ) : (
    <PageProblems page={page} definitions={definitions} />
  );
}

function NoDefinitions({ page }: { page: DefinitionPageId }) {
  const { t } = useTranslation();

  return (
    <EmptyState
      variant="inline"
      icon={settingsPageIcons[page]}
      title={t(`settings.definitions.empty.${page}`)}
      description={t('settings.definitions.emptyHelp', { folder: definitionFolder(page) })}
    />
  );
}

/** The list as a page of its own: on Narrow, and wherever there is no entry to show. */
export function ListPage({
  page,
  settings,
  entries,
}: {
  page: SettingsListPageId;
  settings: Settings;
  entries: readonly SettingsEntry[];
}) {
  const { t } = useTranslation();
  const definitionPage = isDefinitionPage(page) ? page : undefined;

  return (
    <>
      <PageIntro
        title={t(`settings.menu.pages.${page}`)}
        intro={t(`settings.menu.listIntros.${page}`)}
        aside={<ScopeLabel scope={page === 'agents' ? 'host' : 'project'} />}
        notices={
          definitionPage ? <DefinitionNotice page={definitionPage} settings={settings} /> : null
        }
      />
      <div className="pt-2">
        {entries.length > 0 ? (
          <div className="-mx-2">
            <EntryRows page={page} entries={entries} leadsOn />
          </div>
        ) : definitionPage && settings.definitions.status === 'available' ? (
          <NoDefinitions page={definitionPage} />
        ) : null}
      </div>
    </>
  );
}
