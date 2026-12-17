import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';

/**
 * Explicit registration of scroll containers with a workspace scroll memory
 * (component-tree-and-scrolling.md, "Scroll memory registration").
 *
 * A screen declares which of its scroll containers the workspace remembers, under an id it
 * chooses; the workspace owns the offsets and the restore. Nothing scans the DOM: a container that
 * is not registered is not remembered and opens at the top. Without a registry above it (Primary,
 * a stacked layout, a dialog) registration does nothing.
 */

/**
 * Set on a registered container (its id) or on one that opts out (`off`). It only declares the
 * container's state for the coverage check (`@nevo/ui/testing`); nothing reads it at runtime.
 */
export const SCROLL_MEMORY_ATTRIBUTE = 'data-scroll-memory';
export const SCROLL_MEMORY_OPT_OUT = 'off';

/**
 * Spread on a scroll container the workspace must not remember (it restores its own position, or
 * it is a nested scroller whose offset is not worth keeping).
 */
export const scrollMemoryOptOut = { [SCROLL_MEMORY_ATTRIBUTE]: SCROLL_MEMORY_OPT_OUT } as const;

export interface ScrollMemoryRegistrationOptions {
  /**
   * The container's content is complete (default `true`). While `false` the remembered offset
   * waits; set it for content that arrives asynchronously in pieces, where an early partial height
   * could already hold the offset at the wrong place.
   */
  ready?: boolean;
  /**
   * The workspace puts the remembered offset back (default `true`). `false` only records: the
   * screen restores this container itself on this mount, and two restores would fight.
   */
  restore?: boolean;
}

export interface ScrollMemoryRegistration {
  unregister: () => void;
}

export interface ScrollMemoryRegistry {
  /**
   * Registers `element` under `id`. Returns `null` where the registry does not take it (the
   * element lies outside the registry's panel, e.g. in a portal).
   */
  register: (
    element: HTMLElement,
    id: string,
    options: Required<ScrollMemoryRegistrationOptions>,
  ) => ScrollMemoryRegistration | null;
}

export const ScrollMemoryRegistryContext = createContext<ScrollMemoryRegistry | null>(null);

function resolve(target: RefObject<HTMLElement | null> | HTMLElement | null): HTMLElement | null {
  if (target === null || target instanceof HTMLElement) {
    return target;
  }

  return target.current;
}

/**
 * Registers a scroll container with the workspace scroll memory under `id` (stable for the
 * screen: the panel key already separates tabs and stack entries), or marks it as opted out
 * (`false`). `undefined` declares nothing.
 *
 * `target` is the scrolling element itself, as a ref (read once per registration: keep the element
 * stable for the component's lifetime) or as the element (state from a callback ref).
 */
export function useWorkspaceScrollMemory(
  target: RefObject<HTMLElement | null> | HTMLElement | null,
  id: string | false | undefined,
  { ready = true, restore = true }: ScrollMemoryRegistrationOptions = {},
) {
  const registry = useContext(ScrollMemoryRegistryContext);

  useLayoutEffect(() => {
    const element = resolve(target);
    if (!element || id === undefined) {
      return undefined;
    }

    if (id === false) {
      element.setAttribute(SCROLL_MEMORY_ATTRIBUTE, SCROLL_MEMORY_OPT_OUT);

      return () => element.removeAttribute(SCROLL_MEMORY_ATTRIBUTE);
    }

    // A change of `ready` or `restore` registers again: a restore still waiting starts over with
    // the new readiness, one already done finds the offset it recorded since.
    const registration = registry?.register(element, id, { ready, restore });

    return registration ? () => registration.unregister() : undefined;
  }, [registry, target, id, ready, restore]);
}
