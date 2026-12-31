import { useQuery } from '@tanstack/react-query';
import { useAppServices } from '../../../app/useAppServices';
import { projectRepositoryKeys } from './keys';

/**
 * Whether the navigation offers the Repository of the project. Until it is known, and when it cannot
 * be read, it does not: an address opened directly still answers for itself.
 */
export function useOffersRepository(): boolean {
  const { projectRepositoryApi } = useAppServices();
  const { data } = useQuery({
    queryKey: projectRepositoryKeys.access,
    queryFn: ({ signal }) => projectRepositoryApi.access(signal),
    staleTime: 5 * 60_000,
  });

  return data?.view === true;
}
