/*
 * The user's theme preference and how it reaches the document. Pure and framework-free, so the
 * same rules run in the pre-render bootstrap script and in ThemeProvider. Published as
 * `@nevo/ui/design-system/theme-preference` for build tools.
 */
import { DEFAULT_THEME, themeNames, type ThemeName } from './themes';

export type ThemePreference = ThemeName | 'system';

export const DEFAULT_THEME_PREFERENCE: ThemePreference = DEFAULT_THEME;
export const themePreferences = [
  ...themeNames,
  'system',
] as const satisfies readonly ThemePreference[];

/** The media query that decides the System theme. Without a match, System is dark. */
export const LIGHT_SCHEME_QUERY = '(prefers-color-scheme: light)';

export function isThemePreference(value: unknown): value is ThemePreference {
  return themePreferences.some((preference) => preference === value);
}

/** The stored preference, or the default when none is stored, it is unknown or storage fails. */
export function readThemePreference(
  storage: Pick<Storage, 'getItem'> | undefined,
  storageKey: string,
  defaultPreference: ThemePreference = DEFAULT_THEME_PREFERENCE,
): ThemePreference {
  try {
    const stored = storage?.getItem(storageKey);

    return isThemePreference(stored) ? stored : defaultPreference;
  } catch {
    // Browser storage can be unavailable or blocked; the default theme still applies.
    return defaultPreference;
  }
}

export function resolveTheme(preference: ThemePreference, prefersLight: boolean): ThemeName {
  if (preference === 'system') {
    return prefersLight ? 'light' : 'dark';
  }

  return preference;
}

export function applyDocumentTheme(root: HTMLElement, theme: ThemeName): void {
  root.dataset.nevoTheme = theme;
  root.style.colorScheme = theme;
}

export interface ThemeBootstrapOptions {
  storageKey: string;
  defaultPreference?: ThemePreference;
}

/**
 * An inline script for the start of `<head>`: it applies the stored theme before the first paint,
 * so the page never flashes the other theme. It repeats the rules above without imports.
 */
export function renderThemeBootstrapScript({
  storageKey,
  defaultPreference = DEFAULT_THEME_PREFERENCE,
}: ThemeBootstrapOptions): string {
  const preferences = JSON.stringify(themePreferences);

  return `(function(){var p=${JSON.stringify(defaultPreference)};try{var s=window.localStorage.getItem(${JSON.stringify(storageKey)});if(${preferences}.indexOf(s)>=0){p=s;}}catch(e){}var t=p==='system'?(window.matchMedia&&window.matchMedia(${JSON.stringify(LIGHT_SCHEME_QUERY)}).matches?'light':'dark'):p;var r=document.documentElement;r.setAttribute('data-nevo-theme',t);r.style.colorScheme=t;})();`;
}
