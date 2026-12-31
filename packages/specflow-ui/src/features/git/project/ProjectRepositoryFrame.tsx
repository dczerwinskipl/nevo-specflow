import type { MouseEvent, ReactNode } from 'react';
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
import { useProjectVisit, type ProjectScreen } from './visits';

const TITLES = {
  repository: 'navigation.repository',
  branches: 'git.project.branches.title',
  branch: 'git.project.branch.title',
} as const satisfies Record<ProjectScreen, string>;

type Visit = ReturnType<typeof useProjectVisit>;

/** The Repository of the project, or a screen of it: the whole way when wide, one name on Narrow. */
function Identity({
  screen,
  visit: { from, onBack },
}: {
  readonly screen: ProjectScreen;
  readonly visit: Visit;
}) {
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();
  if (!supportsSplit) {
    return (
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon
          name={screen === 'repository' ? productIcons.projectRepository : productIcons.repository}
          size="md"
          className="text-action-primary"
        />
        <span className="truncate text-title-sm text-content-primary">{t(TITLES[screen])}</span>
      </span>
    );
  }

  const name = (
    <span className="flex items-center gap-2">
      <Icon name={productIcons.projectRepository} size="sm" />
      {t('navigation.repository')}
    </span>
  );
  // The screen it was opened from returns as it was left; a new tab gets the address.
  const back = (event: MouseEvent) => {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault();
      onBack();
    }
  };

  const isFromBranches = screen === 'branch' && from === 'branches';

  return (
    <Breadcrumbs label={t('applicationNavigation.location')}>
      {[
        <BreadcrumbItem key="repository" current={screen === 'repository'}>
          {screen === 'repository' ? (
            name
          ) : (
            <LocationLink to="/repository" {...(isFromBranches ? {} : { onClick: back })}>
              {name}
            </LocationLink>
          )}
        </BreadcrumbItem>,
        ...(isFromBranches
          ? [
              <BreadcrumbItem key="branches">
                <LocationLink to="/repository/branches" onClick={back}>
                  {t(TITLES.branches)}
                </LocationLink>
              </BreadcrumbItem>,
            ]
          : []),
        ...(screen === 'repository'
          ? []
          : [
              <BreadcrumbItem key={screen} current>
                {t(TITLES[screen])}
              </BreadcrumbItem>,
            ]),
      ]}
    </Breadcrumbs>
  );
}

/** The content as a column beside the changes, as on the Branch page of a Specification. */
export interface FramePane {
  /** Of the column, and of the list beside it. */
  readonly width: number;
  readonly beside?: ReactNode;
  /** Another content starts at its own top. */
  readonly contentKey?: string;
  /** The `AppWorkspace.Secondary`; none on a phone. */
  readonly secondary: ReactNode;
}

/** One screen of the Repository of the project. */
export function ProjectRepositoryFrame({
  screen,
  pane,
  isEmpty = false,
  children,
}: {
  readonly screen: ProjectScreen;
  readonly pane?: FramePane | undefined;
  /** The content is one message, in the middle of all there is. */
  readonly isEmpty?: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const visit = useProjectVisit();
  const title = t(TITLES[screen]);
  const labels = useWorkspaceLabels(title);

  return (
    <AppWorkspace
      labels={labels}
      {...(pane
        ? {
            fit: 'available',
            split: 'balanced',
            primaryMaxPx: pane.beside ? 2 * pane.width : pane.width,
          }
        : isEmpty
          ? { scroll: 'content', fit: 'bounded' }
          : {})}
    >
      <AppWorkspace.Primary
        header={
          <WorkspaceHeader
            as="span"
            title={title}
            identityContent={<Identity screen={screen} visit={visit} />}
          />
        }
        // When wide the way back is in the header.
        {...(screen !== 'repository' && !supportsSplit
          ? {
              back: {
                label: t('navigation.backTo', { parent: t(TITLES[visit.from]) }),
                onBack: visit.onBack,
              },
            }
          : {})}
      >
        {isEmpty ? (
          <AppContent className="h-full w-full">
            <ViewPageTitle className="sr-only">{title}</ViewPageTitle>
            {children}
          </AppContent>
        ) : (
          <AppContent
            className={
              pane?.beside ? 'grid! w-full grid-cols-2 grid-rows-[minmax(0,1fr)]' : 'w-full'
            }
          >
            <AppWorkspaceBody
              key={pane?.contentKey}
              scroll="area"
              {...(pane ? {} : { padding: 'page' })}
            >
              <WorkspaceVisitScroll id={`project-${screen}`} />
              <AppContentContainer align="start" size="full">
                <ViewPageTitle className="sr-only">{title}</ViewPageTitle>
                {pane ? (
                  children
                ) : (
                  <div className="grid max-w-content-narrow min-w-0 grid-cols-[minmax(0,1fr)]">
                    {children}
                  </div>
                )}
              </AppContentContainer>
            </AppWorkspaceBody>
            {pane?.beside ? (
              <div className="flex min-h-0 min-w-0 flex-col border-l border-border-subtle">
                <AppWorkspaceBody scroll="area" scrollMemoryId="beside">
                  {pane.beside}
                </AppWorkspaceBody>
              </div>
            ) : null}
          </AppContent>
        )}
      </AppWorkspace.Primary>
      {pane?.secondary}
    </AppWorkspace>
  );
}
