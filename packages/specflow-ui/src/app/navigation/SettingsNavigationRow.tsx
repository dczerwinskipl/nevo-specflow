import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { Settings } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NavigationRow } from '@nevo/ui';
import { isSettingsPath, settingsPageOf, SettingsPagesMenu } from '../../features/settings';

/**
 * Settings, the last entry of the navigation: its pages open under it, the way the latest Sessions
 * open under Sessions. Open inside Settings, collapsed elsewhere, until the user says otherwise.
 */
export function SettingsNavigationRow({ pathname }: { pathname: string }) {
  const { t } = useTranslation();
  const inSettings = isSettingsPath(pathname);
  const page = useRouterState({ select: ({ location }) => settingsPageOf(location) });
  const [disclosure, setDisclosure] = useState({ inSettings, expanded: inSettings });
  if (disclosure.inSettings !== inSettings) {
    setDisclosure({ inSettings, expanded: inSettings });
  }

  const { expanded } = disclosure;
  const setExpanded = (next: boolean) => setDisclosure({ inSettings, expanded: next });
  // In a low window the current page can stand below the visible part of the menu.
  const pages = useRef<HTMLDivElement>(null);
  useEffect(() => {
    pages.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [page]);

  const active = inSettings && !expanded;
  const label = t('settings.title');

  return (
    <NavigationRow
      selectionTreatment="surface"
      label={label}
      icon={Settings}
      active={active}
      renderLink={(children, className) => (
        <Link
          to="/settings"
          className={className}
          activeOptions={{ exact: true }}
          aria-current={active ? 'page' : undefined}
          onClick={(event: MouseEvent) => {
            // Already here: show the pages instead of leaving the open one for the first.
            if (inSettings && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
              event.preventDefault();
              setExpanded(true);
            }
          }}
        >
          {children}
        </Link>
      )}
      disclosure={{
        expanded,
        label: t(expanded ? 'settings.menu.collapse' : 'settings.menu.expand'),
        onToggle: () => setExpanded(!expanded),
        content: (
          <div ref={pages} className="ml-4 border-l border-divider py-1 pl-2">
            <SettingsPagesMenu current={page} />
          </div>
        ),
      }}
    />
  );
}
