import { useState } from 'react';
import { createLocalPreference } from '../../../../shared/state/localPreference';
import type { CreateEntryPointId } from './entryPoints';

/** Where this browser keeps the last way to start. */
export const startWayKey = 'nevo:create:start-way';

/** The last way to start chosen in this browser; Manually until one is chosen. */
const lastWay = createLocalPreference<CreateEntryPointId>({
  key: startWayKey,
  parse: (value) => (value === 'agent' ? 'agent' : 'manual'),
  fallback: 'manual',
});

/**
 * The way to start of one Create form. It opens with `initial` (a restored draft's way), else with
 * the last way chosen in this browser. `choose` is the person's own choice and is remembered;
 * `setWay` changes only this form (an archetype that leaves nothing for an agent to start).
 */
export function useStartWay(initial?: CreateEntryPointId) {
  const [way, setWay] = useState<CreateEntryPointId>(() => initial ?? lastWay.read());

  return {
    way,
    setWay,
    choose: (next: CreateEntryPointId) => {
      lastWay.write(next);
      setWay(next);
    },
  };
}
