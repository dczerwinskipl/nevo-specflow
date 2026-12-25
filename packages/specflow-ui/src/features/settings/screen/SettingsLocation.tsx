import type { ReactElement } from 'react';
import { Settings as SettingsGlyph } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Breadcrumbs, BreadcrumbItem, Icon, useWorkspaceCapabilities } from '@nevo/ui';

/** Where in Settings the reader is, for the header: the whole way when wide, one name on Narrow. */
export function SettingsLocation({
  narrow,
  children,
}: {
  narrow: string;
  /** The way from Settings to here. */
  children: readonly ReactElement[];
}) {
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();

  return supportsSplit ? (
    <Breadcrumbs label={t('applicationNavigation.location')}>
      {[
        <BreadcrumbItem key="settings">
          <span className="flex items-center gap-2">
            <Icon name={SettingsGlyph} size="sm" />
            {t('settings.title')}
          </span>
        </BreadcrumbItem>,
        ...children,
      ]}
    </Breadcrumbs>
  ) : (
    <span className="flex min-w-0 items-center gap-2.5">
      <Icon name={SettingsGlyph} size="md" className="text-action-primary" />
      <span className="truncate text-title-sm text-content-primary">{narrow}</span>
    </span>
  );
}
