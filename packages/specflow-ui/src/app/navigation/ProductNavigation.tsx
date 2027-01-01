import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  AppNavigationFrame,
  Button,
  NavigationList,
  NavigationRow,
  Typography,
  useAppNavigation,
} from '@nevo/ui';
import { NevoBrandLogo, defaultNevoBrand } from '@nevo/ui/brand';
import { Link, useRouterState } from '@tanstack/react-router';
import { StandaloneLink } from './LocationLink';
import { useTranslation } from 'react-i18next';
import { productIcons } from '../../shared/product-icons';
import {
  isDocumentationPath,
  productNavigationItems,
  showsNoSpecificationHint,
} from './productNavigationModel';
import { isProjectRepositoryPath } from './routeScope';
import { useSessionDisclosure, type SessionDisclosurePreferences } from './useSessionDisclosure';
import { useNavigationFocus } from './useNavigationFocus';
import { useHashSectionFocus } from './useHashSectionFocus';
import type { AuthStore } from '../../auth/store';
import { AccountMenu } from '../AccountMenu';
import { useChangeRequests, useOffersRepository } from '../../features/git/read-model';
import { useSpecificationNavigationSource } from '../../features/specs/overview/useSpecificationNavigationMetadata';
import { useSessionNavigationSummary } from '../../features/sessions/navigation/summary';
import { useSessionHomeSpecification } from '../../features/sessions/associations/useSessionHomeSpecification';
import { isSettingsPath, useOffersSettings } from '../../features/settings';
import { SettingsNavigationRow } from './SettingsNavigationRow';
import { ReturnToSpecificationRow } from './specification-context/ReturnToSpecificationRow';
import { addressSubject } from './specification-context/openSpecification';
import { useOpenSpecification } from './specification-context/useOpenSpecification';
import { SpecificationSwitcher } from './SpecificationSwitcher';
import { useNoSpecifications } from './useNoSpecifications';
import { SessionNavigationPreview } from '../../features/sessions/navigation/SessionNavigationPreview';

export function ProductNavigation({
  auth,
  onSignOut,
  sessionDisclosure,
}: {
  auth: AuthStore;
  onSignOut: () => void | Promise<void>;
  sessionDisclosure: SessionDisclosurePreferences;
}) {
  const { t } = useTranslation();
  const { closeNavigation } = useAppNavigation();
  const location = useRouterState({ select: (state) => state.location });
  const previousLocation = useRef(location);
  useEffect(() => {
    if (previousLocation.current === location) {
      return;
    }

    previousLocation.current = location;
    closeNavigation(() => document.querySelector<HTMLElement>('[data-workspace-active="true"] h1'));
  }, [closeNavigation, location]);
  const { specId: routeSpecId = null, sessionId = null } = addressSubject(location.pathname);
  // On a Session, the Specification its association names (only when the user may open it).
  const sessionHome = useSessionHomeSpecification(sessionId);
  // In Settings, Documentation and the project's Repository, the Specification they were opened
  // from (settings.md "The open Specification"): its card stays, with the way back in place of its
  // views.
  const inSettings = isSettingsPath(location.pathname);
  const inDocumentation = isDocumentationPath(location.pathname);
  const openSpecification = useOpenSpecification();
  const inRepository = isProjectRepositoryPath(location.pathname);
  const offersRepository = useOffersRepository();
  const kept = inSettings || inDocumentation || inRepository ? openSpecification : undefined;
  const activeSpecId = routeSpecId ?? sessionHome?.specId ?? null;
  const specId = activeSpecId ?? kept?.specId ?? null;
  const archived = sessionHome
    ? sessionHome.collection === 'archived'
    : location.search.collection === 'archive';
  const collection = kept?.collection ?? (archived ? ('archive' as const) : ('current' as const));
  const navigation = useSpecificationNavigationSource(specId);
  const identity = navigation.metadata;
  const summary = useSessionNavigationSummary(activeSpecId);
  const expanded = useSessionDisclosure(
    activeSpecId,
    summary,
    sessionDisclosure.preferences,
    sessionDisclosure.setExpanded,
  );
  const noSpecifications = useNoSpecifications();
  const settings = useOffersSettings() ? (
    <SettingsNavigationRow pathname={location.pathname} />
  ) : null;
  useNavigationFocus();
  useHashSectionFocus();
  const state = useSyncExternalStore(
    (listener) => auth.subscribe(listener),
    () => auth.getState(),
    () => auth.getState(),
  );
  // Read when the navigation opens a Specification and on return; the screens follow the checks.
  const changeRequests = useChangeRequests(activeSpecId ?? '', {
    enabled:
      activeSpecId !== null && (identity?.hasCheckout === true || identity?.isClosed === true),
  }).data;
  const views = productNavigationItems(
    specId,
    location.pathname,
    {
      checkout: identity?.hasCheckout,
      changeRequests:
        changeRequests?.status === 'available' && changeRequests.changeRequests.length > 0,
    },
    navigation.status !== 'loading',
    // A Session of the Specification: **Sesje** is the active view.
    sessionHome ? 'sessions' : undefined,
  );

  return (
    <AppNavigationFrame
      brand={<NevoBrandLogo {...defaultNevoBrand} product="SpecFlow" size="md" type="horizontal" />}
      footer={
        state.status === 'ready' ? (
          <AccountMenu session={state.session} onSignOut={onSignOut} />
        ) : null
      }
      label={t('navigation.product')}
    >
      <NavigationList>
        <NavigationRow
          selectionTreatment="surface"
          label={t('navigation.specifications')}
          icon={productIcons.specification.collection}
          active={!specId && location.pathname === '/'}
          renderLink={(children, className) => (
            <Link
              to="/"
              search={{ collection }}
              className={className}
              activeOptions={{ exact: true }}
              onClick={() => {
                if (location.pathname === '/') {
                  closeNavigation(() =>
                    document.querySelector<HTMLElement>('[data-workspace-active="true"] h1'),
                  );
                }
              }}
            >
              {children}
            </Link>
          )}
        />
        <NavigationRow
          selectionTreatment="surface"
          label={t('navigation.documentation')}
          icon={productIcons.documentation}
          active={inDocumentation}
          renderLink={(children, className) => (
            <Link to="/docs" className={className}>
              {children}
            </Link>
          )}
        />
        {offersRepository ? (
          <NavigationRow
            selectionTreatment="surface"
            label={t('navigation.repository')}
            icon={productIcons.projectRepository}
            active={inRepository}
            renderLink={(children, className) => (
              <Link to="/repository" className={className}>
                {children}
              </Link>
            )}
          />
        ) : null}
        {settings && !specId ? settings : null}
      </NavigationList>
      {specId ? (
        <section
          className="mt-5 min-w-0"
          aria-label={t('applicationNavigation.currentSpecification')}
        >
          <div className="rounded-control bg-surface-subtle" data-specification-switcher-surface>
            <SpecificationSwitcher
              specId={specId}
              title={identity?.title ?? t('specification.title')}
              displayKey={identity?.key}
              collection={collection}
              identityAvailable={Boolean(identity)}
              loading={navigation.status === 'loading'}
            />
            {navigation.status === 'failed' || navigation.status === 'denied' || identity?.stale ? (
              <Typography
                as="div"
                variant="body-sm"
                className="px-3 pb-2 text-content-secondary"
                role="status"
              >
                {t(
                  identity?.stale
                    ? 'applicationNavigation.staleContext'
                    : 'applicationNavigation.contextUnavailable',
                )}
                {navigation.status === 'failed' || identity?.stale ? (
                  <Button variant="ghost" size="sm" className="ml-1" onClick={navigation.retry}>
                    {t('common.retry')}
                  </Button>
                ) : null}
              </Typography>
            ) : null}
          </div>
          <NavigationList className="mt-2">
            {kept ? <ReturnToSpecificationRow open={kept} /> : null}
            {(kept ? [] : views).map((view) => (
              <NavigationRow
                selectionTreatment="surface"
                key={view.id}
                icon={view.icon}
                label={t(view.labelKey)}
                active={view.active}
                renderLink={(children, className) =>
                  view.to === null ? (
                    <span
                      aria-disabled="true"
                      className={className}
                      title={t('applicationNavigation.tasksUnavailable')}
                    >
                      {children}
                    </span>
                  ) : (
                    <Link
                      to={view.to}
                      params={{ specId }}
                      search={{ collection }}
                      className={className}
                      activeOptions={{ exact: view.id === 'overview' }}
                    >
                      {children}
                    </Link>
                  )
                }
                trailing={
                  view.id === 'sessions' && 'count' in summary && summary.count
                    ? t('applicationNavigation.activeCount', { count: summary.count })
                    : undefined
                }
                disclosure={
                  view.id === 'sessions' && 'entries' in summary && summary.entries.length
                    ? {
                        expanded,
                        label: t(
                          expanded
                            ? 'applicationNavigation.collapseSessions'
                            : 'applicationNavigation.expandSessions',
                        ),
                        onToggle: () => sessionDisclosure.setExpanded(specId, !expanded),
                        content: (
                          <SessionNavigationPreview
                            entries={summary.entries}
                            renderEntryLink={(sessionId, className, children) => (
                              // Full Session is canonical at the top-level route regardless
                              // of Runtime mode; see sessionDetailRoute's redirect.
                              <Link
                                to="/sessions/$sessionId"
                                params={{ sessionId }}
                                search={{ collection }}
                                className={className}
                              >
                                {children}
                              </Link>
                            )}
                          >
                            <StandaloneLink
                              to="/specs/$specId/sessions"
                              params={{ specId }}
                              search={{ collection }}
                            >
                              {t('applicationNavigation.allSessions')}
                            </StandaloneLink>
                          </SessionNavigationPreview>
                        ),
                      }
                    : undefined
                }
              />
            ))}
          </NavigationList>
          {!kept &&
          (summary.state === 'unknown' ||
            summary.state === 'unavailable' ||
            summary.state === 'partial' ||
            summary.state === 'stale') ? (
            <div className="px-2 py-1 text-body-sm text-content-secondary" role="status">
              {t(
                summary.state === 'stale'
                  ? 'applicationNavigation.staleActivity'
                  : summary.state === 'partial'
                    ? 'applicationNavigation.partialActivity'
                    : 'applicationNavigation.activityUnavailable',
              )}
              {summary.state === 'unavailable' && summary.canRetry ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-1"
                  onClick={() => void summary.retry()}
                >
                  {t('common.retry')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : showsNoSpecificationHint(location.pathname) && !noSpecifications ? (
        <Typography as="p" variant="body-sm" className="mt-5 text-content-secondary" role="note">
          <span className="block text-content-primary">
            {t('applicationNavigation.noSpecificationSelectedTitle')}
          </span>
          <span className="mt-1 block">
            {t('applicationNavigation.noSpecificationSelectedDescription')}
          </span>
        </Typography>
      ) : null}
      {settings && specId ? (
        <NavigationList className="mt-3 border-t border-divider pt-3">{settings}</NavigationList>
      ) : null}
    </AppNavigationFrame>
  );
}
