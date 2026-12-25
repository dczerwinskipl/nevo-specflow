import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppContent,
  AppWorkspace,
  AppWorkspaceBody,
  BreadcrumbItem,
  ScrollArea,
  WorkspaceHeader,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import { LocationLink } from '../../../app/navigation/LocationLink';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import type { SettingsPageId } from '../pages/settingsPages';
import { SettingsLocation } from './SettingsLocation';
import { VisitScroll } from './VisitScroll';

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
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const title = t('settings.title');
  const pageTitle = t(`settings.menu.pages.${page}`);
  const labels = useWorkspaceLabels(title);
  // A new visit starts at its top; Back and Forward find it as it was left (`VisitScroll`).
  const contentKey = `${page}/${item?.id ?? ''}`;
  const identity = (
    <SettingsLocation narrow={back ? pageTitle : title}>
      {[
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
    </SettingsLocation>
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
              <ScrollArea
                key={contentKey}
                viewportRef={setViewport}
                className="min-h-0 w-full flex-1"
                contentClassName="px-8 py-6"
              >
                <VisitScroll viewport={viewport} />
                <div className="@container/settings w-full">{children}</div>
              </ScrollArea>
            </div>
          ) : (
            <AppWorkspaceBody key={contentKey}>
              <VisitScroll viewport={null} />
              <div className="@container/settings">{children}</div>
            </AppWorkspaceBody>
          )}
        </AppContent>
      </AppWorkspace.Primary>
    </AppWorkspace>
  );
}
