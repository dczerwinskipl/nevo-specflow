import { createRoute, redirect, useParams, useSearch } from '@tanstack/react-router';
import { appRoute } from '../../app/router/root';
import { SettingsFileScreen } from './files/SettingsFileScreen';
import {
  isSettingsListPage,
  isSettingsPage,
  placeAddress,
  placeOfAddress,
} from './pages/settingsPages';
import { SettingsScreen } from './screen/SettingsScreen';
import { SettingsNotFound } from './screen/SettingsStates';

/**
 * Settings: one pathless layout spans its pages and their entries, so the screen stays mounted and
 * only its place changes. `/settings` is the General page. `files` is no page: it opens a Markdown
 * file of the project, and `from` names the place it was opened from.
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
export const settingsFileRoute = createRoute({
  getParentRoute: () => settingsLayoutRoute,
  path: '/settings/files/$',
  validateSearch: ({ from }: Record<string, unknown>): { from?: string } => {
    const place = placeOfAddress(from);

    return place ? { from: placeAddress(place) } : {};
  },
});
export const settingsAppRoutes = [
  settingsLayoutRoute.addChildren([
    settingsRoute,
    settingsPageRoute,
    settingsItemRoute,
    settingsFileRoute,
  ]),
] as const;

function SettingsRouteScreen() {
  const { page, item, _splat: file } = useParams({ strict: false });
  const { from } = useSearch({ strict: false });
  if (file) {
    return <SettingsFileScreen path={file} from={placeOfAddress(from)} />;
  }

  // Only a list has entries: anything after another page leads nowhere.
  if (!isSettingsPage(page) || (item !== undefined && !isSettingsListPage(page))) {
    return <SettingsNotFound />;
  }

  return <SettingsScreen place={{ page, item }} />;
}
