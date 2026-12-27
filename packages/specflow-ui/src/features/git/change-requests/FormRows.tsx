import type { ReactNode } from 'react';

/**
 * The rows of a form in the dialogs that create and merge: one group, so 8 px apart also on touch,
 * where the rows of the Close dialog stand further apart.
 */
export function FormRows({ children }: { readonly children: ReactNode }) {
  return <ul className="grid min-w-0 gap-2">{children}</ul>;
}
