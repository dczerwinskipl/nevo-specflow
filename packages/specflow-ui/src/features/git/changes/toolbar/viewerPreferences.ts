import { useSyncExternalStore } from 'react';

/** Local (this browser) preferences of the Changes viewer. */
export const CHANGES_VIEWER_PREFERENCES_KEY = 'nevo-specflow.changes.viewer';

/**
 * Split view and Wrap lines are remembered per device (contract §4.3). Wrap lines is kept per pane
 * class, the Documents source editor's rule: a narrow pane (no split) and a wide one are read
 * differently, so it starts off on wide layouts and on on narrow ones.
 */
export interface ChangesViewerPreferences {
  readonly split: boolean;
  readonly wrapWide: boolean;
  readonly wrapNarrow: boolean;
}

const DEFAULTS: ChangesViewerPreferences = { split: false, wrapWide: false, wrapNarrow: true };

const listeners = new Set<() => void>();
let cache: { raw: string | null; value: ChangesViewerPreferences } = {
  raw: null,
  value: DEFAULTS,
};
// The choice made in this page; another tab's change (a storage event) replaces it.
let memory: ChangesViewerPreferences | undefined;

function storage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

function parse(raw: string | null): ChangesViewerPreferences {
  if (!raw) {
    return DEFAULTS;
  }

  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) {
      return DEFAULTS;
    }

    const stored = value as Record<string, unknown>;
    const flag = (key: keyof ChangesViewerPreferences) =>
      typeof stored[key] === 'boolean' ? stored[key] : DEFAULTS[key];

    return { split: flag('split'), wrapWide: flag('wrapWide'), wrapNarrow: flag('wrapNarrow') };
  } catch {
    return DEFAULTS;
  }
}

function read(): ChangesViewerPreferences {
  if (memory) {
    return memory;
  }

  let raw: string | null;
  try {
    raw = storage()?.getItem(CHANGES_VIEWER_PREFERENCES_KEY) ?? null;
  } catch {
    return DEFAULTS;
  }

  if (raw !== cache.raw) {
    cache = { raw, value: parse(raw) };
  }

  return cache.value;
}

/** Stores a change of the preferences (in this browser; in memory when storage is blocked). */
export function updateChangesViewerPreferences(change: Partial<ChangesViewerPreferences>): void {
  const next = { ...read(), ...change };
  // This page's choice wins over a storage that may not have taken it.
  memory = next;
  try {
    storage()?.setItem(CHANGES_VIEWER_PREFERENCES_KEY, JSON.stringify(next));
  } catch {
    // Persistence is best effort.
  }

  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === CHANGES_VIEWER_PREFERENCES_KEY) {
      memory = undefined;
      listener();
    }
  };

  window.addEventListener('storage', onStorage);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** The stored preferences, re-read when they change (in this tab or another). */
export function useChangesViewerPreferences(): ChangesViewerPreferences {
  return useSyncExternalStore(subscribe, read, () => DEFAULTS);
}
