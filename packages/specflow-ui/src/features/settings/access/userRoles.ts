import type { SettingsUser } from '@nevo/specflow-contracts/settings';
import { message, type Message } from '../../../i18n/message';

const roleNames = {
  viewer: message('settings.access.role.viewer'),
  developer: message('settings.access.role.developer'),
  admin: message('settings.access.role.admin'),
} as const;

/** The same names after a person's name, where a sentence goes on. */
const roleNamesInSentence = {
  viewer: message('settings.access.roleInSentence.viewer'),
  developer: message('settings.access.roleInSentence.developer'),
  admin: message('settings.access.roleInSentence.admin'),
} as const;

type RoleNameForm = 'title' | 'inSentence';

/** The name of a role of SpecFlow; the id, as it is written, of one this version does not know. */
export function roleName(id: string, form: RoleNameForm = 'title'): Message | string {
  const names = form === 'title' ? roleNames : roleNamesInSentence;

  return Object.hasOwn(names, id) ? names[id as keyof typeof names] : id;
}

const scopeNames = {
  projectId: (id: string) => message('settings.access.scope.project', { id }),
  specId: (id: string) => message('settings.access.scope.specification', { id }),
  taskId: (id: string) => message('settings.access.scope.task', { id }),
} as const;

/** One assignment in words: the role, and where it holds when that is not the whole project. */
export function assignmentText(
  { role, scope }: SettingsUser['assignments'][number],
  form?: RoleNameForm,
): Message | string {
  const places = Object.entries(scope).map(([key, value]) =>
    Object.hasOwn(scopeNames, key)
      ? scopeNames[key as keyof typeof scopeNames](String(value))
      : `${key}: ${String(value)}`,
  );

  return places.length === 0
    ? roleName(role, form)
    : message('settings.access.roleIn', { role: roleName(role, form), places });
}
