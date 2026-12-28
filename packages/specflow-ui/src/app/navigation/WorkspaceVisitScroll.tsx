import { useEffect, useLayoutEffect, useRef } from 'react';
import { useElementScrollRestoration, useRouterState } from '@tanstack/react-router';
import { useWorkspaceBodyScroll, useWorkspacePrimaryScroll } from '@nevo/ui';

/** The reader's own input ends the re-apply below. */
const readerInput = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

/**
 * Narrow (the workspace owns Primary's scroll): names a screen's primary scroller for the
 * router's scroll restoration, which remembers it per history entry (also across a reload). The
 * router restores on render; sections that load a moment later grow the page, so the remembered
 * position is applied again while the content grows, until the reader scrolls or presses a key;
 * after that input nothing re-applies it for the rest of this visit, even when late data
 * re-renders the page. A visit reached by a Back (a returning entry, or a navigation marked
 * `specflowFocusTitle`) puts the focus on the page title, so it does not drop to the document body.
 */
export function WorkspaceVisitScroll({
  id,
  resetWhenUnremembered = false,
}: {
  readonly id: string;
  /** Reset `scrollTop` to 0 on a fresh visit when the scroller is reused across params (e.g. Task -> Task). */
  readonly resetWhenUnremembered?: boolean;
}) {
  const primaryScroller = useWorkspacePrimaryScroll();
  const bodyScroller = useWorkspaceBodyScroll();
  const scroller = primaryScroller ?? bodyScroller;
  const remembered = useElementScrollRestoration({ id });
  const focusTitle = useRouterState({
    select: (state) => state.location.state.specflowFocusTitle === true,
  });
  const top = remembered?.scrollY;
  // One mount is one visit: once the reader acts, the visit's position and focus are theirs.
  const readerActed = useRef(false);
  const focusRestored = useRef(false);

  useLayoutEffect(() => {
    if (!scroller) {
      return;
    }

    scroller.setAttribute('data-scroll-restoration-id', id);

    return () => {
      scroller.removeAttribute('data-scroll-restoration-id');
    };
  }, [id, scroller]);

  useEffect(() => {
    if (!scroller) {
      return;
    }

    let observer: ResizeObserver | undefined;
    const stop = () => {
      readerActed.current = true;
      observer?.disconnect();
    };

    if (top !== undefined && !readerActed.current) {
      const apply = () => {
        scroller.scrollTop = top;
      };

      apply();
      observer = new ResizeObserver(apply);
      for (const child of scroller.children) {
        observer.observe(child);
      }
    } else if (resetWhenUnremembered && !readerActed.current) {
      scroller.scrollTop = 0;
    }

    if ((top !== undefined || focusTitle) && !readerActed.current) {
      for (const name of readerInput) {
        scroller.addEventListener(name, stop, { passive: true, once: true });
      }
    }

    const frame =
      (top !== undefined || focusTitle) && !readerActed.current && !focusRestored.current
        ? requestAnimationFrame(() => {
            if (readerActed.current || focusRestored.current) {
              return;
            }

            focusRestored.current = true;
            scroller
              .querySelector<HTMLElement>('[data-page-title]')
              ?.focus({ preventScroll: true });
          })
        : 0;

    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      for (const name of readerInput) {
        scroller.removeEventListener(name, stop);
      }
    };
    // Only a new visit's remembered position or scroller re-applies; the focus flag belongs to it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetWhenUnremembered, scroller, top]);

  return null;
}
