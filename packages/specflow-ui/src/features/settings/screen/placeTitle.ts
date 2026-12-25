import type { Settings } from '@nevo/specflow-contracts/settings';
import type { TFunction } from 'i18next';
import { agentName } from '../agents/agentPrograms';
import { definitionPages, isDefinitionPage, titleOf } from '../definitions/definitions';
import type { SettingsPlace } from '../pages/settingsPages';

/** The name of a page, or of its entry; the id of an entry that is not known (yet). */
export function placeTitle(
  { page, item }: SettingsPlace,
  settings: Settings | undefined,
  t: TFunction,
): string {
  if (item === undefined) {
    return t(`settings.menu.pages.${page}`);
  }

  if (!isDefinitionPage(page)) {
    return agentName(item, undefined);
  }

  return settings?.definitions.status === 'available'
    ? titleOf(settings.definitions[definitionPages[page].list], item)
    : item;
}
