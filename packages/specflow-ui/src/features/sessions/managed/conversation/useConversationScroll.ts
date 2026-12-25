import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useLayoutInducedScroll } from '../useLayoutInducedScroll';
import {
  anchoredScrollTop,
  firstBelow,
  followingAfterScroll,
  maxScrollTop,
  type ReadingAnchor,
} from './scrollPosition';

/**
 * How long scrolling must pause before the settled "away from the latest" verdict is published
 * (it drives the "Jump to latest" pill and the feed's window keeping): committing it on every event
 * would make the pill flicker as hand jitter crosses the threshold. Only the published verdict
 * waits; the scroll position itself is decided on every event.
 */
const AWAY_SETTLE_MS = 100;

export interface ConversationScroll {
  /**
   * Re-applies the position after a change the scroller does not report itself: a commit that
   * changed what the conversation renders, a message whose text grew, a re-measured composer.
   * Stable for the scroller's lifetime.
   */
  layoutChanged: () => void;
  /**
   * Re-applies the position after a commit that changed the Composer's text. Its height is taken
   * from that text, so the scroll range may have shortened and the browser moved the view up to the
   * range's end: reported at once, that move is not mistaken for the reader's once more content
   * arrives. Stable for the scroller's lifetime.
   */
  composerEdited: () => void;
  /** The reader asked for the latest messages: follow them again from now on. */
  followLatest: () => void;
  /**
   * Makes a `change` of height the reader asked for with a press, at once: `still` keeps its place
   * under the pointer and the rest moves. Who opens something reads it, so the conversation stops
   * following its end, unless it still ends there.
   */
  resizeAround: (change: () => void, still: HTMLElement) => void;
}

/** One block, or a run of text and inline elements beside each other (the text of a tight item). */
type Part = [Node, ...Node[]];

function rectOf(part: Part) {
  const [first] = part;
  if (part.length === 1 && first instanceof Element) {
    return first.getBoundingClientRect();
  }

  const range = document.createRange();
  range.setStartBefore(first);
  range.setEndAfter(part.at(-1)!);

  return range.getBoundingClientRect();
}

const contentTopOf = (node: HTMLElement, part: Part) =>
  rectOf(part).top - node.getBoundingClientRect().top + node.scrollTop;

/** A strip this low at the top edge cannot be read: the reader is at what follows it. */
const UNREADABLE_PX = 8;

/** The outermost blocks of a rendered text; a list also marks its items. */
const OUTER_BLOCKS = '[data-source-line]:not([data-source-line] *)';

const CONTAINERS = 'ul, ol, li, blockquote';
const BLOCKS = `${CONTAINERS}, p, pre, div, table, hr, h1, h2, h3, h4, h5, h6`;

/**
 * What a list, an item or a quote holds, blank text aside; nothing for any other block. A run of
 * inline nodes is one part, as the paragraph it becomes when a blank line arrives in the list, so
 * the parts keep their places while an answer is written.
 */
function partsOf([node]: Part): Part[] {
  const parts: Part[] = [];
  if (!(node instanceof Element) || !node.matches(CONTAINERS)) {
    return parts;
  }

  let run: Part | undefined;
  for (const child of node.childNodes) {
    if (child instanceof Element && child.matches(BLOCKS)) {
      run = undefined;
      parts.push([child]);
    } else if (run) {
      run.push(child);
    } else if (child instanceof Element || child.textContent?.trim()) {
      run = [child];
      parts.push(run);
    }
  }

  return parts;
}

const partAt = (block: Part | undefined, path: readonly number[]) =>
  path.reduce<Part | undefined>((part, at) => part && partsOf(part)[at], block);

const blockOf = (entry: HTMLElement, line: string) =>
  entry.querySelector<HTMLElement>(`[data-source-line="${line}"]`);

/**
 * The innermost block at the scroller's top edge, or the first one below it: a paragraph under a
 * diagram in the same list item moves when the diagram is drawn, its item does not.
 */
function readBlock(node: HTMLElement, blocks: ArrayLike<HTMLElement>): ReadingAnchor['block'] {
  const top = node.getBoundingClientRect().top + UNREADABLE_PX;
  const block =
    blocks[firstBelow(blocks.length, (at) => blocks[at]!.getBoundingClientRect().bottom, top)];
  const line = block?.dataset.sourceLine;
  if (!block || line === undefined) {
    return undefined;
  }

  const path: number[] = [];
  let read: Part = [block];
  for (let parts = partsOf(read); parts.length > 0; parts = partsOf(read)) {
    const at = firstBelow(parts.length, (index) => rectOf(parts[index]!).bottom, top);
    if (at >= parts.length) {
      break;
    }

    path.push(at);
    read = parts[at]!;
  }

  return { line, path, contentTop: contentTopOf(node, read) };
}

function readAnchor(node: HTMLElement): ReadingAnchor | undefined {
  const entries = node.querySelectorAll<HTMLElement>('[data-entry-id]');
  const top = node.getBoundingClientRect().top;
  const index = firstBelow(
    entries.length,
    (at) => entries[at]!.getBoundingClientRect().bottom,
    top,
  );
  let entry = entries[index];
  let block: ReadingAnchor['block'];
  if (entry && entry.getBoundingClientRect().top < top) {
    const blocks = entry.querySelectorAll<HTMLElement>(OUTER_BLOCKS);
    block = readBlock(node, blocks);
    // Only the actions under its text are still in view: the next entry is the one being read.
    entry = blocks.length > 0 && !block ? (entries[index + 1] ?? entry) : entry;
  }

  if (!entry?.dataset.entryId) {
    return undefined;
  }

  return {
    id: entry.dataset.entryId,
    contentTop: contentTopOf(node, [entry]),
    scrollTop: node.scrollTop,
    block,
  };
}

/**
 * The conversation is hidden: a screen over the Session on a phone hides it with `display: none`
 * until Back, while the workspace's scroller stays (its range shrinks and its position clamps).
 * Neither says where the reader is, so the position is neither re-read nor re-applied until the
 * conversation is shown again. Where the browser cannot tell (no `checkVisibility`), it is shown.
 */
const hidden = (content: HTMLElement | null) =>
  content !== null && typeof content.checkVisibility === 'function' && !content.checkVisibility();

/** Where the anchor was and is now: by its block while that is still rendered, else by its entry. */
function anchorNow(node: HTMLElement, at: ReadingAnchor) {
  const entry = node.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(at.id)}"]`);
  if (!entry) {
    return undefined;
  }

  const outer = at.block && blockOf(entry, at.block.line);
  const block = at.block && outer ? partAt([outer], at.block.path) : undefined;
  const was = block && at.block ? at.block.contentTop : at.contentTop;

  return {
    was: { contentTop: was, scrollTop: at.scrollTop },
    contentTop: contentTopOf(node, block ?? [entry]),
  };
}

/**
 * Where the reader is: following the latest message, or reading the anchored entry. Owned by the
 * Session screen rather than the mounted conversation view, so it survives the view being
 * re-parented (and remounted) when the layout switches between split and stacked.
 */
export interface ConversationScrollPosition {
  following: boolean;
  /**
   * While following: how far above the very bottom the reader left the view (within
   * `FOLLOW_THRESHOLD_PX`), so a new scroll owner or a resized one (Back from a Secondary on a
   * phone) puts the view back exactly where the reader left it instead of snapping to the bottom.
   * New content still follows to the bottom. 0 when unset.
   */
  bottomGap?: number;
  anchor?: { scroller: HTMLElement; at: ReadingAnchor };
}

export const createConversationScrollPosition = (): ConversationScrollPosition => ({
  following: true,
});

function record(position: ConversationScrollPosition, node: HTMLElement) {
  const at = readAnchor(node);
  if (at) {
    position.anchor = { scroller: node, at };
  } else {
    delete position.anchor;
  }
}

/**
 * The single owner of the conversation's scroll position (`scrollPosition.ts`): whether the reader
 * follows the latest message or reads above it, the entry they are reading, and every `scrollTop`
 * write that follows from that. Nothing else writes `scrollTop`.
 *
 * The mode changes only on a `scroll` event (`followingAfterScroll`: landing at the latest message
 * follows it, the reader moving the view up away from it reads) or on `followLatest`, never on the debounced
 * verdict the feed holds, so a change landing in the same instant as the reader's gesture is
 * already decided by it. Every other change — new or grown messages, older history
 * prepended, content resizing by itself (a late diagram), the composer, the scroller or the viewport
 * resizing, the layout moving the conversation to another scroll owner — goes through one `apply`:
 * following pins to the bottom, reading moves the anchored entry back to where it was read. The
 * browser's own scroll anchoring is switched off on the scroller while the conversation owns it, so
 * the browser and this policy never both correct the same change (and the behaviour does not depend
 * on a browser supporting it).
 */
export function useConversationScroll(
  position: ConversationScrollPosition,
  scroller: HTMLElement | null,
  /** The element holding the conversation's entries, inside `scroller`. */
  content: HTMLElement | null,
  onAwaySettled: (away: boolean) => void,
): ConversationScroll {
  const { isLayoutInduced, markLayout } = useLayoutInducedScroll(scroller);
  const awaySettled = useRef(onAwaySettled);
  useLayoutEffect(() => {
    awaySettled.current = onAwaySettled;
  });

  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The `scrollTop` the policy last knew on its scroller: the one the last handled `scroll` event
  // saw, or the one the policy itself last wrote. A move up from it that the policy did not make is
  // the reader's, unless the layout made it (`followingAfterScroll`).
  const known = useRef<{ node: HTMLElement; top: number } | undefined>(undefined);
  // The scroller's box as the policy last applied the position to it: a change of the box (a new
  // owner, the viewport, the Secondary closing) keeps the reader's place near the bottom; a change
  // of the content (a new message, a late diagram) follows it to the very bottom.
  const box = useRef<{ node: HTMLElement; height: number } | undefined>(undefined);
  // The conversation was hidden under a screen over the Session (a phone's stacked Secondary): its
  // first layouts after Back may clamp the view (see `apply`). Only then; a range shrinking while it
  // is shown (a keyboard closing, a Turn ending) keeps the usual rules.
  const returning = useRef(false);
  // The view waits at the end of a range too short for the entry being read (see `apply`).
  const clampedView = useRef(false);

  // Decides the mode from where the view is now (the reader's gesture, or the layout) and records
  // the entry being read; the settled "away" verdict is published once scrolling pauses. A scroll
  // event that finds the view where the policy last knew it reports no reading of its own — it is
  // one the browser queued for an earlier position, delivered after the content changed again (a
  // late diagram) but before that change was re-applied — so the entry being read stays as recorded,
  // for `apply` to keep in place, instead of being re-read from content that just moved.
  const observe = useCallback(
    (node: HTMLElement) => {
      // While the view waits at the end of a shrunk range, the browser's own move there is not the
      // reader's; a move away from that end is.
      if (clampedView.current) {
        if (node.scrollTop >= maxScrollTop(node) - 0.5) {
          known.current = { node, top: node.scrollTop };

          return;
        }

        clampedView.current = false;
        returning.current = false;
      }

      if (hidden(content)) {
        returning.current = true;

        return;
      }

      const previous = known.current?.node === node ? known.current.top : node.scrollTop;
      const layoutInduced = isLayoutInduced();
      position.following = followingAfterScroll(position.following, node, previous, layoutInduced);
      // The reader's own resting place near the bottom; a move the layout made never changes it.
      if (position.following && !layoutInduced) {
        position.bottomGap = Math.max(0, maxScrollTop(node) - node.scrollTop);
      }

      known.current = { node, top: node.scrollTop };
      if (Math.abs(node.scrollTop - previous) >= 0.5) {
        record(position, node);
      }

      clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(
        () => awaySettled.current(!position.following),
        AWAY_SETTLE_MS,
      );
    },
    // `isLayoutInduced` is recreated every render over the same scroller-bound refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [content, position, scroller],
  );

  const apply = useCallback(() => {
    const node = scroller;
    if (!node) {
      return;
    }

    if (hidden(content)) {
      returning.current = true;

      return;
    }

    // The view already moved up, but its `scroll` event has not been handled yet (an asynchronous
    // wheel or touch scroll landing in the same frame as this change): decide that move first, so
    // pinning to the bottom never undoes a reader's gesture.
    if (
      position.following &&
      known.current?.node === node &&
      node.scrollTop < known.current.top - 0.5
    ) {
      observe(node);
    }

    const boxChanged =
      box.current?.node !== node || Math.abs(box.current.height - node.clientHeight) >= 0.5;
    box.current = { node, height: node.clientHeight };
    if (position.following) {
      clampedView.current = false;
      returning.current = false;
      if (!boxChanged) {
        delete position.bottomGap;
      }

      const target = Math.max(0, maxScrollTop(node) - (position.bottomGap ?? 0));
      if (Math.abs(node.scrollTop - target) >= 0.5) {
        node.scrollTop = target;
      }

      known.current = { node, top: node.scrollTop };

      return;
    }

    const previous = position.anchor;
    const now = previous && anchorNow(node, previous.at);
    // The scroller's range shrank under the view (Back from a screen over the Session on a phone
    // shows it before the Composer's space is reserved again), so the browser moved the view to the
    // range's end: the entry being read is put back from where it was read, not from that end, and
    // stays recorded as it was until the range lets the view reach it again.
    const clamped =
      returning.current &&
      (clampedView.current ||
        (known.current?.node === node &&
          known.current.top > node.scrollTop + 0.5 &&
          node.scrollTop >= maxScrollTop(node) - 0.5));
    let unreachable = false;
    if (previous && now) {
      const { was, contentTop } = now;
      const sameScroller = previous.scroller === node && !clamped;
      const target = anchoredScrollTop(was, { contentTop, geometry: node }, sameScroller);
      const wanted = anchoredScrollTop(
        was,
        {
          contentTop,
          geometry: {
            scrollTop: node.scrollTop,
            scrollHeight: Number.POSITIVE_INFINITY,
            clientHeight: node.clientHeight,
          },
        },
        sameScroller,
      );
      unreachable = returning.current && wanted > target + 0.5;
      if (Math.abs(target - node.scrollTop) >= 1) {
        node.scrollTop = target;
      }
    }

    clampedView.current = unreachable;
    known.current = { node, top: node.scrollTop };
    if (unreachable) {
      return;
    }

    // The view is back where it was read: the return is over.
    returning.current = false;

    record(position, node);
  }, [content, observe, position, scroller]);

  // A (new) scroll owner: switch off native anchoring, and take over the position — the bottom
  // when following, the entry being read when the layout just moved the conversation here.
  useLayoutEffect(() => {
    const node = scroller;
    if (!node) {
      return undefined;
    }

    const previousAnchoring = node.style.overflowAnchor;
    node.style.overflowAnchor = 'none';
    apply();

    return () => {
      node.style.overflowAnchor = previousAnchoring;
    };
  }, [apply, scroller]);

  useEffect(() => {
    const node = scroller;
    if (!node) {
      return undefined;
    }

    const handleScroll = () => observe(node);
    node.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      node.removeEventListener('scroll', handleScroll);
      clearTimeout(settleTimer.current);
    };
  }, [observe, scroller]);

  // Two kinds of change reach neither a scroll event nor a commit of this screen: the scroller's
  // own box changing (the viewport, the Secondary splitter, a soft keyboard re-wrapping the
  // conversation), and the content growing or shrinking on its own after it rendered (an image
  // in a message finishing loading, a font swapping in, a code block's own layout settling).
  // Native anchoring is off, so the position must follow both here.
  useLayoutEffect(() => {
    if (!scroller || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const observer = new ResizeObserver(() => apply());
    observer.observe(scroller);
    if (content) {
      observer.observe(content);
    }

    return () => observer.disconnect();
  }, [apply, content, scroller]);

  const followLatest = useCallback(() => {
    position.following = true;
    clampedView.current = false;
    returning.current = false;
    delete position.anchor;
    delete position.bottomGap;
    apply();
  }, [apply, position]);

  const resizeAround = useCallback(
    (change: () => void, still: HTMLElement) => {
      const before = still.getBoundingClientRect().top;
      flushSync(change);
      const node = scroller;
      if (!node) {
        return;
      }

      const moved = still.getBoundingClientRect().top - before;
      if (Math.abs(moved) >= 0.5) {
        node.scrollTop += moved;
      }

      position.following = maxScrollTop(node) - node.scrollTop < 1;
      delete position.bottomGap;
      known.current = { node, top: node.scrollTop };
      record(position, node);
      awaySettled.current(!position.following);
    },
    [position, scroller],
  );

  const composerEdited = useCallback(() => {
    markLayout();
    apply();
    // `markLayout` is recreated every render over the same ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply]);

  return { layoutChanged: apply, composerEdited, followLatest, resizeAround };
}
