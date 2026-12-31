import type { ReactNode } from 'react';
import {
  AppContent,
  AppContentContainer,
  AppWorkspace,
  AppWorkspaceBody,
  BreadcrumbItem,
  Breadcrumbs,
  Icon,
  WorkspaceHeader,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { ViewPageTitle } from '../../../app/navigation/ApplicationLocation';
import { LocationLink } from '../../../app/navigation/LocationLink';
import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import { WorkspaceVisitScroll } from '../../../app/navigation/WorkspaceVisitScroll';
import { productIcons } from '../../../shared/product-icons';

/** The Repository of the project, or its list of branches: the whole way when wide, one name on Narrow. */
function Identity({ isBranches }: { readonly isBranches: boolean }) {
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const name = (
    <span className="flex items-center gap-2">
      <Icon name={productIcons.projectRepository} size="sm" />
      {t('navigation.repository')}
    </span>
  );
  if (!supportsSplit) {
    return (
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon
          name={isBranches ? productIcons.repository : productIcons.projectRepository}
          size="md"
          className="text-action-primary"
        />
        <span className="truncate text-title-sm text-content-primary">
          {t(isBranches ? 'git.project.branches.title' : 'navigation.repository')}
        </span>
      </span>
    );
  }

  return (
    <Breadcrumbs label={t('applicationNavigation.location')}>
      {[
        <BreadcrumbItem key="repository" current={!isBranches}>
          {isBranches ? <LocationLink to="/repository">{name}</LocationLink> : name}
        </BreadcrumbItem>,
        ...(isBranches
          ? [
              <BreadcrumbItem key="branches" current>
                {t('git.project.branches.title')}
              </BreadcrumbItem>,
            ]
          : []),
      ]}
    </Breadcrumbs>
  );
}

/** One screen of the Repository of the project. */
export function ProjectRepositoryFrame({
  screen,
  onBack,
  children,
}: {
  readonly screen: 'repository' | 'branches';
  /** Narrow only: when wide the way back is in the header. */
  readonly onBack?: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const isBranches = screen === 'branches';
  const title = t(isBranches ? 'git.project.branches.title' : 'navigation.repository');
  const labels = useWorkspaceLabels(title);

  return (
    <AppWorkspace labels={labels}>
      <AppWorkspace.Primary
        header={
          <WorkspaceHeader
            as="span"
            title={title}
            identityContent={<Identity isBranches={isBranches} />}
          />
        }
        {...(onBack && !supportsSplit
          ? {
              back: {
                label: t('navigation.backTo', { parent: t('navigation.repository') }),
                onBack,
              },
            }
          : {})}
      >
        <AppContent className="w-full">
          <AppWorkspaceBody scroll="area" padding="page">
            <WorkspaceVisitScroll id={`project-${screen}`} />
            <AppContentContainer align="start" size="full">
              <ViewPageTitle className="sr-only">{title}</ViewPageTitle>
              <div className="grid max-w-content-narrow min-w-0 grid-cols-[minmax(0,1fr)]">
                {children}
              </div>
            </AppContentContainer>
          </AppWorkspaceBody>
        </AppContent>
      </AppWorkspace.Primary>
    </AppWorkspace>
  );
}
