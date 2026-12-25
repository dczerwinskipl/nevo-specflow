import { useEffect, useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { useWorkspacePrimaryScroll } from '@nevo/ui';
import { createEntryMemory } from '../../../shared/state/entryMemory';

/** The scroll of every visit of a place of Settings in this tab. */
const positions = createEntryMemory<number>();

/** The reader's own input ends the restoring below. */
const readerInput = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

/**
 * Keeps the scroll of one visit: Back and Forward find the page where it was left. What it shows may
 * still be read again, so the position is set again while the content grows, until the reader acts.
 * One mount is one visit. The title takes the focus the followed link had, without a scroll.
 */
export function VisitScroll({
  viewport,
}: {
  /** What scrolls when wide; on Narrow the workspace scrolls the page. */
  viewport: HTMLElement | null;
}) {
  const [entry] = useState(useRouterState({ select: ({ location }) => location.state.__TSR_key }));
  const page = useWorkspacePrimaryScroll();
  const scroller = viewport ?? page;

  useEffect(() => {
    if (!scroller || entry === undefined) {
      return;
    }

    const left = positions.get(entry);
    let restoring = left !== undefined;
    const save = () => {
      if (!restoring) {
        positions.set(entry, scroller.scrollTop);
      }
    };

    const restore = () => {
      if (restoring && left !== undefined) {
        scroller.scrollTop = left;
      }
    };

    // A press can lead away before the scroll event of the next frame, so it saves too.
    const stop = () => {
      restoring = false;
      save();
    };

    restore();
    if (restoring && document.activeElement === document.body) {
      scroller.querySelector<HTMLElement>('[data-page-title]')?.focus({ preventScroll: true });
    }

    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(restore);
    if (scroller.firstElementChild) {
      observer?.observe(scroller.firstElementChild);
    }

    scroller.addEventListener('scroll', save, { passive: true });
    for (const name of readerInput) {
      scroller.addEventListener(name, stop, { passive: true });
    }

    return () => {
      observer?.disconnect();
      scroller.removeEventListener('scroll', save);
      for (const name of readerInput) {
        scroller.removeEventListener(name, stop);
      }
    };
  }, [scroller, entry]);

  return null;
}
