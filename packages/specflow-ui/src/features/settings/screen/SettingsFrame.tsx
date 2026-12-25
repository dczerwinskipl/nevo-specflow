import type { ReactNode } from 'react';
import { Settings as SettingsGlyph } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  AppContent,
  AppWorkspace,
  AppWorkspaceBody,
  BreadcrumbItem,
  Breadcrumbs,
  Icon,
  WorkspaceHeader,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import { LocationLink } from '../../../app/navigation/LocationLink';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import type { SettingsPageId } from '../pages/settingsPages';

/** One page of Settings: the location above, and the page with its list beside it when it has one. */
export function SettingsFrame({
  page,
  item,
  list,
  back,
  children,
}: {
  page: SettingsPageId;
  /** The open entry of a page with a list. */
  item?: { readonly id: string; readonly title: string };
  /** Wide only. */
  list?: ReactNode;
  back?: { readonly label: string; readonly onBack: () => void };
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const title = t('settings.title');
  const pageTitle = t(`settings.menu.pages.${page}`);
  const labels = useWorkspaceLabels(title);
  // A new place starts at its top.
  const contentKey = `${page}/${item?.id ?? ''}`;
  const identity = supportsSplit ? (
    <Breadcrumbs label={t('applicationNavigation.location')}>
      {[
        <BreadcrumbItem key="settings">
          <span className="flex items-center gap-2">
            <Icon name={SettingsGlyph} size="sm" />
            {title}
          </span>
        </BreadcrumbItem>,
        <BreadcrumbItem key="page" current={!item}>
          {item ? (
            <LocationLink
              to="/settings/$page"
              params={{ page }}
              className="hover:text-content-link"
            >
              {pageTitle}
            </LocationLink>
          ) : (
            pageTitle
          )}
        </BreadcrumbItem>,
        ...(item
          ? [
              <BreadcrumbItem key="item" current>
                {item.title}
              </BreadcrumbItem>,
            ]
          : []),
      ]}
    </Breadcrumbs>
  ) : (
    <span className="flex min-w-0 items-center gap-2.5">
      <Icon name={SettingsGlyph} size="md" className="text-action-primary" />
      <span className="truncate text-title-sm text-content-primary">
        {back ? pageTitle : title}
      </span>
    </span>
  );

  return (
    <AppWorkspace fit="bounded" scroll={supportsSplit ? 'content' : 'workspace'} labels={labels}>
      <AppWorkspace.Primary
        header={<WorkspaceHeader as="span" title={title} identityContent={identity} />}
        back={back}
      >
        <AppContent className="w-full">
          {supportsSplit ? (
            <div className="flex min-h-0 flex-1">
              {list ? (
                <div className="flex min-h-0 w-72 shrink-0 flex-col border-r border-divider">
                  {list}
                </div>
              ) : null}
              <AppWorkspaceBody key={contentKey} scroll="area" contentClassName="px-8 py-6">
                <div className="@container/settings w-full max-w-content-form">{children}</div>
              </AppWorkspaceBody>
            </div>
          ) : (
            <AppWorkspaceBody key={contentKey}>
              <div className="@container/settings">{children}</div>
            </AppWorkspaceBody>
          )}
        </AppContent>
      </AppWorkspace.Primary>
    </AppWorkspace>
  );
}
