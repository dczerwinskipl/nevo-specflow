import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * The network options of a read a page keeps current by reading it again (dogfood 5b N2): its first
 * read waits for the connection ("Waiting for connection"); once it has data, its re-reads run even
 * while the browser says it is offline, so they fail as they do when the Runtime cannot be reached
 * and the reader's own stale notice appears (paused, they would raise nothing and the page would
 * look current). It reads again as soon as the connection is back (`always` would turn that off).
 */
export function liveReadNetwork(queryClient: QueryClient, queryKey: QueryKey) {
  return {
    networkMode: queryClient.getQueryData(queryKey) === undefined ? 'online' : 'always',
    refetchOnReconnect: true,
  } as const;
}
