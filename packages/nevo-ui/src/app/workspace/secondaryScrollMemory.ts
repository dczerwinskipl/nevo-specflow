import { createContext, useContext, useLayoutEffect, useMemo, type RefObject } from 'react';
import {
  SCROLL_MEMORY_ATTRIBUTE,
  type ScrollMemoryRegistration,
  type ScrollMemoryRegistry,
} from '../../components/layout/ScrollArea/scrollMemoryRegistration';

/**
 * Scroll memory for the Secondary's root tabs (secondary-navigation.md, "Root tabs lifecycle").
 *
 * Only the active tab's screen is mounted, so its scroll viewports disappear when another tab is
 * shown. The workspace keeps the last offset of each REGISTERED scroll container of a tab panel,
 * keyed by `(tab id, stack entry instance)` and the id the screen registered the container under
 * (`useWorkspaceScrollMemory`, `ScrollArea scrollMemoryId`, `AppWorkspaceBody` as `body`), and puts
 * it back when the same entry is shown again. It is NOT keep-alive: nothing but numbers is
 * retained. Selection, filters and drafts remain product state.
 *
 * Nothing scans the DOM: a scroll event of an unregistered element is never even observed.
 */

export interface SecondaryScrollMemory {
  /** Stores `top` for the container registered as `id` in `key`'s panel. */
  remember: (key: string, id: string, top: number) => void;
  /** The remembered offset of `id` in `key`'s panel. */
  recall: (key: string, id: string) => number | undefined;
  /** Drops one entry's offsets (the entry was popped, replaced or its tab closed). */
  forget: (tabId: string, entryKey: number) => void;
  /** Drops every offset of one tab. */
  forgetTab: (tabId: string) => void;
  /** Drops everything (scope change). */
  clear: () => void;
}

const SEPARATOR = '\u0000';

export function secondaryScrollKey(tabId: string, entryKey: number | string): string {
  return `${tabId}${SEPARATOR}${entryKey}`;
}

export function createSecondaryScrollMemory(): SecondaryScrollMemory {
  const offsets = new Map<string, Map<string, number>>();

  return {
    remember: (key, id, top) => {
      const panel = offsets.get(key) ?? new Map<string, number>();
      if (top > 0) {
        panel.set(id, top);
      } else {
        panel.delete(id);
      }

      if (panel.size > 0) {
        offsets.set(key, panel);
      } else {
        offsets.delete(key);
      }
    },
    recall: (key, id) => offsets.get(key)?.get(id),
    forget: (tabId, entryKey) => {
      offsets.delete(secondaryScrollKey(tabId, entryKey));
    },
    forgetTab: (tabId) => {
      for (const key of [...offsets.keys()]) {
        if (key.startsWith(`${tabId}${SEPARATOR}`)) {
          offsets.delete(key);
        }
      }
    },
    clear: () => offsets.clear(),
  };
}

export const SecondaryScrollMemoryContext = createContext<SecondaryScrollMemory | null>(null);

/**
 * Marks the tab panel element with its registry's `panelId` (`scrollMemoryPanelAttributes`). A
 * container registers only when the nearest marked panel around it is the registry's own: not in a
 * portal, not in another panel nested inside or around it.
 */
export const SCROLL_MEMORY_PANEL_ATTRIBUTE = 'data-scroll-memory-panel';

let panelCount = 0;

/**
 * Safety net only: how long a restore keeps waiting for a ready container's content to grow tall
 * enough. The restore itself follows the content (registration, readiness, growth); this bounds a
 * container whose content stays shorter than before, so it does not jump much later.
 */
export const RESTORE_TIMEOUT_MS = 10_000;

const userGestures = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

interface Entry {
  readonly element: HTMLElement;
  readonly id: string;
  /** The offset still to put back; `undefined` once there is nothing to restore. */
  pending: number | undefined;
  stop: () => void;
}

export interface SecondaryScrollRegistry extends ScrollMemoryRegistry {
  /**
   * The identity of the panel this registry belongs to, the value of its panel element's
   * `SCROLL_MEMORY_PANEL_ATTRIBUTE`. An attribute value, not a ref: a screen registers in its own
   * layout effect, before React attaches the ref of the panel around it.
   */
  readonly panelId: string;
  /** A user gesture in the panel: every waiting restore stops, and none starts later. */
  cancelRestores: () => void;
}

function warnDuplicate(id: string) {
  if (import.meta.env.DEV) {
    console.warn(
      `[workspace scroll memory] Two scroll containers are registered as "${id}" in one Secondary panel; the last one wins. Give each its own id.`,
    );
  }
}

/** The registry of one shown panel (`key`). */
export function createSecondaryScrollRegistry(
  memory: SecondaryScrollMemory,
  key: string,
): SecondaryScrollRegistry {
  const entries = new Map<string, Entry>();
  // Ids whose restore is decided in this panel mount: the first registration of an id with ready
  // content restores (or finds nothing to restore, or leaves it to the screen); every later one
  // (another view under the same id, a re-registration) only records, so an offset left by one
  // view never jumps into the next. A restore interrupted while it waits is undecided again.
  const settled = new Set<string>();
  let cancelled = false;
  panelCount += 1;
  const panelId = String(panelCount);

  const restoreInto = (entry: Entry, top: number) => {
    const { element } = entry;
    let resizeObserver: ResizeObserver | undefined;
    let mutationObserver: MutationObserver | undefined;
    // The safety net (see `RESTORE_TIMEOUT_MS`); cleared as soon as the restore ends otherwise.
    const timeout = setTimeout(() => finish(), RESTORE_TIMEOUT_MS);

    const finish = () => {
      entry.pending = undefined;
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      clearTimeout(timeout);
    };

    const attempt = () => {
      if (entry.pending === undefined) {
        return;
      }

      // The content can hold the offset: put it back.
      if (element.scrollHeight - element.clientHeight >= top - 0.5) {
        element.scrollTop = top;
        finish();
      }
    };

    entry.pending = top;
    entry.stop = finish;
    attempt();
    if (entry.pending === undefined) {
      return;
    }

    // Not tall enough yet: follow the content. The container's own box and each of its children
    // report their size; a child added later is observed as it arrives.
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(attempt);
      resizeObserver = observer;
      observer.observe(element);
      for (const child of element.children) {
        observer.observe(child);
      }

      if (typeof MutationObserver !== 'undefined') {
        mutationObserver = new MutationObserver((records) => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              if (node instanceof Element) {
                observer.observe(node);
              }
            }
          }
        });
        mutationObserver.observe(element, { childList: true });
      }
    }
  };

  return {
    panelId,
    register: (element, id, { ready, restore }) => {
      // Only a container of this registry's own panel: the nearest marked panel around it.
      const panel = element.closest(`[${SCROLL_MEMORY_PANEL_ATTRIBUTE}]`);
      if (panel?.getAttribute(SCROLL_MEMORY_PANEL_ATTRIBUTE) !== panelId) {
        return null;
      }

      const previous = entries.get(id);
      if (previous && previous.element !== element) {
        warnDuplicate(id);
        previous.stop();
        previous.pending = undefined;
        previous.element.removeAttribute(SCROLL_MEMORY_ATTRIBUTE);
      }

      const entry: Entry = { element, id, pending: undefined, stop: () => undefined };
      entries.set(id, entry);
      element.setAttribute(SCROLL_MEMORY_ATTRIBUTE, id);

      const onScroll = () => {
        // While a restore waits, the container's offset is not the reader's.
        if (entry.pending === undefined && entries.get(id) === entry) {
          memory.remember(key, id, element.scrollTop);
        }
      };

      element.addEventListener('scroll', onScroll, { passive: true });

      const wanted = memory.recall(key, id);
      const first = !settled.has(id);
      if (ready) {
        settled.add(id);
      }

      if (restore && first && wanted !== undefined && !cancelled) {
        if (ready) {
          restoreInto(entry, wanted);
        } else {
          // Waits for the registration that declares the content ready; until then the
          // container's offset is not the reader's either.
          entry.pending = wanted;
        }
      }

      const registration: ScrollMemoryRegistration = {
        unregister: () => {
          // A restore torn down while it still waited (a re-registration with new readiness, a
          // StrictMode remount) is not decided: the next registration of the id takes it over.
          if (entry.pending !== undefined && entries.get(id) === entry) {
            settled.delete(id);
          }

          entry.stop();
          entry.pending = undefined;
          element.removeEventListener('scroll', onScroll);
          if (entries.get(id) === entry) {
            entries.delete(id);
            element.removeAttribute(SCROLL_MEMORY_ATTRIBUTE);
          }
        },
      };

      return registration;
    },
    cancelRestores: () => {
      cancelled = true;
      for (const entry of entries.values()) {
        entry.stop();
        entry.pending = undefined;
      }
    },
  };
}

/**
 * The registry of the Secondary tab panel shown under `key`, or `null` (no memory provider, no
 * key: inert). A user gesture in `panelRef` stops every waiting restore, so it never fights the
 * user. The caller provides it through `ScrollMemoryRegistryContext` and marks the panel element
 * with `scrollMemoryPanelAttributes(registry)`.
 */
export function useSecondaryScrollRegistry(
  panelRef: RefObject<HTMLElement | null>,
  key: string | undefined,
): SecondaryScrollRegistry | null {
  const memory = useContext(SecondaryScrollMemoryContext);
  const registry = useMemo(
    () => (memory && key !== undefined ? createSecondaryScrollRegistry(memory, key) : null),
    [memory, key],
  );

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || !registry) {
      return undefined;
    }

    const cancel = () => registry.cancelRestores();
    for (const type of userGestures) {
      panel.addEventListener(type, cancel, { passive: true });
    }

    // No cancel on cleanup: each registration stops its own restore when it goes.
    return () => {
      for (const type of userGestures) {
        panel.removeEventListener(type, cancel);
      }
    };
  }, [panelRef, registry]);

  return registry;
}

/** The attribute that makes an element `registry`'s panel; none without a registry. */
export function scrollMemoryPanelAttributes(
  registry: SecondaryScrollRegistry | null,
): Record<string, string> {
  return registry ? { [SCROLL_MEMORY_PANEL_ATTRIBUTE]: registry.panelId } : {};
}
