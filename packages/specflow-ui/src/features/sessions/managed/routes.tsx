import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { createRoute, redirect, useNavigate } from '@tanstack/react-router';
import { AppWorkspaceProvider } from '@nevo/ui';
import { parseArtifactAddress, type ArtifactAddress } from '@nevo/specflow-contracts/sessions';
import { appRoute, requireAppAccess, rootRoute } from '../../../app/router/root';
import { parseSpecificationCollection } from '../../../app/router/search';
import { useAppServices } from '../../../app/useAppServices';
import { NotificationProvider, useNotify } from '../../../shared/notifications/notifications';
import { ArtifactPage } from './artifacts/html/ArtifactPage';
import { SessionArtifactsProvider } from './artifacts/sessionArtifacts';
import { useAuthOwner } from './useAuthOwner';
import { associationContext } from '../associations/associationContext';
import {
  invalidateSpecificationSessions,
  sessionAssociationKeys,
  useSessionAssociation,
} from '../associations/queries';
import { homeSpecification } from '../associations/useSessionHomeSpecification';
import { ManagedSession } from './ManagedSession';
import { useSpecificationWorkspace } from '../../specs/read-model';
import { useSessionContextNavigation } from './useSessionContextNavigation';

/**
 * Retired standalone start (interaction-model.md, "Starting a Session and the navigator"): every
 * new Session starts from a Specification, so an old link or bookmark lands on the Specifications
 * list, without a toast.
 */
export const managedNewSessionRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/sessions/new',
  beforeLoad: () => redirect({ to: '/', search: { collection: 'current' }, replace: true }),
});

interface SessionSearch {
  readonly collection: ReturnType<typeof parseSpecificationCollection>;
  /** The artifact version (`<id>@<n>`) whose answer it opens at, from the artifact's own window. */
  readonly artifact?: string;
}

export const managedSessionRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/sessions/$sessionId',
  // The Specification's collection the Session was opened from; Context → Documents hands it on so
  // an archived Specification is not reopened under `current`.
  validateSearch: (search: Record<string, unknown>): SessionSearch => ({
    collection: parseSpecificationCollection(search),
    ...(parseArtifactAddress(`artifact:${String(search.artifact)}`)
      ? { artifact: String(search.artifact) }
      : {}),
  }),
  component: ManagedSessionRoute,
});
function ManagedSessionRoute() {
  const { sessionId } = managedSessionRoute.useParams();
  const { artifact } = managedSessionRoute.useSearch();
  const revealed = useMemo(() => parseArtifactAddress(`artifact:${artifact}`), [artifact]);

  return <ManagedSessionRouteView sessionId={sessionId} revealed={revealed} />;
}

/**
 * One version of an artifact, alone in its window: nothing of the application around it, so it can
 * stand beside the one with the conversation.
 */
export const artifactPageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sessions/$sessionId/artifacts/$artifactId/$version',
  beforeLoad: requireAppAccess,
  component: ArtifactPageRoute,
});

function ArtifactPageRoute() {
  const params = artifactPageRoute.useParams();
  const { sessionId, artifactId } = params;
  const version = Number(params.version);
  const { managedSessionsApi } = useAppServices();
  const owner = useAuthOwner() ?? 'unavailable';
  const navigate = useNavigate();

  return (
    <NotificationProvider>
      <SessionArtifactsProvider
        sessionId={sessionId}
        owner={owner}
        api={managedSessionsApi.artifacts}
        ready
      >
        <ArtifactPage
          artifactId={artifactId}
          version={version}
          onVersion={(next) =>
            void navigate({
              to: '/sessions/$sessionId/artifacts/$artifactId/$version',
              params: { sessionId, artifactId, version: String(next) },
              replace: true,
            })
          }
          onShowInConversation={() =>
            void navigate({
              to: '/sessions/$sessionId',
              params: { sessionId },
              search: { collection: 'current', artifact: `${artifactId}@${version}` },
            })
          }
        />
      </SessionArtifactsProvider>
    </NotificationProvider>
  );
}

/** The Session route's composition for one `sessionId`; the router keeps it mounted across ids. */
export function ManagedSessionRouteView({
  sessionId,
  revealed,
}: {
  sessionId: string;
  revealed?: ArtifactAddress | undefined;
}) {
  const services = useAppServices();
  const owner = useAuthOwner() ?? 'unavailable';
  const { onOpenSpecification, onOpenDocuments, onOpenDocumentation, onReviewChanges } =
    useSessionContextNavigation(sessionId);
  const association = useSessionAssociation(sessionId);
  const queryClient = useQueryClient();
  const { data, isError } = association;
  const sessionContext = useMemo(
    () =>
      associationContext(
        data ? { status: 'success', data } : isError ? { status: 'error' } : { status: 'pending' },
      ),
    [data, isError],
  );
  const navigate = useNavigate();
  const notify = useNotify();
  const { t } = useTranslation();
  const toSpecifications = () =>
    navigate({ to: '/', search: { collection: 'current' }, replace: true });
  const home = homeSpecification(data);
  // The Specification's uncommitted files as the Runtime reports them (only where its changes
  // view exists): the Session reads them again whenever a Turn ends before stating a count.
  const homeWorkspace = useSpecificationWorkspace(home?.specId ?? '', services.specificationApi);
  const uncommitted =
    homeWorkspace.data?.sectionAvailability?.changes === 'available'
      ? homeWorkspace.data.changes?.uncommitted
      : undefined;
  const refreshWorkspace = homeWorkspace.refetch;
  const workspaceChanges = useMemo(
    () =>
      uncommitted
        ? {
            count: uncommitted.length,
            // A failed read is not a new count.
            refresh: async () => !(await refreshWorkspace()).isError,
          }
        : undefined,
    [uncommitted, refreshWorkspace],
  );
  // A Session made for a workflow step shows what that step's workflow offers there.
  const workflowSpecification = home
    ? {
        specId: home.specId,
        collection: home.collection === 'archived' ? ('archive' as const) : ('current' as const),
      }
    : undefined;
  const onSessionChanged = () => {
    if (home) {
      void invalidateSpecificationSessions(queryClient, home.specId);
    }
  };

  const onSessionDeleted = () => {
    // The destination follows the association read when the delete succeeded
    // (full-session.md "Session actions"); `replace`: Back does not reopen the deleted Session.
    const destination = home
      ? navigate({
          to: '/specs/$specId/sessions',
          params: { specId: home.specId },
          search: { collection: home.collection === 'archived' ? 'archive' : 'current' },
          replace: true,
        })
      : toSpecifications();
    if (home) {
      void invalidateSpecificationSessions(queryClient, home.specId);
    }

    void destination.then(() => {
      queryClient.removeQueries({ queryKey: sessionAssociationKeys.read(sessionId), exact: true });
      notify(t('managedSession.sessionActions.deleted'));
      focusPrimaryHeading();
    });
  };

  // `browserHistory`: browser/Android Back steps back inside the Context/Work Secondary (sub-page →
  // parent → hide) before leaving the Session (secondary-navigation.md, "Browser and system Back").
  // `scopeKey`: the router keeps this component mounted from `/sessions/A` to `/sessions/B`, so the
  // provider would keep A's open tabs; the Session's identity scopes them.
  return (
    <AppWorkspaceProvider browserHistory scopeKey={`${owner}:${sessionId}`}>
      <ManagedSession
        key={owner + sessionId}
        api={services.managedSessionsApi}
        sessionId={sessionId}
        owner={owner}
        revealed={revealed}
        // The association read (seeded by a start here) is the one source of the Specification.
        sessionContext={sessionContext}
        onOpenSpecification={onOpenSpecification}
        onOpenDocuments={onOpenDocuments}
        onOpenDocumentation={onOpenDocumentation}
        onReviewChanges={onReviewChanges}
        workspaceChanges={workspaceChanges}
        {...(workflowSpecification ? { workflowSpecification } : {})}
        onSessionDeleted={onSessionDeleted}
        onSessionChanged={onSessionChanged}
        onGoToSpecifications={() => void toSpecifications()}
      />
    </AppWorkspaceProvider>
  );
}

/**
 * Focus lands on the destination's page heading after a deleted Session's screen is replaced
 * (full-session.md "Session actions"): the Primary `WorkspaceHeader` title, once it has rendered.
 */
function focusPrimaryHeading() {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('h1[data-workspace-header-title="true"]')?.focus();
  });
}

/** Outside the application's shell. */
export const managedSessionRootRoutes = [artifactPageRoute] as const;
export const managedSessionAppRoutes = [managedNewSessionRoute, managedSessionRoute] as const;
