import { CHANGES_FILE_TOGGLE_SELECTOR } from './FileSection';
import { listTop } from '../toolbar/toolbarFrame';
import type { ScrollFrame } from '../viewerFrame';

/** How long a jumped-to header shows the selected-row surface, in ms. */
const JUMP_HIGHLIGHT_MS = 900;

/** The card whose header is at the top of the list (under the toolbar or the floating row). */
export function cardAtTop({ viewer, scroller, covered }: ScrollFrame): string | undefined {
  if (!viewer || !scroller) {
    return undefined;
  }

  const top = listTop(viewer, scroller, covered()) + 1;
  let found: string | undefined;
  for (const card of viewer.querySelectorAll<HTMLElement>('[data-changes-card]')) {
    if (card.getBoundingClientRect().top > top) {
      break;
    }

    found = card.dataset.changesCard;
  }

  return found ?? viewer.querySelector<HTMLElement>('[data-changes-card]')?.dataset.changesCard;
}

/**
 * Scrolls a card's header right under the toolbar (on a phone: under the floating navigation row,
 * wholly visible) and gives it focus, with the selected-row surface for a moment (Jump to file,
 * Alt+↓/↑). The focus ring follows keyboard use only (`:focus-visible`).
 */
export function revealCard(
  { viewer, scroller, covered }: ScrollFrame,
  path: string,
  isFocused: boolean,
) {
  const card = viewer?.querySelector<HTMLElement>(`[data-changes-card="${CSS.escape(path)}"]`);
  if (!viewer || !scroller || !card) {
    return;
  }

  const hidden = covered();
  // One pixel past the line: the card's top border (shared with the card above) goes under it.
  const to =
    scroller.scrollTop + card.getBoundingClientRect().top - listTop(viewer, scroller, hidden) + 1;
  // On a phone the floating row comes only once the screen's header is gone: with a part of the header
  // left there would be neither. The first file is in sight from the top too.
  scroller.scrollTop = to < hidden ? 0 : to;
  const header = card.querySelector<HTMLElement>('[data-changes-file-header]');
  if (isFocused) {
    card.querySelector<HTMLElement>(CHANGES_FILE_TOGGLE_SELECTOR)?.focus({ preventScroll: true });
  }

  header?.setAttribute('data-jumped', '');
  window.setTimeout(() => header?.removeAttribute('data-jumped'), JUMP_HIGHLIGHT_MS);
}
