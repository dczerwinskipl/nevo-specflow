import { createLocalPreference } from '../../../shared/state/localPreference';

/** Local (this browser) preference: whether the source editor wraps long lines. */
export const WRAP_LINES_STORAGE_KEY = 'nevo-specflow.documents.wrapLines';

/** The choice is kept per pane class: a narrow pane and a wide one are read differently. */
export type PaneClass = 'narrow' | 'wide';
export type WrapLinesPreference = Readonly<Partial<Record<PaneClass, boolean>>>;

/**
 * Wrapping is on until the reader turns it off for that pane class: a narrow pane must not scroll
 * sideways to read a line, and a wide one starts the way the editor always did.
 */
export function wrapLinesFor(preference: WrapLinesPreference, pane: PaneClass): boolean {
  return preference[pane] ?? true;
}

function parse(value: unknown): WrapLinesPreference {
  if (typeof value !== 'object' || value === null) {
    return {};
  }

  const { narrow, wide } = value as Record<string, unknown>;

  return {
    ...(typeof narrow === 'boolean' ? { narrow } : {}),
    ...(typeof wide === 'boolean' ? { wide } : {}),
  };
}

const preference = createLocalPreference<WrapLinesPreference>({
  key: WRAP_LINES_STORAGE_KEY,
  parse,
  fallback: {},
});

/** Stores the choice for one pane class (in this browser; in memory when storage is blocked). */
export function setWrapLines(pane: PaneClass, wrap: boolean): void {
  preference.write({ ...preference.read(), [pane]: wrap });
}

/** The stored preference, re-read when it changes (in this tab or another). */
export function useWrapLinesPreference(): WrapLinesPreference {
  return preference.useValue();
}
