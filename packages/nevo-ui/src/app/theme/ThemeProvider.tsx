import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import type { ThemeName } from '../../design-system/themes';
import {
  applyDocumentTheme,
  DEFAULT_THEME_PREFERENCE,
  readThemePreference,
  resolveTheme,
  type ThemePreference,
} from '../../design-system/themePreference';
import { usePrefersLightScheme } from './usePrefersLightScheme';

export interface ThemeContextValue {
  preference: ThemePreference;
  resolvedTheme: ThemeName;
  setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export interface ThemeProviderProps {
  children: ReactNode;
  /** localStorage key of the persisted preference. Match it in the bootstrap script. */
  storageKey?: string;
  defaultPreference?: ThemePreference;
}

function browserStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Owns the theme preference: persists it, follows the system scheme live in System mode, keeps
 * other tabs in sync and applies the resolved theme to <html>. Pair it with
 * `renderThemeBootstrapScript` so the first paint already has the right theme.
 */
export function ThemeProvider({
  children,
  storageKey = 'nevo.theme',
  defaultPreference = DEFAULT_THEME_PREFERENCE,
}: ThemeProviderProps) {
  const [preference, setPreferenceState] = useState(() =>
    readThemePreference(browserStorage(), storageKey, defaultPreference),
  );
  const prefersLight = usePrefersLightScheme();
  const resolvedTheme = resolveTheme(preference, prefersLight);

  useLayoutEffect(() => {
    applyDocumentTheme(document.documentElement, resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        setPreferenceState(readThemePreference(browserStorage(), storageKey, defaultPreference));
      }
    };

    window.addEventListener('storage', onStorage);

    return () => window.removeEventListener('storage', onStorage);
  }, [defaultPreference, storageKey]);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      setPreferenceState(next);
      try {
        browserStorage()?.setItem(storageKey, next);
      } catch {
        // The choice still applies to this page when storage is unavailable or blocked.
      }
    },
    [storageKey],
  );

  const value = useMemo(
    () => ({ preference, resolvedTheme, setPreference }),
    [preference, resolvedTheme, setPreference],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }

  return context;
}
