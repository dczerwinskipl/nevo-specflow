import { createRoute } from '@tanstack/react-router';

import { appRoute } from '../../app/router/root';
import { NotificationsPage } from './NotificationsPage';

export const accountNotificationsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/account/notifications',
  component: NotificationsPage,
});

export const notificationsAppRoutes = [accountNotificationsRoute] as const;
