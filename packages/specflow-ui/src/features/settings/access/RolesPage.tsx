import type { Settings } from '@nevo/specflow-contracts/settings';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { Lines } from '../parts/Chips';
import { PageIntro } from '../parts/PageIntro';
import { Section } from '../parts/Section';
import { SettingRow } from '../parts/SettingRow';
import { rolePermissions, type RolePermissions } from './permissions';
import { roleName } from './userRoles';

const summaries = {
  viewer: 'settings.access.roleText.viewer',
  developer: 'settings.access.roleText.developer',
  admin: 'settings.access.roleText.admin',
} as const;

function RoleSection({ role }: { role: RolePermissions }) {
  const { t, i18n } = useTranslation();
  const text = useMessage();
  const locale = i18n.resolvedLanguage;
  const summary = Object.hasOwn(summaries, role.id)
    ? t(summaries[role.id as keyof typeof summaries])
    : undefined;
  const more = role.extends
    ? t('settings.access.addsTo', { role: text(roleName(role.extends)) })
    : undefined;

  return (
    <Section
      title={text(roleName(role.id))}
      text={[summary, more].filter(Boolean).join(' ') || undefined}
    >
      {role.groups.map((group) => (
        <SettingRow
          key={group.label}
          label={t(group.label)}
          value={group.items
            .map((item, index) => (index > 0 ? t(item).toLocaleLowerCase(locale) : t(item)))
            .join(', ')}
        />
      ))}
      {role.other.length > 0 ? (
        <SettingRow
          label={t('settings.permissions.other')}
          value={<Lines items={role.other} />}
          code
        />
      ) : null}
    </Section>
  );
}

export function RolesPage({ settings }: { settings: Settings }) {
  const { t } = useTranslation();

  return (
    <>
      <PageIntro title={t('settings.menu.pages.roles')} intro={t('settings.access.rolesIntro')} />
      {rolePermissions(settings.roles).map((role) => (
        <RoleSection key={role.id} role={role} />
      ))}
    </>
  );
}
