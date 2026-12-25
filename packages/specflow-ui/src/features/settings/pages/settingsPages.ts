import {
  Gauge,
  KeyRound,
  ServerCog,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  UsersRound,
} from 'lucide-react';
import type { IconGlyph } from '@nevo/ui';
import { productIcons } from '../../../shared/product-icons';

/** The menu of Settings: its groups and pages in order (settings.md "Pages"). */
export const settingsMenu = [
  { id: 'project', pages: ['general', 'git', 'documentation'] },
  {
    id: 'definitions',
    pages: ['workflows', 'specification-types', 'task-types', 'document-types'],
  },
  { id: 'agents', pages: ['agents', 'agent-roles', 'execution-rules'] },
  { id: 'access', pages: ['sign-in', 'users', 'roles'] },
  { id: 'host', pages: ['server'] },
] as const;

export type SettingsPageId = (typeof settingsMenu)[number]['pages'][number];

export const settingsPageIcons: Record<SettingsPageId, IconGlyph> = {
  general: SlidersHorizontal,
  git: productIcons.repository,
  documentation: productIcons.documentation,
  workflows: productIcons.workflowStep,
  'specification-types': productIcons.specification.item,
  'task-types': productIcons.task.item,
  'document-types': productIcons.document.item,
  agents: productIcons.agent,
  'agent-roles': UserCog,
  'execution-rules': Gauge,
  'sign-in': KeyRound,
  users: UsersRound,
  roles: ShieldCheck,
  server: ServerCog,
};

/** The pages that are a list with details; the item of the address is an entry of the list. */
export const settingsListPages = [
  'workflows',
  'specification-types',
  'task-types',
  'document-types',
  'agents',
  'agent-roles',
] as const satisfies readonly SettingsPageId[];
export type SettingsListPageId = (typeof settingsListPages)[number];

export const isSettingsListPage = (page: SettingsPageId): page is SettingsListPageId =>
  settingsListPages.some((id) => id === page);

const pageIds: readonly string[] = settingsMenu.flatMap((group) => group.pages);

export const isSettingsPage = (page: string | undefined): page is SettingsPageId =>
  page !== undefined && pageIds.includes(page);

/** A page, or an entry of one. */
export interface SettingsPlace {
  readonly page: SettingsPageId;
  readonly item?: string;
}

export function isSettingsPath(pathname: string): boolean {
  return /^\/settings(?:\/|$)/.test(pathname);
}

/** The page an address of Settings names. */
export function settingsPageOfPath(pathname: string): SettingsPageId | undefined {
  const page = /^\/settings\/([^/]+)/.exec(pathname)?.[1];

  return isSettingsPage(page) ? page : undefined;
}
