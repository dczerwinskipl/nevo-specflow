import { useState, useSyncExternalStore } from 'react';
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

const noSubscription = () => () => undefined;

/** `false` while rendering on the server, `true` in the browser. */
function useIsClient() {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

/**
 * The Main + Secondary arrangement of a work screen. The measured content width decides
 * (`useContainerMinWidth` on a zero-height sentinel, not the content, whose height changes with the
 * arrangement): two columns from {@link MAIN_SECONDARY_MIN_WIDTH} growing, down to 1024 px
 * shrinking, and only while Secondary has content (`hasSecondary`); one column otherwise.
 *
 * The DOM order changes with the arrangement, so it is measured rather than queried in CSS: the
 * reading and keyboard order follow the visible order in both. A screen keeps its Main regions as
 * keyed children of one parent so a crossing moves them without remounting; Secondary changes
 * parent and remounts, so it waits for the first measurement (`secondaryReady`) and focus inside it
 * is restored (`usePreserveFocusAcrossLayout` on the root).
 */
export function useMainSecondaryLayout(hasSecondary: boolean) {
  const client = useIsClient();
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const {
    matches: wide,
    measured,
    setElement: setSentinel,
  } = useContainerMinWidth(MAIN_SECONDARY_MIN_WIDTH, { hysteresis: MAIN_SECONDARY_HYSTERESIS });
  const twoColumns = wide && hasSecondary;
  usePreserveFocusAcrossLayout(root, twoColumns);

  return {
    twoColumns,
    /** In the browser Secondary waits for the first measurement (it runs before paint). */
    secondaryReady: measured || !client,
    setRoot,
    setSentinel,
  };
}
