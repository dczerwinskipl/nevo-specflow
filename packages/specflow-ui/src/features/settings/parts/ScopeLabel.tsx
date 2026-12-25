import { Folder, Monitor, ServerCog } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Icon, type IconGlyph } from '@nevo/ui';

/** Whom a setting applies to: the team, the computer SpecFlow runs on, or everyone who opens it. */
export type SettingScope = 'project' | 'host' | 'server';

const icons: Record<SettingScope, IconGlyph> = {
  project: Folder,
  host: Monitor,
  server: ServerCog,
};

/** Whom a page, a section or one setting applies to. */
export function ScopeLabel({ scope }: { scope: SettingScope }) {
  const { t } = useTranslation();

  return (
    <span className="inline-flex items-center gap-1.5 text-body-sm whitespace-nowrap text-content-muted">
      <Icon name={icons[scope]} size="sm" />
      {t(`settings.scope.${scope}`)}
    </span>
  );
}
