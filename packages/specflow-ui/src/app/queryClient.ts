import { QueryClient, focusManager } from '@tanstack/react-query';

/**
 * When the owner comes back to the application, TanStack Query's focus refetch runs (only for the
 * queries that opt in with `refetchOnWindowFocus`; the default is off): the tab becomes visible
 * again (TanStack's own trigger), or its window takes the focus back while visible (a second window
 * beside this one). A return the tab's visibility and the window's focus both announce counts once.
 * Losing the focus or hiding the tab reads nothing. Focus state itself stays the tab's visibility,
 * so a visible window without focus keeps its intervals and retries.
 */
export function refetchOnReturn(): void {
  focusManager.setEventListener((handleFocus) => {
    if (typeof window === 'undefined' || !window.addEventListener) {
      return undefined;
    }

    // The owner left: the tab hid or the window lost the focus, until the next return.
    let away = false;
    const leave = () => {
      away = true;
    };

    const comeBack = () => {
      if (away && document.visibilityState !== 'hidden') {
        away = false;
        handleFocus();
      }
    };

    const visibility = () => (document.visibilityState === 'hidden' ? leave() : comeBack());
    window.addEventListener('visibilitychange', visibility, false);
    window.addEventListener('focus', comeBack, false);
    window.addEventListener('blur', leave, false);

    return () => {
      window.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('focus', comeBack);
      window.removeEventListener('blur', leave);
    };
  });
}

/**
 * Creates an application-scoped TanStack Query client with standard defaults.
 */
export function createSpecFlowQueryClient(): QueryClient {
  refetchOnReturn();

  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 1000 * 30, // 30 seconds
        retry: false,
        retryOnMount: false,
        // Only a query that opts in reads again when the owner comes back ({@link refetchOnReturn}).
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

/** Default singleton QueryClient for browser production runtime. */
export const defaultQueryClient: QueryClient = createSpecFlowQueryClient();
