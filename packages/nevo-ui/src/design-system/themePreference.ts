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

const STORAGE_KEY_PATTERN = /^[\w.:-]+$/u;

/** A JS literal that is also safe inside an inline `<script>`: no `</script>` or line separators. */
function scriptLiteral(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</gu, '\\u003c')
    .replace(/>/gu, '\\u003e')
    .replace(/\u2028/gu, '\\u2028')
    .replace(/\u2029/gu, '\\u2029');
}

/**
 * An inline script for the start of `<head>`: it applies the stored theme before the first paint,
 * so the page never flashes the other theme. It repeats the rules above without imports. Inputs
 * are validated and every literal is escaped for an inline `<script>` context.
 */
export function renderThemeBootstrapScript({
  storageKey,
  defaultPreference = DEFAULT_THEME_PREFERENCE,
}: ThemeBootstrapOptions): string {
  if (!STORAGE_KEY_PATTERN.test(storageKey)) {
    throw new Error(`Invalid theme storage key: ${JSON.stringify(storageKey)}`);
  }

  if (!isThemePreference(defaultPreference)) {
    throw new Error(`Invalid default theme preference: ${JSON.stringify(defaultPreference)}`);
  }

  const preferences = scriptLiteral(themePreferences);

  return `(function(){var p=${scriptLiteral(defaultPreference)};try{var s=window.localStorage.getItem(${scriptLiteral(storageKey)});if(${preferences}.indexOf(s)>=0){p=s;}}catch(e){}var t=p==='system'?(window.matchMedia&&window.matchMedia(${scriptLiteral(LIGHT_SCHEME_QUERY)}).matches?'light':'dark'):p;var r=document.documentElement;r.setAttribute('data-nevo-theme',t);r.style.colorScheme=t;})();`;
}
