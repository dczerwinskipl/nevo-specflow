import { createLocalPreference } from '../../../../shared/state/localPreference';

/** Local (this browser) preferences of the Changes viewer. */
export const CHANGES_VIEWER_PREFERENCES_KEY = 'nevo-specflow.changes.viewer';

/**
 * Split view and Wrap lines are remembered per device. Wrap lines is kept per pane
 * class, the Documents source editor's rule: a narrow pane (no split) and a wide one are read
 * differently, so it starts off on wide layouts and on on narrow ones.
 */
export interface ChangesViewerPreferences {
  /** Absent until the owner chooses: the host's default applies. */
  readonly split?: boolean;
  readonly wrapWide: boolean;
  readonly wrapNarrow: boolean;
}

const DEFAULTS: ChangesViewerPreferences = { wrapWide: false, wrapNarrow: true };

function parse(value: unknown): ChangesViewerPreferences {
  if (typeof value !== 'object' || value === null) {
    return DEFAULTS;
  }

  const stored = value as Record<string, unknown>;
  const flag = (key: 'wrapWide' | 'wrapNarrow') =>
    typeof stored[key] === 'boolean' ? stored[key] : DEFAULTS[key];

  return {
    ...(typeof stored.split === 'boolean' ? { split: stored.split } : {}),
    wrapWide: flag('wrapWide'),
    wrapNarrow: flag('wrapNarrow'),
  };
}

const preferences = createLocalPreference<ChangesViewerPreferences>({
  key: CHANGES_VIEWER_PREFERENCES_KEY,
  parse,
  fallback: DEFAULTS,
});

/** Stores a change of the preferences (in this browser; in memory when storage is blocked). */
export function updateChangesViewerPreferences(change: Partial<ChangesViewerPreferences>): void {
  preferences.write({ ...preferences.read(), ...change });
}

/** The stored preferences, re-read when they change (in this tab or another). */
export function useChangesViewerPreferences(): ChangesViewerPreferences {
  return preferences.useValue();
}
