import { useState } from 'react';

/** Which findings of a list have their details open; `initial` ones are from the start. */
export function useOpenDetails(initial: readonly string[] = []) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(initial));

  return {
    isOpen: (id: string) => open.has(id),
    toggle: (id: string) =>
      setOpen((current) => {
        const next = new Set(current);
        if (!next.delete(id)) {
          next.add(id);
        }

        return next;
      }),
  };
}
