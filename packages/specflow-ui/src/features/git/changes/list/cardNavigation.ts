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

/** The first card of the list, whichever of its groups is the first. */
const isFirst = ({ viewer }: ScrollFrame, card: HTMLElement) =>
  viewer?.querySelector('[data-changes-list] li')?.contains(card) === true;

/** The whole card is on the screen while the list stands at its beginning. */
function isSeenFromTheTop(scroller: HTMLElement, card: HTMLElement): boolean {
  const screen = scroller.getBoundingClientRect();
  const { bottom } = card.getBoundingClientRect();

  return scroller.scrollTop + bottom - screen.top <= screen.height;
}

/**
 * Brings a card's header to its place under the toolbar. `false`: the list ends before that, so the
 * card stands as high as it can for now. The first card leaves the list at its beginning, with what
 * says whose files these are above it, and so does one that is seen from there anyway in a short list.
 */
export function scrollToCard(frame: ScrollFrame, path: string): boolean {
  const { viewer, scroller, covered } = frame;
  const card = cardOf(frame, path);
  if (!viewer || !scroller || !card) {
    return true;
  }

  if (isFirst(frame, card)) {
    scroller.scrollTop = 0;

    return true;
  }

  const hidden = covered();
  // One pixel past the line: the card's top border (shared with the card above) goes under it.
  const to =
    scroller.scrollTop + card.getBoundingClientRect().top - listTop(viewer, scroller, hidden) + 1;
  // On a phone the floating row comes only once the screen's header is gone: with a part of the header
  // left there would be neither.
  const place = to < hidden ? 0 : to;
  scroller.scrollTop = place;
  if (scroller.scrollTop >= place - 1) {
    return true;
  }

  if (isSeenFromTheTop(scroller, card)) {
    scroller.scrollTop = 0;
  }

  return false;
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

/**
 * A card near the end that could not come up to the toolbar: the diffs around it are still being read,
 * and with each the list gets longer. Until the reader moves or goes elsewhere, it comes up as far as
 * it can, so what stands under it is not left below the screen.
 */
export class RisingCard {
  private card: { readonly path: string; readonly stop: () => void } | undefined;

  start(scroller: HTMLElement, path: string): void {
    this.rest();
    this.card = { path, stop: onOwnMove(scroller, this.rest) };
  }

  /** The list has another height. */
  rise(frame: ScrollFrame): void {
    if (this.card && scrollToCard(frame, this.card.path)) {
      this.rest();
    }
  }

  readonly rest = (): void => {
    this.card?.stop();
    this.card = undefined;
  };
}
