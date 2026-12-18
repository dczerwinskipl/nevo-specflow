import { useWorkspaceLabels } from '../../../app/navigation/useWorkspaceLabels';
import { FeatureUnavailable } from '../../../app/errors/FeatureUnavailable';
import { LoadingPresentation } from '../../../app/loading/LoadingPresentation';
import type { ReactNode } from 'react';
import {
  Alert,
  AppContent,
  AppContentContainer,
  AppWorkspace,
  AppWorkspaceBody,
  Button,
  Typography,
  WorkspaceHeader,
  type IconGlyph,
  type WorkspaceHeaderAction,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useSpecificationWorkspace } from '../read-model/useSpecificationWorkspace';
import {
  unreadableCauseOf,
  unreadableCauseOfSection,
  unreadableCopy,
} from '../../../shared/unreadable/unreadable';
import type { SpecificationSectionId, SpecificationWorkspaceData } from '../read-model/model';
import {
  ApplicationLocationIdentity,
  ViewPageTitle,
  type ApplicationView,
} from '../../../app/navigation/ApplicationLocation';

const sectionViews = {
  tasks: 'tasks',
  documents: 'documents',
  sessions: 'sessions',
  activity: 'overview',
  repository: 'repository',
  changes: 'changes',
} as const satisfies Record<SpecificationSectionId, ApplicationView>;

/**
 * Temporary aggregate adapter for routed feature lists that do not yet have
 * independent Runtime list endpoints. Never use this for a resource Detail page.
 */
export function SpecificationAggregatePage({
  specId,
  title,
  icon,
  section,
  children,
  loading,
  loadingShape = 'list',
  ownSource = false,
  sectionGate = true,
  headerActions,
  secondary,
  hideMobilePageTitle = false,
}: {
  loading?: ReactNode;
  icon?: IconGlyph;
  /**
   * The screen reads its own source (the Sessions list reads the Session list read): the workspace
   * section's availability does not replace it, and a transient workspace failure shows no stale
   * notice for data the screen does not show.
   */
  ownSource?: boolean;
  /**
   * `false`: the section's availability does not replace the content, which does not depend on
   * the section's projection (the Repository reads its own Git sources). Read failures, Retry and
   * the stale notice stay as for any section.
   */
  sectionGate?: boolean;
  loadingShape?: 'list' | 'summary';
  specId: string;
  title: string;
  section?: SpecificationSectionId;
  headerActions?: (
    data?: SpecificationWorkspaceData,
  ) => readonly WorkspaceHeaderAction[] | undefined;
  /**
   * The screen's declarative `AppWorkspace.Secondary` (the Repository's commit history), beside
   * the content on split layouts. The screen owns its `AppWorkspaceProvider` and its header toggle.
   */
  secondary?: ReactNode;
  /** Keep the semantic `<h1>` for focus/a11y while hiding the visual duplicate on mobile where WorkspaceHeader shows the title. */
  hideMobilePageTitle?: boolean;
  children: (data: SpecificationWorkspaceData) => ReactNode;
}) {
  const { t } = useTranslation();
  const workspaceLabels = useWorkspaceLabels(title);
  const query = useSpecificationWorkspace(specId);
  const resolvedActions = headerActions?.(query.data);
  const availability =
    section && !ownSource && sectionGate ? query.data?.sectionAvailability?.[section] : undefined;
  const accessDenied = query.errorStatus === 403;
  const sectionDenied = availability === 'forbidden';
  const deniedCopy = {
    title: t('specification.resourceAccessDeniedTitle'),
    message: t('specification.resourceAccessDeniedDescription'),
  };
  // Why the read failed, in plain words; a section the Runtime could not read is `source`.
  const failedCopy = unreadableCopy(unreadableCauseOf(query.error));
  const unavailableCopy = { title: t(failedCopy.title), message: t(failedCopy.description) };
  const sourceCopy = unreadableCopy(
    unreadableCauseOfSection(section && query.data?.sectionUnavailableReason?.[section]),
  );
  const notFoundCopy = {
    title: t('specification.notFoundTitle'),
    message: t('specification.notFoundDescription', { id: specId }),
  };
  const errorCopy = accessDenied
    ? deniedCopy
    : query.isDomainNotFound
      ? notFoundCopy
      : unavailableCopy;
  const blockingError = [401, 403, 404].includes(query.errorStatus ?? 0);
  const mustShowError = query.isError && (blockingError || (!query.data && !ownSource));
  // Keep the last successful projection for transient failures, but identify it
  // as stale and let the user retry. Auth and not-found errors remain blocking.
  const showingStaleData = query.isError && Boolean(query.data) && !mustShowError && !ownSource;
  const sectionCopy = sectionDenied
    ? deniedCopy
    : { title: t(sourceCopy.title), message: t(sourceCopy.description) };
  const sectionNotInRuntime =
    availability === 'unavailable' &&
    section !== undefined &&
    query.data?.sectionUnavailableReason?.[section] === 'not_implemented';

  return (
    <AppWorkspace labels={workspaceLabels} split="primary">
      <AppWorkspace.Primary
        header={
          <WorkspaceHeader
            title={title}
            as="span"
            {...(icon ? { icon } : {})}
            {...(resolvedActions && resolvedActions.length > 0
              ? { actions: [...resolvedActions] }
              : {})}
            identityContent={
              <ApplicationLocationIdentity
                title={title}
                specId={specId}
                view={sectionViews[section ?? 'activity']}
              />
            }
          />
        }
      >
        <AppContent className="w-content-xwide max-w-full">
          <AppWorkspaceBody scroll="area" contentClassName="py-6">
            <AppContentContainer align="start" size="full">
              <ViewPageTitle
                className={hideMobilePageTitle ? 'sr-only md:not-sr-only md:mb-6' : 'mb-6'}
              >
                {title}
              </ViewPageTitle>
              {query.isPending || (ownSource && query.isError && !query.data && !blockingError) ? (
                loading !== undefined ? (
                  loading
                ) : (
                  <LoadingPresentation
                    shape={loadingShape}
                    label={t('specification.loadingWorkspace', { id: specId })}
                    fetching={query.fetchStatus !== 'paused' && Boolean(specId)}
                  />
                )
              ) : mustShowError ? (
                <Alert role="alert" tone="attention" title={errorCopy.title}>
                  <Typography variant="body-sm">{errorCopy.message}</Typography>
                  <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
                    {t('common.retry')}
                  </Button>
                </Alert>
              ) : (
                <>
                  {showingStaleData ? (
                    <Alert role="status" tone="attention" title={t('specification.staleDataTitle')}>
                      <Typography variant="body-sm">
                        {t('specification.staleDataDescription')}
                      </Typography>
                      <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
                        {t('common.retry')}
                      </Button>
                    </Alert>
                  ) : null}
                  {sectionNotInRuntime ? (
                    <FeatureUnavailable />
                  ) : availability && availability !== 'available' ? (
                    <Alert role="status" tone="attention" title={sectionCopy.title}>
                      <Typography variant="body-sm">{sectionCopy.message}</Typography>
                      {sectionDenied ? null : (
                        <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
                          {t('common.retry')}
                        </Button>
                      )}
                    </Alert>
                  ) : query.data ? (
                    children(query.data)
                  ) : null}
                </>
              )}
            </AppContentContainer>
          </AppWorkspaceBody>
        </AppContent>
      </AppWorkspace.Primary>
      {secondary}
    </AppWorkspace>
  );
}
