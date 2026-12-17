import { useEffect, useState } from 'react';

/**
 * The sticky toolbar's height, a CSS variable the viewer sets: 44 px, 60 px on a touch screen,
 * where its controls are 44 px tall and keep 8 px above and below. A sticky file header sits right
 * under it.
 */
export const CHANGES_TOOLBAR_HEIGHT_CLASS =
  '[--changes-toolbar-height:44px] pointer-coarse:[--changes-toolbar-height:60px]';
export const CHANGES_TOOLBAR_HEIGHT = 'var(--changes-toolbar-height)';

/** The toolbar's height as laid out (44 px where there is no layout). */
export function changesToolbarHeight(scroller: HTMLElement): number {
  const height = scroller.querySelector<HTMLElement>('[data-changes-toolbar]')?.offsetHeight ?? 0;

  return height > 0 ? height : 44;
}

/**
 * Content has scrolled under the sticky toolbar: the element right after it (`below`) has moved
 * up past the toolbar's bottom. Read once per frame while anything scrolls, whichever ancestor
 * owns the scroll (the viewer itself, or a stacked layout's page).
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
