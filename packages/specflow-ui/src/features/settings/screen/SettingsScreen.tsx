import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useWorkspaceCapabilities } from '@nevo/ui';
import { isApiError } from '../../../api';
import { agentName } from '../agents/agentPrograms';
import { isSettingsListPage, type SettingsPlace } from '../pages/settingsPages';
import { PageIntro } from '../parts/PageIntro';
import { useSettings } from '../read-model';
import { EntryPane } from './EntryList';
import { SettingsContent } from './SettingsContent';
import { SettingsFrame } from './SettingsFrame';
import {
  EntryRowsSkeleton,
  SettingsForbidden,
  SettingsListSkeleton,
  SettingsPageSkeleton,
  SettingsReadFailed,
} from './SettingsStates';

/** Opening a link of a page removes it, and the focus with it: the new page's title takes it. */
function useTitleFocus({ page, item }: SettingsPlace) {
  const place = `${page}/${item ?? ''}`;
  const previous = useRef(place);
  useEffect(() => {
    if (previous.current === place) {
      return;
    }

    previous.current = place;
    if (document.activeElement === null || document.activeElement === document.body) {
      document
        .querySelector<HTMLElement>('[data-workspace-active="true"] h1[data-page-title]')
        ?.focus();
    }
  }, [place]);
}

/** The layout of the place while the read runs; its title is there when the address tells it. */
function LoadingPage({ place: { page, item } }: { place: SettingsPlace }) {
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();
  if (!isSettingsListPage(page)) {
    return <SettingsPageSkeleton title={t(`settings.menu.pages.${page}`)} />;
  }

  if (item === undefined && !supportsSplit) {
    return <SettingsListSkeleton page={page} />;
  }

  return (
    <SettingsPageSkeleton
      title={page === 'agents' && item !== undefined ? agentName(item, undefined) : undefined}
    />
  );
}

/** Settings at one place: how the project is set up, read only. */
export function SettingsScreen({ place }: { place: SettingsPlace }) {
  const { data, error, isFetching, refetch } = useSettings();
  const { t } = useTranslation();
  useTitleFocus(place);
  if (isApiError(error) && error.kind === 'forbidden') {
    return <SettingsForbidden />;
  }

  const failed = error ? (
    <SettingsReadFailed
      error={error}
      stale={data !== undefined}
      retrying={isFetching}
      onRetry={() => void refetch()}
    />
  ) : undefined;
  if (data) {
    return <SettingsContent place={place} settings={data} problem={failed} />;
  }

  return (
    <SettingsFrame
      page={place.page}
      list={
        !failed && isSettingsListPage(place.page) ? (
          <EntryPane page={place.page}>
            <EntryRowsSkeleton />
          </EntryPane>
        ) : undefined
      }
    >
      {failed ? (
        <PageIntro title={t(`settings.menu.pages.${place.page}`)} notices={failed} />
      ) : (
        <LoadingPage place={place} />
      )}
    </SettingsFrame>
  );
}
