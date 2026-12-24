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
import { Link, useMatch, useRouterState } from '@tanstack/react-router';
import { StandaloneLink } from './LocationLink';
import { useTranslation } from 'react-i18next';
import { productIcons } from '../../shared/product-icons';
import {
  isDocumentationPath,
  productNavigationItems,
  showsNoSpecificationHint,
} from './productNavigationModel';
import { useSessionDisclosure, type SessionDisclosurePreferences } from './useSessionDisclosure';
import { useNavigationFocus } from './useNavigationFocus';
import { useHashSectionFocus } from './useHashSectionFocus';
import type { AuthStore } from '../../auth/store';
import { AccountMenu } from '../AccountMenu';
import { useSpecificationNavigationSource } from '../../features/specs/overview/useSpecificationNavigationMetadata';
import { useSessionNavigationSummary } from '../../features/sessions/navigation/summary';
import { useSessionHomeSpecification } from '../../features/sessions/associations/useSessionHomeSpecification';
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
  const routeSpecId =
    useMatch({
      from: '/_app/specs/$specId',
      shouldThrow: false,
      select: (match) => match.params.specId,
    }) ?? null;
  const sessionId =
    useMatch({
      from: '/_app/sessions/$sessionId',
      shouldThrow: false,
      select: (match) => match.params.sessionId,
    }) ?? null;
  // On a Session, the Specification its association names (only when the user may open it); no
  // "last opened Specification" is remembered (interaction-model.md, "Starting a Session and the
  // navigator").
  const sessionHome = useSessionHomeSpecification(routeSpecId ? null : sessionId);
  const specId = routeSpecId ?? sessionHome?.specId ?? null;
  const collection = sessionHome
    ? sessionHome.collection === 'archived'
      ? ('archive' as const)
      : ('current' as const)
    : location.search.collection === 'archive'
      ? ('archive' as const)
      : ('current' as const);
  const navigation = useSpecificationNavigationSource(specId);
  const identity = navigation.metadata;
  const summary = useSessionNavigationSummary(specId);
  const expanded = useSessionDisclosure(
    specId,
    summary,
    sessionDisclosure.preferences,
    sessionDisclosure.setExpanded,
  );
  const noSpecifications = useNoSpecifications();
  useNavigationFocus();
  useHashSectionFocus();
  const state = useSyncExternalStore(
    (listener) => auth.subscribe(listener),
    () => auth.getState(),
    () => auth.getState(),
  );
  const views = productNavigationItems(
    specId,
    location.pathname,
    { git: identity?.hasGit, checkout: identity?.hasCheckout },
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
          active={!specId && isDocumentationPath(location.pathname)}
          renderLink={(children, className) => (
            <Link to="/docs" className={className}>
              {children}
            </Link>
          )}
        />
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
            {views.map((view) => (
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
                      search={
                        view.id === 'changes' ? { collection, source: 'base' } : { collection }
                      }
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
          {summary.state === 'unknown' ||
          summary.state === 'unavailable' ||
          summary.state === 'partial' ||
          summary.state === 'stale' ? (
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
    </AppNavigationFrame>
  );
}
