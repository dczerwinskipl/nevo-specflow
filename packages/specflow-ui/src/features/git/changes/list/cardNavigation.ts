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

/** What a person moves in the list with: it scrolls by itself too, so a scroll alone tells nothing. */
const OWN_MOVES = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;

/** Calls when the reader moves in the list on their own; returns the stop. */
export function onOwnMove(scroller: HTMLElement, call: () => void): () => void {
  for (const move of OWN_MOVES) {
    scroller.addEventListener(move, call, { passive: true });
  }

  return () => {
    for (const move of OWN_MOVES) {
      scroller.removeEventListener(move, call);
    }
  };
}

const cardOf = ({ viewer }: ScrollFrame, path: string) =>
  viewer?.querySelector<HTMLElement>(`[data-changes-card="${CSS.escape(path)}"]`) ?? null;

/**
 * Brings a card's header to its place under the toolbar. `false`: the list ends before that, so the
 * card stands as high as it can for now.
 */
export function scrollToCard(frame: ScrollFrame, path: string): boolean {
  const { viewer, scroller, covered } = frame;
  const card = cardOf(frame, path);
  if (!viewer || !scroller || !card) {
    return true;
  }

  const hidden = covered();
  // One pixel past the line: the card's top border (shared with the card above) goes under it.
  const to =
    scroller.scrollTop + card.getBoundingClientRect().top - listTop(viewer, scroller, hidden) + 1;
  // On a phone the floating row comes only once the screen's header is gone: with a part of the header
  // left there would be neither. The first file is in sight from the top too.
  const place = to < hidden ? 0 : to;
  scroller.scrollTop = place;

  return scroller.scrollTop >= place - 1;
}

/**
 * Scrolls a card's header right under the toolbar (on a phone: under the floating navigation row,
 * wholly visible) and gives it focus, with the selected-row surface for a moment (Jump to file,
 * Alt+↓/↑). The focus ring follows keyboard use only (`:focus-visible`). Answers as `scrollToCard`.
 */
export function revealCard(frame: ScrollFrame, path: string, isFocused: boolean): boolean {
  const card = cardOf(frame, path);
  if (!card) {
    return true;
  }

  const isInPlace = scrollToCard(frame, path);
  const header = card.querySelector<HTMLElement>('[data-changes-file-header]');
  if (isFocused) {
    card.querySelector<HTMLElement>(CHANGES_FILE_TOGGLE_SELECTOR)?.focus({ preventScroll: true });
  }

  header?.setAttribute('data-jumped', '');
  window.setTimeout(() => header?.removeAttribute('data-jumped'), JUMP_HIGHLIGHT_MS);

  return isInPlace;
}
