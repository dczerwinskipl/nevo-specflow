import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { NavigationList, NavigationRow, Typography, cn } from '@nevo/ui';
import { settingsMenu, settingsPageIcons, type SettingsPageId } from './settingsPages';

/** The pages of Settings under its navigation entry, in their groups. */
export function SettingsPagesMenu({ current }: { current: SettingsPageId | undefined }) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-5 pt-2">
      {settingsMenu.map((group) => (
        <section key={group.id} aria-label={t(`settings.menu.groups.${group.id}`)}>
          <Typography as="div" variant="section-label" className="px-2 pb-1 text-content-muted">
            {t(`settings.menu.groups.${group.id}`)}
          </Typography>
          <NavigationList>
            {group.pages.map((page) => (
              <NavigationRow
                key={page}
                selectionTreatment="surface"
                label={t(`settings.menu.pages.${page}`)}
                icon={settingsPageIcons[page]}
                active={page === current}
                renderLink={(children, className) => (
                  <Link
                    to="/settings/$page"
                    params={{ page }}
                    // An entry or a file of the page has another address, which the link does not know.
                    aria-current={page === current ? 'page' : undefined}
                    className={cn(className, 'scroll-my-8')}
                  >
                    {children}
                  </Link>
                )}
              />
            ))}
          </NavigationList>
        </section>
      ))}
    </div>
  );
}
