import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import { AccountMenu as NevoAccountMenu, MenuItem, MenuSeparator, ThemeMenuItems } from '@nevo/ui';
import { useNavigate } from '@tanstack/react-router';
import { Bell } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { deletePushSubscription } from '../features/notifications/api';
import { unsubscribeCurrentBrowser } from '../features/notifications/pushBrowser';
import { LocaleMenuItems } from '../i18n';

const CURRENT_SUBSCRIPTION_STORAGE_KEY = 'nevo-specflow.push-subscription-id';

async function cleanupPushOnSignOut(): Promise<void> {
  try {
    const id = window.localStorage.getItem(CURRENT_SUBSCRIPTION_STORAGE_KEY);
    if (id) {
      await deletePushSubscription(id).catch(() => undefined);
      window.localStorage.removeItem(CURRENT_SUBSCRIPTION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors on sign-out.
  }

  await unsubscribeCurrentBrowser().catch(() => undefined);
}

export function AccountMenu({
  session,
  onSignOut,
}: {
  readonly session: AuthSessionResponse;
  readonly onSignOut: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const userName = session.user?.name ?? t('account.localAccess');

  const handleSignOut = async () => {
    await cleanupPushOnSignOut();
    await onSignOut();
  };

  return (
    <NevoAccountMenu
      labels={{
        openMenu: t('account.openMenu', { name: userName }),
        menu: t('account.menu'),
        signOut: t('account.signOut'),
      }}
      userName={userName}
      onSignOut={session.authenticated ? () => void handleSignOut() : undefined}
    >
      <MenuItem onSelect={() => void navigate({ to: '/account/notifications' })}>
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
  );
}
