import { useEffect } from 'react';
import { useRouter } from '@tanstack/react-router';
import { useAppNavigationFocus } from '@nevo/ui';

/** Reports every committed route to the shell's Drawer and focus handling. */
export function useNavigationFocus() {
  const router = useRouter();
  const focusCommittedPage = useAppNavigationFocus();
  useEffect(
    () =>
      router.subscribe('onResolved', ({ pathChanged, hashChanged }) =>
        focusCommittedPage({ pathChanged, hashChanged, hash: router.state.location.hash }),
      ),
    [router, focusCommittedPage],
  );
}
