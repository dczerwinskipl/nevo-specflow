import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import { AccountMenu as NevoAccountMenu, MenuSeparator, ThemeMenuItems } from '@nevo/ui';
import { useTranslation } from 'react-i18next';

import { LocaleMenuItems } from '../i18n';

export function AccountMenu({
  session,
  onSignOut,
}: {
  readonly session: AuthSessionResponse;
  readonly onSignOut: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const userName = session.user?.name ?? t('account.localAccess');

  return (
    <NevoAccountMenu
      labels={{
        openMenu: t('account.openMenu', { name: userName }),
        menu: t('account.menu'),
        signOut: t('account.signOut'),
      }}
      userName={userName}
      onSignOut={session.authenticated ? () => void onSignOut() : undefined}
    >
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
