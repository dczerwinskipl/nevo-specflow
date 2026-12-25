import { createRoute, redirect, useParams } from '@tanstack/react-router';
import { appRoute } from '../../app/router/root';
import { isSettingsListPage, isSettingsPage } from './pages/settingsPages';
import { SettingsScreen } from './screen/SettingsScreen';
import { SettingsNotFound } from './screen/SettingsStates';

/**
 * Settings: one pathless layout spans its pages and their entries, so the screen stays mounted and
 * only its place changes. `/settings` is the General page.
 */
export const settingsLayoutRoute = createRoute({
  getParentRoute: () => appRoute,
  id: 'settings-layout',
  component: SettingsRouteScreen,
});
export const settingsRoute = createRoute({
  getParentRoute: () => settingsLayoutRoute,
  path: '/settings',
  beforeLoad: () => redirect({ to: '/settings/$page', params: { page: 'general' }, replace: true }),
});
export const settingsPageRoute = createRoute({
  getParentRoute: () => settingsLayoutRoute,
  path: '/settings/$page',
});
export const settingsItemRoute = createRoute({
  getParentRoute: () => settingsLayoutRoute,
  path: '/settings/$page/$item',
});
export const settingsAppRoutes = [
  settingsLayoutRoute.addChildren([settingsRoute, settingsPageRoute, settingsItemRoute]),
] as const;

function SettingsRouteScreen() {
  const { page, item } = useParams({ strict: false });
  // Only a list has entries: anything after another page leads nowhere.
  if (!isSettingsPage(page) || (item !== undefined && !isSettingsListPage(page))) {
    return <SettingsNotFound />;
  }

  return <SettingsScreen place={{ page, item }} />;
}
