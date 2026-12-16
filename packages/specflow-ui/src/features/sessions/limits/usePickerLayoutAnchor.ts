import { useLayoutEffect, useRef } from 'react';
import { retainPickerPrefix } from './retainPickerPrefix';
import { retainStartScrollCapacity } from './retainStartScrollCapacity';

interface ActiveAnchor {
  owner: HTMLElement;
  visual: HTMLElement;
  viewport: HTMLElement;
  contentTop: number;
  scrollTop: number;
  previousAnchoring: string;
  containerWidth: number;
  viewportWidth: number;
  returningFromMenu: boolean;
  prefix?: ReturnType<typeof retainPickerPrefix>;
  capacity?: ReturnType<typeof retainStartScrollCapacity>;
  releaseFrame?: () => void;
}

function scrollViewport(element: HTMLElement): HTMLElement | undefined {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/^(auto|scroll)$/.test(getComputedStyle(parent).overflowY)) {
      return parent;
    }
  }
}

/** Preserve an active decision through observed async geometry, never through a guessed time window. */
export function usePickerLayoutAnchor(
  providerId: string,
  onInteractionActiveChange?: (active: boolean) => void,
) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element =
      root.current?.closest<HTMLElement>('[data-agent-configuration]') ?? root.current;
    if (!element) {
      return;
    }

    let anchor: ActiveAnchor | undefined;
    let outsidePointer = false;
    let content: MutationObserver | undefined;
    let sizes: ResizeObserver | undefined;
    const clear = () => {
      outsidePointer = false;
      if (anchor) {
        anchor.viewport.removeEventListener('scroll', onScroll);
        anchor.viewport.style.overflowAnchor = anchor.previousAnchoring;
        anchor.prefix?.release();
        anchor.capacity?.release();
        anchor.releaseFrame?.();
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
      if (outsidePointer) {
        return true;
      }

      const focused = document.activeElement;
      if (focused === current.owner || current.owner.contains(focused)) {
        return true;
      }

      return (
        ownsMenu(focused, current) ||
        (current.returningFromMenu &&
          (!focused ||
            focused === document.body ||
            focused === current.owner.closest('[role="dialog"]')))
      );
    };

    const adjust = () => {
      if (!anchor) {
        return;
      }

      if (!anchor.visual.isConnected || !ownsFocus(anchor)) {
        clear();

        return;
      }

      if (
        Math.abs(element.getBoundingClientRect().width - anchor.containerWidth) > 0.5 ||
        Math.abs(anchor.viewport.getBoundingClientRect().width - anchor.viewportWidth) > 0.5
      ) {
        clear();

        return;
      }

      const beforeMaximum = Math.max(
        0,
        anchor.viewport.scrollHeight - anchor.viewport.clientHeight,
      );
      if (
        anchor.capacity &&
        anchor.scrollTop > beforeMaximum &&
        Math.abs(anchor.viewport.scrollTop - beforeMaximum) < 1
      ) {
        anchor.capacity.ensure(anchor.scrollTop);
        anchor.viewport.scrollTop = anchor.scrollTop;
      }

      anchor.prefix?.update();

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
        const desired = anchor.viewport.scrollTop + delta;
        anchor.capacity?.ensure(desired);
        anchor.viewport.scrollTop = desired;
        // A flex host may settle after the setter and clamp its intermediate range. Keep the
        // requested reader position for the next observed layout, rather than adopting that clamp.
        anchor.scrollTop = anchor.capacity ? desired : anchor.viewport.scrollTop;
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

      const sameInteraction = anchor?.viewport === viewport;
      const prefix = sameInteraction ? anchor?.prefix : undefined;
      const capacity = sameInteraction ? anchor?.capacity : undefined;
      const releaseFrame = sameInteraction ? anchor?.releaseFrame : undefined;
      if (releaseFrame && anchor) {
        anchor.releaseFrame = undefined;
      }

      if (prefix && anchor) {
        prefix.retarget(visual);
        anchor.prefix = undefined;
      }

      if (capacity && anchor) {
        anchor.capacity = undefined;
      }

      clear();
      anchor = {
        releaseFrame: releaseFrame ?? (() => onInteractionActiveChange?.(false)),
        prefix: prefix ?? retainPickerPrefix(element, visual, viewport),
        capacity: capacity ?? retainStartScrollCapacity(viewport),
        owner,
        visual,
        viewport,
        contentTop: rect.top + viewport.scrollTop,
        scrollTop: viewport.scrollTop,
        previousAnchoring: viewport.style.overflowAnchor,
        containerWidth: element.getBoundingClientRect().width,
        viewportWidth: bounds.width,
        returningFromMenu: false,
      };
      onInteractionActiveChange?.(true);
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

      return true;
    };

    const onFocus = (event: FocusEvent) => {
      if (anchor && ownsFocus(anchor)) {
        if (ownsMenu(event.target, anchor)) {
          anchor.returningFromMenu = true;
        } else if (event.target === anchor.owner || anchor.owner.contains(event.target as Node)) {
          anchor.returningFromMenu = false;
        }

        // Radix may remove the focused menu item before restoring its trigger. That semantic
        // focus-return interval is still this interaction; a real outside focus/pointer ends it.
        adjust();

        return;
      }

      if (!begin(event.target)) {
        clear();
      }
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

      // Already-focused triggers and provider labels need not emit another focusin.
      if (event.target instanceof Element) {
        const owner =
          event.target.closest<HTMLElement>('button, input[name="provider"]') ??
          event.target.closest('label')?.querySelector<HTMLElement>('input[name="provider"]');
        if (owner && begin(owner)) {
          return;
        }
      }

      if (anchor) {
        // Keep the hit target in place through pointer release. A centered dialog can otherwise
        // move its footer between pointerdown and click when natural height is restored.
        outsidePointer = true;
      }
    };

    const finishPointer = () => {
      if (outsidePointer) {
        outsidePointer = false;
        if (!begin(document.activeElement)) {
          clear();
        }
      }
    };

    begin(document.activeElement);
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('click', finishPointer, true);
    document.addEventListener('pointercancel', finishPointer, true);
    window.addEventListener('resize', clear);
    window.addEventListener('blur', clear);
    window.visualViewport?.addEventListener('resize', clear);

    return () => {
      clear();
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('click', finishPointer, true);
      document.removeEventListener('pointercancel', finishPointer, true);
      window.removeEventListener('resize', clear);
      window.removeEventListener('blur', clear);
      window.visualViewport?.removeEventListener('resize', clear);
    };
  }, [providerId, onInteractionActiveChange]);

  return root;
}
