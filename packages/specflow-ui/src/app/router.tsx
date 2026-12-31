import {
  createOperationRoute,
  createSpecificationRoute,
  newSessionRoute,
} from '../features/specs/creation/routes';
import { createRoute, createRouter, type RouterHistory } from '@tanstack/react-router';

import type { NoteAction } from './navigation/noteAction';
import { authRoutes, loginRoute, runtimeUnavailableRoute } from '../auth/routes';
import {
  resolveAppAccess,
  resolveLoginAccess,
  safeReturnTo,
  type AppAccessDecision,
  type LoginAccessDecision,
} from '../auth/access';
import {
  specsAppRoutes,
  specsRootRoutes,
  specsRoute,
  specificationRoute,
  specificationIndexRoute,
  validateSpecificationSearch,
  specsForbiddenRoute,
} from '../features/specs/routes';
import { defaultSpecFlowServices } from '../services';
import { taskAppRoutes, specificationTaskRoute } from '../features/tasks/routes';
import { documentsAppRoutes } from '../features/documents/routes';
import { notesAppRoutes } from '../features/notes/routes';
import { sessionsAppRoutes } from '../features/sessions/routes';
import {
  managedSessionAppRoutes,
  managedSessionRootRoutes,
} from '../features/sessions/managed/routes';
import { gitAppRoutes, projectRepositoryAppRoutes } from '../features/git/routes';
import { docsAppRoutes } from '../features/docs/routes';
import { settingsAppRoutes } from '../features/settings/routes';
import { notificationsAppRoutes } from '../features/notifications/routes';
import type { SettingsFileVisit } from '../features/settings/files/fileVisit';
import type { SettingsPlace } from '../features/settings/pages/settingsPages';
import { createSpecFlowAppServices, type SpecFlowAppServices } from './dependencies';
import { UiPlaygroundScreen } from './screens';
import { NotFoundView } from './errors/NotFoundView';
import { RouteErrorView } from './errors/RouteErrorView';
import { rootRoute, appRoute, type SpecFlowRouterContext } from './router/root';
import {
  isProjectRepositoryPath,
  isScrollRestoredSpecificationPath,
} from './navigation/routeScope';

export {
  rootRoute,
  appRoute,
  loginRoute,
  runtimeUnavailableRoute,
  specsRoute,
  specificationRoute,
  specificationTaskRoute,
  validateSpecificationSearch,
  specsForbiddenRoute,
  resolveAppAccess,
  resolveLoginAccess,
  safeReturnTo,
  type SpecFlowRouterContext,
  type AppAccessDecision,
  type LoginAccessDecision,
};

export const uiPlaygroundRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/ui-playground',
  component: UiPlaygroundScreen,
});

export const routeTree = rootRoute.addChildren([
  ...authRoutes,
  ...specsRootRoutes,
  ...managedSessionRootRoutes,
  appRoute.addChildren([
    ...managedSessionAppRoutes,
    ...specsAppRoutes,
    createSpecificationRoute,
    createOperationRoute,
    specificationRoute.addChildren([
      specificationIndexRoute,
      ...taskAppRoutes,
      ...documentsAppRoutes,
      ...notesAppRoutes,
      ...sessionsAppRoutes,
      newSessionRoute,
      ...gitAppRoutes,
    ]),
    ...docsAppRoutes,
    ...projectRepositoryAppRoutes,
    ...settingsAppRoutes,
    ...notificationsAppRoutes,
    uiPlaygroundRoute,
  ]),
]);

export function createSpecFlowRouter(
  history?: RouterHistory,
  services: SpecFlowAppServices = createSpecFlowAppServices(),
) {
  const context: SpecFlowRouterContext = {
    services,
    auth: services.authStore,
  };

  return createRouter({
    routeTree,
    context,
    defaultErrorComponent: RouteErrorView,
    defaultNotFoundComponent: NotFoundView,
    // Defects reach the console (no remote telemetry in a local product); the boundary shows a generic screen.
    defaultOnCatch: (error) => console.error('Route render failed', error),
    // Overview, Tasks list, Task page, and the project's Repository: a Back to them returns at their scroll (per history
    // entry, kept across a reload). Not app-wide, where it would set the scroll of screens that
    // restore their own.
    scrollRestoration: ({ location: { pathname } }) =>
      isScrollRestoredSpecificationPath(pathname) || isProjectRepositoryPath(pathname),
    ...(history ? { history } : {}),
  });
}

export const router = createSpecFlowRouter(undefined, defaultSpecFlowServices);

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createSpecFlowRouter>;
  }
  interface HistoryState {
    /** Primary location that promoted a Document Preview or list item to Full. */
    specflowDocumentReturnTo?: 'overview';
    /**
     * The history index of that Overview visit: a Back that finds it as the previous entry steps
     * there (the visit returns as it was left) instead of pushing a new Overview.
     */
    specflowDocumentReturnIndex?: number;
    /** The screen a Task page was opened from: its Back and its trail's parent name it. */
    specflowTaskReturnTo?: 'overview' | 'tasks';
    /**
     * The history index of that visit: a Back that finds it as the previous entry steps there (the
     * Overview at its scroll, the Tasks page with its filter) instead of pushing a new one.
     */
    specflowTaskReturnIndex?: number;
    /** The dialog the Notes page opens with; the page drops it, so a reload or Back does not. */
    specflowNoteAction?: NoteAction;
    /** The Repository page opens with Update branch; the page drops it, so a reload or Back does not. */
    specflowUpdateBranch?: true;
    /** The Repository page opens with Create pull request; dropped in the same way. */
    specflowCreateChangeRequest?: true;
    /**
     * The screen of the project's Repository that another one was opened from, and the history index
     * of that visit: its Back steps there.
     */
    specflowRepositoryReturn?: {
      readonly to: 'repository' | 'branches';
      readonly index: number;
    };
    /** The CI/CD page opens the merge of the pull request in its address; dropped in the same way. */
    specflowMergeChangeRequest?: true;
    /** A Back reached this screen by navigating: its title takes the focus. */
    specflowFocusTitle?: boolean;
    /** The place of Settings a link was followed from, with the history index of that visit. */
    specflowSettingsReturnTo?: SettingsPlace & { readonly index?: number };
    /** How a file of Settings was opened; the page it was opened from is in its address. */
    specflowSettingsFile?: SettingsFileVisit;
  }
}
