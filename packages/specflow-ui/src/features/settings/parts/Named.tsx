import type { ReactNode } from 'react';

/** A thing named in the label column of a row, with its icon. */
export function Named({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-start gap-2 text-content-primary">
      <span className="flex h-[1lh] shrink-0 items-center text-content-secondary">{icon}</span>
      <span className="min-w-0">{children}</span>
    </span>
  );
}
