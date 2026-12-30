import { useState } from 'react';
import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import { AccountMenu as NevoAccountMenu, MenuItem, MenuSeparator, ThemeMenuItems } from '@nevo/ui';
import { Bell } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { NotificationsDialog } from '../features/notifications/NotificationsDialog';
import { LocaleMenuItems } from '../i18n';

export function AccountMenu({
  session,
  onSignOut,
}: {
  readonly session: AuthSessionResponse;
  readonly onSignOut: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const userName = session.user?.name ?? t('account.localAccess');

  return (
    <>
      <NevoAccountMenu
        labels={{
          openMenu: t('account.openMenu', { name: userName }),
          menu: t('account.menu'),
          signOut: t('account.signOut'),
        }}
        userName={userName}
        onSignOut={session.authenticated ? () => void onSignOut() : undefined}
      >
        <MenuItem onSelect={() => setNotificationsOpen(true)}>
          <Bell className="h-4 w-4" />
          <span>{t('notifications.menuItem')}</span>
        </MenuItem>
        <MenuSeparator />
        <LocaleMenuItems />
        <MenuSeparator />
        <ThemeMenuItems
          labels={{
            theme: t('common.theme'),
            light: t('common.themeLight'),
            dark: t('common.themeDark'),
            system: t('common.themeSystem'),
          }}
        />
      </NevoAccountMenu>
      <NotificationsDialog open={notificationsOpen} onOpenChange={setNotificationsOpen} />
    </>
  );
}
