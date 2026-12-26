import { useEffect, useRef, useSyncExternalStore } from 'react';
import { VisitStateProvider } from '../VisitStateProvider';
import { authSessionIdentity } from '../../auth/store';
import {
  createRootRouteWithContext,
  createRoute,
  Outlet,
  redirect,
  useRouter,
} from '@tanstack/react-router';
import type { AuthStore } from '../../auth/store';
import { resolveAppAccess, safeReturnTo } from '../../auth/access';
import type { SpecFlowAppServices } from '../dependencies';
import { SpecFlowShell } from '../SpecFlowShell';

export interface SpecFlowRouterContext {
  readonly services: SpecFlowAppServices;
  readonly auth: AuthStore;
}

export const rootRoute = createRootRouteWithContext<SpecFlowRouterContext>()({
  component: RootRouteContent,
});

function RootRouteContent() {
  const { services } = rootRoute.useRouteContext();
  const router = useRouter();

  useEffect(
    () =>
      services.authRecovery.subscribe((result) => {
        const current = router.state.location;
        const returnTo = safeReturnTo(`${current.pathname}${current.searchStr}${current.hash}`);
        if (result === 'login') {
          void router.navigate({ to: '/login', search: { returnTo }, replace: true });
        } else {
          void router.navigate({ to: '/runtime-unavailable', search: { returnTo }, replace: true });
        }
      }),
    [services.authRecovery, router],
  );

  return <Outlet />;
}

/** Leaves for the sign-in, or says that the Runtime does not answer, before a page of the product. */
export async function requireAppAccess({
  context,
  location,
}: {
  context: SpecFlowRouterContext;
  location: { pathname: string; searchStr: string; hash: string };
}): Promise<void> {
  const returnTo = safeReturnTo(`${location.pathname}${location.searchStr}${location.hash}`);
  const decision = await resolveAppAccess(context.auth, returnTo);

  if (decision.kind === 'runtime-unavailable') {
    redirect({
      to: '/runtime-unavailable',
      search: { returnTo: decision.returnTo },
      throw: true,
    });
  }

  if (decision.kind === 'login') {
    redirect({
      to: '/login',
      search: { returnTo: decision.returnTo },
      throw: true,
    });
  }
}

export const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: '_app',
  beforeLoad: requireAppAccess,
  component: AppRouteLayout,
});

function AppRouteLayout() {
  const { auth } = appRoute.useRouteContext();
  const authState = useSyncExternalStore(
    (listener) => auth.subscribe(listener),
    () => auth.getState(),
  );
  const priorIdentity = useRef('initial');
  if (authState.status === 'ready') {
    priorIdentity.current = authSessionIdentity(authState.session);
  } else if (authState.status === 'loading' && authState.reason === 'logout') {
    priorIdentity.current = 'logout';
  }

  const identity = priorIdentity.current;

  return (
    <VisitStateProvider key={identity}>
      <SpecFlowShell auth={auth}>
        <Outlet />
      </SpecFlowShell>
    </VisitStateProvider>
  );
}
