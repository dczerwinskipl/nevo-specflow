import { useQuery, type Query } from '@tanstack/react-query';
import type { WorkspaceFileErrorCode } from '@nevo/specflow-contracts/workspaces';
import { isApiError } from '../../../api';
import { useAppServices } from '../../../app/useAppServices';

/** All are dropped with the query cache when the signed-in user changes. */
export const settingsKeys = {
  all: ['settings'] as const,
  values: ['settings', 'values'] as const,
  roleInstructions: (roleId: string) => ['settings', 'role-instructions', roleId] as const,
  file: (path: string) => ['settings', 'file', path] as const,
  access: ['settings', 'access'] as const,
};

const fileRefused: WorkspaceFileErrorCode = 'WORKSPACE_FILE_ACCESS_DENIED';

/** The user may not see Settings; a refusal of one file has its own code and says nothing of that. */
export const isSettingsForbidden = (error: unknown): boolean =>
  isApiError(error) && error.kind === 'forbidden' && error.code !== fileRefused;

/**
 * The files are edited outside the application, so every return to it reads them again, however
 * recent the last read is; nothing polls. A user who was refused keeps that answer until the page is
 * opened again.
 */
const onReturn = <T>({ state: { data, error } }: Query<T>) =>
  data === undefined && isSettingsForbidden(error) ? false : 'always';

/**
 * A role and a file are never open together, so the return to the window reads only one of them. The
 * other is read again when it is opened, also after a failure; meanwhile the last answer stays. Without
 * a stale time a link from file to file reads too: it changes the address of a mounted screen.
 */
const readWhenOpened = {
  refetchOnWindowFocus: onReturn,
  refetchOnMount: 'always',
  staleTime: 0,
  retryOnMount: true,
} as const;

/** The whole configuration in one read: every Settings page takes its part of it. */
export function useSettings() {
  const { settingsApi } = useAppServices();

  return useQuery({
    queryKey: settingsKeys.values,
    queryFn: ({ signal }) => settingsApi.read(signal),
    refetchOnWindowFocus: onReturn,
  });
}

/** The skill of an agent role and what it is made of; read only for a role that names one. */
export function useRoleInstructions(roleId: string, enabled: boolean) {
  const { settingsApi } = useAppServices();

  return useQuery({
    queryKey: settingsKeys.roleInstructions(roleId),
    queryFn: ({ signal }) => settingsApi.roleInstructions(roleId, signal),
    ...readWhenOpened,
    enabled,
  });
}

/** One Markdown file of the project folder. */
export function useSettingsFile(path: string) {
  const { settingsApi } = useAppServices();

  return useQuery({
    queryKey: settingsKeys.file(path),
    queryFn: ({ signal }) => settingsApi.file(path, signal),
    ...readWhenOpened,
  });
}

/**
 * Whether the navigation offers Settings. Until it is known, and when it cannot be read, it does
 * not: an address opened directly still answers for itself.
 */
export function useOffersSettings(): boolean {
  const { settingsApi } = useAppServices();
  const { data } = useQuery({
    queryKey: settingsKeys.access,
    queryFn: ({ signal }) => settingsApi.access(signal),
    staleTime: 5 * 60_000,
  });

  return data?.view === true;
}
