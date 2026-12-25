import { useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { createEntryMemory } from '../../../../shared/state/entryMemory';

const none: ReadonlySet<string> = new Set();
/** The open parts of every visit of a role in this tab. */
const openParts = createEntryMemory<ReadonlySet<string>>();

/** Which parts of a skill are open: none on a new visit; Back and Forward find them as they were. */
export function useOpenParts(ids: readonly string[]) {
  const [entry = ''] = useState(
    useRouterState({ select: ({ location }) => location.state.__TSR_key }),
  );
  const [open, setOpen] = useState(() => openParts.get(entry) ?? none);
  const change = (next: ReadonlySet<string>) => {
    openParts.set(entry, next);
    setOpen(next);
  };

  const allOpen = ids.every((id) => open.has(id));

  return {
    isOpen: (id: string) => open.has(id),
    toggle: (id: string, isOpen: boolean) =>
      change(new Set(isOpen ? [...open, id] : [...open].filter((other) => other !== id))),
    allOpen,
    toggleAll: () => change(allOpen ? none : new Set(ids)),
  };
}
