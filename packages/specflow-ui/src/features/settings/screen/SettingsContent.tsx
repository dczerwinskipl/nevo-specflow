import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, useWorkspaceCapabilities } from '@nevo/ui';
import type { Settings } from '@nevo/specflow-contracts/settings';
import { useAgentPrograms } from '../agents/useAgentPrograms';
import { EntryProblems, PageProblems } from '../definitions/DefinitionProblems';
import { isDefinitionPage, problemsOf } from '../definitions/definitions';
import {
  isSettingsListPage,
  type SettingsPageId,
  type SettingsPlace,
} from '../pages/settingsPages';
import { CurrentPlaceProvider } from '../pages/settingsPlace';
import { PageNoticesProvider } from '../parts/PageNotices';
import { SettingFilesProvider } from '../parts/SettingOrigin';
import { EntryPane, EntryRows } from './EntryList';
import { ListPage } from './ListPage';
import { settingsEntries } from './settingsEntries';
import { SettingsFrame } from './SettingsFrame';
import { ConfigurationPage, EntryDetails } from './SettingsPageContent';
import { useSettingsBack } from './useSettingsBack';

/** Git and definitions are read again for every answer; roles are part of SpecFlow. */
const waitsForRestart = (page: SettingsPageId) =>
  page !== 'git' && page !== 'roles' && !isDefinitionPage(page);

function RestartNotice() {
  const { t } = useTranslation();

  return (
    <Alert tone="info" title={t('settings.states.restart')}>
      {t('settings.states.restartHelp')}
    </Alert>
  );
}

/** One place of Settings with its values. */
export function SettingsContent({
  place,
  settings,
  problem,
}: {
  place: SettingsPlace;
  settings: Settings;
  /** The values are of an earlier read: said before them. */
  problem?: ReactNode;
}) {
  const { page, item } = place;
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();
  // The agents' state is read only where it is shown: the read asks the programs.
  const programs = useAgentPrograms(settings, page === 'agents' || page === 'agent-roles');
  const entriesOf = (of: SettingsPageId) =>
    isSettingsListPage(of) ? settingsEntries(of, settings, programs, t) : [];
  const back = useSettingsBack(
    place,
    (target) =>
      entriesOf(target.page).find((entry) => entry.id === target.item)?.title ??
      t(`settings.menu.pages.${target.page}`),
  );
  const restart = settings.restartRequired && waitsForRestart(page) ? <RestartNotice /> : null;
  if (!isSettingsListPage(page)) {
    return (
      <CurrentPlaceProvider value={{ page }}>
        <SettingsFrame page={page} back={back}>
          <PageNoticesProvider
            value={
              <>
                {problem}
                {restart}
              </>
            }
          >
            <SettingFilesProvider value={settings.files}>
              <ConfigurationPage page={page} settings={settings} />
            </SettingFilesProvider>
          </PageNoticesProvider>
        </SettingsFrame>
      </CurrentPlaceProvider>
    );
  }

  const entries = entriesOf(page);
  // Wide shows the first entry beside the list; Narrow shows the list first.
  const openId =
    entries.length > 0 ? (item ?? (supportsSplit ? entries[0]?.id : undefined)) : undefined;
  const open = entries.find((entry) => entry.id === openId);
  const definitions =
    settings.definitions.status === 'available' ? settings.definitions : undefined;

  return (
    <CurrentPlaceProvider value={{ page, item: openId }}>
      <SettingsFrame
        page={page}
        item={open}
        back={back}
        list={
          entries.length > 0 ? (
            <EntryPane
              page={page}
              problems={
                definitions &&
                isDefinitionPage(page) &&
                problemsOf(definitions, page).length > 0 ? (
                  <PageProblems page={page} definitions={definitions} />
                ) : undefined
              }
            >
              <EntryRows page={page} entries={entries} selected={openId} />
            </EntryPane>
          ) : undefined
        }
      >
        <PageNoticesProvider
          value={
            <>
              {problem}
              {restart}
              {definitions && open?.file !== undefined ? (
                <EntryProblems definitions={definitions} file={open.file} />
              ) : null}
            </>
          }
        >
          {openId === undefined ? (
            <ListPage page={page} settings={settings} entries={entries} />
          ) : (
            <SettingFilesProvider value={settings.files}>
              <EntryDetails page={page} item={openId} settings={settings} programs={programs} />
            </SettingFilesProvider>
          )}
        </PageNoticesProvider>
      </SettingsFrame>
    </CurrentPlaceProvider>
  );
}
