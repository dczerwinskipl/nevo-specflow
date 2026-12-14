import { useLayoutEffect, useRef } from 'react';

interface ActiveAnchor {
  owner: HTMLElement;
  visual: HTMLElement;
  viewport: HTMLElement;
  contentTop: number;
  scrollTop: number;
  previousAnchoring: string;
}

function scrollViewport(element: HTMLElement): HTMLElement | undefined {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/^(auto|scroll)$/.test(getComputedStyle(parent).overflowY)) {
      return parent;
    }
  }
}

/** Preserve an active decision through observed async geometry, never through a guessed time window. */
export function usePickerLayoutAnchor(providerId: string) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element =
      root.current?.closest<HTMLElement>('[data-agent-configuration]') ?? root.current;
    if (!element) {
      return;
    }

    let anchor: ActiveAnchor | undefined;
    let content: MutationObserver | undefined;
    let sizes: ResizeObserver | undefined;
    const clear = () => {
      if (anchor) {
        anchor.viewport.removeEventListener('scroll', onScroll);
        anchor.viewport.style.overflowAnchor = anchor.previousAnchoring;
      }

      anchor = undefined;
      content?.disconnect();
      sizes?.disconnect();
    };

    const ownsMenu = (target: EventTarget | null, current: ActiveAnchor) => {
      const menu =
        target instanceof Element ? target.closest('[role="menu"], [role="listbox"]') : null;

      return Boolean(
        menu &&
        current.owner.getAttribute('aria-expanded') === 'true' &&
        (menu.id === current.owner.getAttribute('aria-controls') ||
          menu.getAttribute('aria-labelledby') === current.owner.id),
      );
    };

    const ownsFocus = (current: ActiveAnchor) => {
      const focused = document.activeElement;
      if (focused === current.owner || current.owner.contains(focused)) {
        return true;
      }

      return ownsMenu(focused, current);
    };

    const adjust = () => {
      if (!anchor) {
        return;
      }

      if (!anchor.visual.isConnected || !ownsFocus(anchor)) {
        clear();

        return;
      }

      // Content movement is independent of the reader's scroll delta, including when a native
      // scroll event and a layout change arrive in the same frame.
      const current = anchor.visual.getBoundingClientRect().top + anchor.viewport.scrollTop;
      const maximum = Math.max(0, anchor.viewport.scrollHeight - anchor.viewport.clientHeight);
      // Shrinking real content can clamp scrollTop even with native anchoring disabled.
      // That mandatory movement already accounts for part of the content delta.
      const clamp =
        anchor.scrollTop > maximum && Math.abs(anchor.viewport.scrollTop - maximum) < 1
          ? maximum - anchor.scrollTop
          : 0;
      const delta = current - anchor.contentTop - clamp;
      if (Math.abs(delta) > 0.5) {
        anchor.viewport.scrollTop += delta;
        anchor.scrollTop = anchor.viewport.scrollTop;
      }

      anchor.contentTop = anchor.visual.getBoundingClientRect().top + anchor.viewport.scrollTop;
    };

    const onScroll = () => {
      if (anchor && Math.abs(anchor.viewport.scrollTop - anchor.scrollTop) > 0.5) {
        adjust();
        if (!anchor) {
          return;
        }

        anchor.scrollTop = anchor.viewport.scrollTop;
        const visual = anchor.visual.getBoundingClientRect();
        const viewport = anchor.viewport.getBoundingClientRect();
        if (visual.bottom <= viewport.top || visual.top >= viewport.bottom) {
          clear();
        }
      }
    };

    const begin = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) {
        return;
      }

      const card = target.closest<HTMLElement>('[data-choice-card]');
      const radio = card?.querySelector<HTMLInputElement>('input[name="provider"]');
      if (!element.contains(target) || (card && radio?.value !== providerId)) {
        return;
      }

      const owner = target.closest<HTMLElement>('button, input[name="provider"]');
      if (!owner || owner.matches(':disabled')) {
        return;
      }

      const configuration = card?.querySelector<HTMLElement>(
        '[data-choice-configuration], [role="group"]',
      );
      const visual =
        owner === radio
          ? ((configuration && !configuration.querySelector('button')
              ? configuration
              : undefined) ??
            card?.querySelector<HTMLElement>('[data-choice-header]') ??
            card ??
            owner)
          : owner;
      const viewport = scrollViewport(owner);
      if (!viewport) {
        return;
      }

      const rect = visual.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
        return;
      }

      clear();
      anchor = {
        owner,
        visual,
        viewport,
        contentTop: rect.top + viewport.scrollTop,
        scrollTop: viewport.scrollTop,
        previousAnchoring: viewport.style.overflowAnchor,
      };
      // Exactly one owner adjusts this viewport while the active control is being preserved.
      viewport.style.overflowAnchor = 'none';
      viewport.addEventListener('scroll', onScroll, { passive: true });
      sizes = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(adjust);
      const observe = () => {
        sizes?.disconnect();
        for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
          sizes?.observe(parent);
          if (parent === viewport) {
            break;
          }
        }

        element.querySelectorAll('[data-choice-card]').forEach((item) => sizes?.observe(item));
        Array.from(viewport.children).forEach((item) => sizes?.observe(item));
      };

      observe();
      content =
        typeof MutationObserver === 'undefined'
          ? undefined
          : new MutationObserver(() => {
              observe();
              adjust();
            });
      content?.observe(viewport, { childList: true, subtree: true, characterData: true });
    };

    const onFocus = (event: FocusEvent) => {
      if (anchor && ownsFocus(anchor)) {
        return;
      }

      clear();
      begin(event.target);
    };

    const onPointer = (event: PointerEvent) => {
      if (anchor && ownsMenu(event.target, anchor)) {
        return;
      }

      if (anchor && event.target instanceof Element && anchor.viewport.contains(event.target)) {
        const interactive = event.target.closest(
          'button, input, select, textarea, a, [contenteditable="true"]',
        );
        const providerLabel = event.target
          .closest('label')
          ?.querySelector('input[name="provider"]');
        if (!interactive && !providerLabel) {
          return;
        }
      }

      clear();
      // Already-focused triggers and provider labels need not emit another focusin.
      if (event.target instanceof Element) {
        const owner =
          event.target.closest<HTMLElement>('button, input[name="provider"]') ??
          event.target.closest('label')?.querySelector<HTMLElement>('input[name="provider"]');
        if (owner) {
          begin(owner);
        }
      }
    };

    begin(document.activeElement);
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('resize', clear);
    window.visualViewport?.addEventListener('resize', clear);

    return () => {
      clear();
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('resize', clear);
      window.visualViewport?.removeEventListener('resize', clear);
    };
  }, [providerId]);

  return root;
}
