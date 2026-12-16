import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { useContainerMinWidth } from '@nevo/ui';
import { usePreserveFocusAcrossLayout } from './usePreserveFocusAcrossLayout';

/**
 * Content width (CSS px) from which a work screen (Specification Overview, Task screen) shows Main
 * and Secondary side by side (Overview redesign, 2026-12-11; it replaced 1408 px).
 */
export const MAIN_SECONDARY_MIN_WIDTH = 1040;
/**
 * Two columns stay until the content is this much narrower than the threshold (down to 1024 px),
 * so the change of arrangement (or a scrollbar it brings) never makes the screen oscillate.
 */
export const MAIN_SECONDARY_HYSTERESIS = 16;

/**
 * The two-column grid: Main fluid, Secondary 320 px, a 48 px gap. Main's regions are its direct
 * children in column 1; the identity spans both columns; Secondary is one column-2 child spanning
 * Main's rows, so neither column stretches the other's sections.
 */
export const mainSecondaryGrid = 'grid grid-cols-[minmax(0,1fr)_20rem] gap-x-12';
/** A Main region in the two-column grid. */
export const mainColumnItem = 'col-start-1 min-w-0';
/** One column: the reading column, capped at the standard content width. */
export const singleColumn = 'max-w-content-standard';
/** Secondary in one column: its sections continue the reading column (no box of its own). */
export const secondaryInline = 'contents';

const noSubscription = () => () => undefined;

/** `false` while rendering on the server, `true` in the browser. */
function useIsClient() {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

/** Whether a Secondary holds anything: a section that renders nothing leaves an empty wrapper. */
const holdsContent = (element: HTMLElement) =>
  [...element.children].some((child) => child.childNodes.length > 0);

/**
 * Whether the Secondary element renders any section, followed as its sections load (a section
 * reading its own data renders nothing until it has something to show).
 */
function useHoldsContent(element: HTMLElement | null) {
  const [filled, setFilled] = useState(false);
  useLayoutEffect(() => {
    if (!element) {
      return;
    }

    const check = () => setFilled(holdsContent(element));
    check();
    if (typeof MutationObserver === 'undefined') {
      return;
    }

    const observer = new MutationObserver(check);
    observer.observe(element, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, [element]);

  return filled;
}

/**
 * The Main + Secondary arrangement of a work screen. The measured content width decides
 * (`useContainerMinWidth` on a zero-height sentinel, not the content, whose height changes with the
 * arrangement): two columns from {@link MAIN_SECONDARY_MIN_WIDTH} growing, down to 1024 px
 * shrinking, and only while Secondary has content: a registered section may show (`hasSecondary`)
 * and one of them renders something (the Secondary element, `setSecondary`); one column otherwise.
 *
 * The DOM order is the same in both arrangements (Main, then Secondary); only the boxes change. A
 * screen keeps its Main regions and its Secondary element as keyed children of one parent, so a
 * crossing moves them without remounting; Secondary is not mounted before the first measurement
 * (`secondaryReady`), so a screen opening wide does not lay it out in one column first. Focus is
 * kept across a crossing (`usePreserveFocusAcrossLayout` on the root).
 */
export function useMainSecondaryLayout(
  hasSecondary: boolean,
  /** A screen whose Main has a smaller minimum passes its own threshold (hysteresis unchanged). */
  { minWidth = MAIN_SECONDARY_MIN_WIDTH }: { readonly minWidth?: number } = {},
) {
  const client = useIsClient();
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [secondary, setSecondary] = useState<HTMLElement | null>(null);
  const filled = useHoldsContent(secondary);
  const {
    matches: wide,
    measured,
    setElement: setSentinel,
  } = useContainerMinWidth(minWidth, { hysteresis: MAIN_SECONDARY_HYSTERESIS });
  const twoColumns = wide && hasSecondary && filled;
  usePreserveFocusAcrossLayout(root, twoColumns);

  return {
    twoColumns,
    /** In the browser Secondary waits for the first measurement (it runs before paint). */
    secondaryReady: measured || !client,
    setRoot,
    setSentinel,
    setSecondary,
  };
}
