import { useState } from 'react';

/** Which findings of a list have their details open; `lead` does until the reader hides it. */
export function useOpenDetails(lead?: string) {
  const [touched, setTouched] = useState<Readonly<Record<string, boolean>>>({});
  const isOpen = (id: string) => touched[id] ?? id === lead;

  return {
    isOpen,
    toggle: (id: string) => setTouched((current) => ({ ...current, [id]: !isOpen(id) })),
  };
}
