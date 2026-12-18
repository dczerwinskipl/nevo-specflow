import { useEffect, useState } from 'react';

/**
 * The sticky toolbar's height in a pane, a CSS variable the viewer sets: 44 px on every pointer
 * (its small controls reach 44 px touch targets by the DS hit area, as the workspace header's do).
 * A sticky file header sits right under it.
 */
export const CHANGES_TOOLBAR_HEIGHT_CLASS = '[--changes-toolbar-height:44px]';
export const CHANGES_TOOLBAR_HEIGHT = 'var(--changes-toolbar-height)';

/** Where a file header sticks in a pane: right under the toolbar. */
export const CHANGES_FILE_HEADER_TOP = CHANGES_TOOLBAR_HEIGHT;

/**
 * The first line of the list that nothing covers, in viewport coordinates: a card jumped to lands
 * its header there, and the card at the top of the list is the one across it. In a pane that is
 * right under the stuck toolbar, read from the toolbar as laid out (44 px where there is no
 * layout). On a phone there is no toolbar in the list: it is the scroller's top below what the
 * page's floating navigation row covers (`covered`, `AppContentScrollOwner.coveredTop`).
 */
export function listTop(viewer: HTMLElement, scroller: HTMLElement, covered: number): number {
  const top = scroller.getBoundingClientRect().top;
  const toolbar = viewer.querySelector<HTMLElement>('[data-changes-toolbar]');
  if (!toolbar) {
    return top + covered;
  }

  const height = toolbar.offsetHeight;

  return top + (height > 0 ? height : 44);
}

/**
 * Content has scrolled under the sticky toolbar: the element right after it (`below`) has moved
 * up past the toolbar's bottom. Read once per frame while the viewer scrolls.
 */
export function useScrolledUnder(toolbar: HTMLElement | null, below: HTMLElement | null): boolean {
  const [under, setUnder] = useState(false);

  useEffect(() => {
    if (!toolbar || !below) {
      return undefined;
    }

    let frame = 0;
    const measure = () => {
      frame = 0;
      setUnder(below.getBoundingClientRect().top < toolbar.getBoundingClientRect().bottom - 0.5);
    };

    const schedule = () => {
      if (frame === 0) {
        frame = requestAnimationFrame(measure);
      }
    };

    measure();
    document.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule, { passive: true });

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
    };
  }, [toolbar, below]);

  return under;
}
