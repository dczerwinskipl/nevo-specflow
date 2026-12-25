import type { Settings, SettingsUser } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { EmptyState, Icon } from '@nevo/ui';
import { UsersRound } from 'lucide-react';
import { useMessage } from '../../../i18n/message';
import { productIcons } from '../../../shared/product-icons';
import { Lines } from '../parts/Chips';
import { Named } from '../parts/Named';
import { PageIntro } from '../parts/PageIntro';
import { ScopeLabel } from '../parts/ScopeLabel';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { ConfigurationFiles } from '../parts/TechnicalDetails';
import { assignmentText } from './userRoles';

function UserRow({ user, settings }: { user: SettingsUser; settings: Settings }) {
  const { t } = useTranslation();
  const text = useMessage();
  const { signIn } = settings;
  const providerName = (id: string) =>
    signIn.oidc.find((provider) => provider.id === id)?.name ?? id;
  const isLocalUser = signIn.mode.value !== 'required' && signIn.localUserId === user.id;

  return (
    <SettingRow
      label={<Named icon={<Icon name={productIcons.ownerWorking} size="sm" />}>{user.name}</Named>}
      value={
        user.assignments.length > 0 ? (
          <Lines items={user.assignments.map((assignment) => text(assignmentText(assignment)))} />
        ) : (
          t('settings.access.noRole')
        )
      }
      muted={user.assignments.length === 0}
      help={
        <>
          {user.assignments.length === 0 ? <div>{t('settings.access.noRoleHelp')}</div> : null}
          {isLocalUser ? <div>{t('settings.access.localUser')}</div> : null}
          {user.passwordAccounts.length > 0 ? (
            <div>
              {t('settings.access.passwordAccounts', { names: user.passwordAccounts.join(', ') })}
            </div>
          ) : null}
          {user.oidcAccounts.map((account) => (
            <div key={`${account.providerId}/${account.email}`}>
              {providerName(account.providerId)}: {account.email}
            </div>
          ))}
        </>
      }
    />
  );
}

export function UsersPage({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const { items, yaml } = settings.users;

  return (
    <>
      <PageIntro
        title={t('settings.menu.pages.users')}
        intro={t('settings.access.usersIntro')}
        aside={<ScopeLabel scope="server" />}
      />
      {items.length > 0 ? (
        <Section title={t('settings.access.people')}>
          {items.map((user) => (
            <UserRow key={user.id} user={user} settings={settings} />
          ))}
        </Section>
      ) : (
        <EmptyState
          variant="inline"
          icon={UsersRound}
          title={t('settings.access.noUsers')}
          description={t('settings.access.noUsersHelp')}
        />
      )}
      <ConfigurationFiles
        files={settings.files}
        yaml={yaml}
        keys={['runtime.authentication.users', 'runtime.authorization.assignments']}
        host={t('settings.access.usersHostRule')}
      />
    </>
  );
}
