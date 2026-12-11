import { useEffect } from 'react';
import { useRouter } from '@tanstack/react-router';

/** How long a navigation waits for its section to render (its data may still be loading). */
export const HASH_SECTION_WAIT_MS = 3000;

/** Scroll an in-page section into view and move focus to it. Returns the target, if any. */
export function focusHashSection(hash: string) {
  const target = document.getElementById(hash);
  if (!target) {
    return null;
  }

  target.scrollIntoView({ block: 'start' });
  // A heading is not focusable by itself: it takes focus for the reader, not the tab order.
  if (!target.hasAttribute('tabindex') && target.tabIndex < 0) {
    target.setAttribute('tabindex', '-1');
  }

  target.focus({ preventScroll: true });

  return target;
}

/**
 * Focuses the section once it is in the document: now, or as soon as it renders (a route whose
 * section waits for its data), for at most {@link HASH_SECTION_WAIT_MS}. Returns a cancel.
 */
export function focusHashSectionWhenRendered(hash: string): () => void {
  if (focusHashSection(hash)) {
    return () => undefined;
  }

  const observer = new MutationObserver(() => {
    if (focusHashSection(hash)) {
      stop();
    }
  });
  const timer = window.setTimeout(() => stop(), HASH_SECTION_WAIT_MS);
  function stop() {
    observer.disconnect();
    window.clearTimeout(timer);
  }

  observer.observe(document.body, { childList: true, subtree: true });

  return stop;
}

/**
 * Some navigation destinations (e.g. Tasks, a Now block) are an in-page section of an existing
 * route rather than a standalone page, identified by a `#hash` anchor. After the router resolves
 * such a navigation, scroll that section into view and move focus to it (once it rendered) so
 * keyboard/touch users land on the real content instead of only the top of the route.
 */
export function useHashSectionFocus() {
  const router = useRouter();
  useEffect(() => {
    // The pending focus of the last navigation: its frame, then its wait for the section. A later
    // navigation (with a hash or without one) or leaving drops it, so it never lands afterwards.
    let frame: number | undefined;
    let cancel: (() => void) | undefined;
    const drop = () => {
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
        frame = undefined;
      }

      cancel?.();
      cancel = undefined;
    };

    const unsubscribe = router.subscribe('onResolved', ({ hashChanged, pathChanged }) => {
      if (!hashChanged && !pathChanged) {
        return;
      }

      drop();
      const hash = router.state.location.hash;
      if (!hash) {
        return;
      }

      frame = requestAnimationFrame(() => {
        frame = undefined;
        cancel = focusHashSectionWhenRendered(hash);
      });
    });

    return () => {
      drop();
      unsubscribe();
    };
  }, [router]);
}
