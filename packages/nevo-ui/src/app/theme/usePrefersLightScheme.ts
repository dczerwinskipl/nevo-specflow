import { useSyncExternalStore } from 'react';

import { LIGHT_SCHEME_QUERY } from '../../design-system/themePreference';

function lightSchemeQuery(): MediaQueryList | undefined {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(LIGHT_SCHEME_QUERY)
    : undefined;
}

function subscribe(onChange: () => void): () => void {
  const query = lightSchemeQuery();
  query?.addEventListener('change', onChange);

  return () => query?.removeEventListener('change', onChange);
}

const prefersLight = () => lightSchemeQuery()?.matches ?? false;
const serverSnapshot = () => false;

/** Whether the operating system asks for a light colour scheme; follows changes live. */
export function usePrefersLightScheme(): boolean {
  return useSyncExternalStore(subscribe, prefersLight, serverSnapshot);
}
