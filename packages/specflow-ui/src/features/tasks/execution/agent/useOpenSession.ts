import { useRouter } from '@tanstack/react-router';

/**
 * Opens an agent's Session from the Now block (a new history entry, so Back returns to the
 * Specification or Task). `undefined` where no router exists: the block is also shown without one.
 */
export function useOpenSession(): ((sessionId: string) => void) | undefined {
  const router = useRouter({ warn: false });
  if (!router) {
    return undefined;
  }

  return (sessionId) =>
    void router.navigate({
      to: '/sessions/$sessionId',
      params: { sessionId },
      search: { collection: 'current' },
    });
}
