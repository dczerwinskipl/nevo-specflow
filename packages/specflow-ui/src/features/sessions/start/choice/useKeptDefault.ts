import { useState } from 'react';

/**
 * The provider a form preselects while the user chose none: the first `proposed`, kept for as long
 * as it is in `available`. The list is read again while the form is open, and a provider that can
 * start again must not replace the one the user already sees. `scope`: what the user chose that the
 * proposal depends on; another scope takes the proposal anew.
 */
export function useKeptDefault(
  proposed: string | undefined,
  available: readonly string[],
  scope = '',
): string | undefined {
  const [kept, setKept] = useState({ id: proposed, scope });
  if (kept.scope === scope && kept.id !== undefined && available.includes(kept.id)) {
    return kept.id;
  }

  if (kept.scope !== scope || kept.id !== proposed) {
    setKept({ id: proposed, scope });
  }

  return proposed;
}
