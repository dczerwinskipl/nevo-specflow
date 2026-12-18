import { SCROLL_MEMORY_ATTRIBUTE } from '../components/layout/ScrollArea/scrollMemoryRegistration';
import { SCROLL_MEMORY_PANEL_ATTRIBUTE } from '../app/workspace/secondaryScrollMemory';

/**
 * Test-only coverage check of the workspace scroll memory (component-tree-and-scrolling.md,
 * "Scroll memory registration"). The production mechanism never scans the DOM: a scroll container
 * is remembered only when it is registered, and a forgotten registration silently opens at the top.
 * This scan, run by stories and tests of Secondary screens, is what prevents that.
 */

const VERTICAL = new Set(['auto', 'scroll', 'overlay']);

/**
 * The vertical scrollers inside `root` (a Secondary tab panel, or a screen rendered in one) whose
 * content overflows and which carry neither a registration nor an explicit opt-out.
 *
 * Vertical means `overflow-y: auto | scroll | overlay` AND content taller than the box: a
 * horizontal-only scroller (`overflow-x: auto`, whose computed `overflow-y` CSS also turns into
 * `auto`) has no vertical overflow and is not reported.
 */
export function findUnregisteredScrollContainers(root: HTMLElement): HTMLElement[] {
  const candidates = [root, ...root.querySelectorAll<HTMLElement>('*')];

  return candidates.filter(
    (element) =>
      element instanceof HTMLElement &&
      !element.hasAttribute(SCROLL_MEMORY_ATTRIBUTE) &&
      element.scrollHeight > element.clientHeight + 1 &&
      VERTICAL.has(getComputedStyle(element).overflowY),
  );
}

function describe(element: HTMLElement): string {
  const id = element.id ? `#${element.id}` : '';
  const classes = [...element.classList].slice(0, 4).join('.');
  const label = element.getAttribute('aria-label');

  return `<${element.tagName.toLowerCase()}${id}${classes ? `.${classes}` : ''}${label ? ` aria-label="${label}"` : ''}>`;
}

/**
 * Throws when a vertical scroller with overflowing content inside `root` is neither registered
 * with the workspace scroll memory nor opted out. Call it once the screen shows realistic,
 * overflowing content (an empty panel proves nothing).
 */
export function expectScrollMemoryCoverage(root: HTMLElement): void {
  const missing = findUnregisteredScrollContainers(root);
  if (missing.length > 0) {
    throw new Error(
      `Scroll memory coverage: ${missing.length} vertical scroller(s) neither registered nor opted out (useWorkspaceScrollMemory, ScrollArea scrollMemoryId, scrollMemoryOptOut): ${missing.map(describe).join(', ')}`,
    );
  }
}

/** The shown split Secondary tab panel that keeps a scroll memory; throws where there is none. */
export function secondaryScrollMemoryPanel(root: ParentNode = document): HTMLElement {
  const panel = root.querySelector<HTMLElement>(`[${SCROLL_MEMORY_PANEL_ATTRIBUTE}]`);
  if (!panel) {
    throw new Error(
      'No Secondary tab panel with a scroll memory is shown (the split layout with a workspace provider).',
    );
  }

  return panel;
}
