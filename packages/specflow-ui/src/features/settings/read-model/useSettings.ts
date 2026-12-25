import { useQuery } from '@tanstack/react-query';
import { isApiError } from '../../../api';
import { useAppServices } from '../../../app/useAppServices';

/** Both are dropped with the query cache when the signed-in user changes. */
export const settingsKeys = {
  all: ['settings'] as const,
  values: ['settings', 'values'] as const,
  access: ['settings', 'access'] as const,
};

/**
 * The whole configuration in one read: every Settings page takes its part of it. The files are
 * edited outside the application, so every return to it reads them again, however recent the last
 * read is; nothing polls. A user who was refused keeps that answer until the page is opened again.
 */
export function useSettings() {
  const { settingsApi } = useAppServices();

  return useQuery({
    queryKey: settingsKeys.values,
    queryFn: ({ signal }) => settingsApi.read(signal),
    refetchOnWindowFocus: ({ state: { data, error } }) =>
      data === undefined && isApiError(error) && error.kind === 'forbidden' ? false : 'always',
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
