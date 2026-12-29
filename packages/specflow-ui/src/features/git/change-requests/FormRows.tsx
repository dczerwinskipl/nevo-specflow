import type { ReactNode } from 'react';

/**
 * The rows of a form in the dialogs that create and merge: one group, so 8 px apart also on touch,
 * where the rows of the Close dialog stand further apart. There the target of a row is as tall as
 * the row with its gap, so that it does not reach the next one.
 */
export const FormRows = ({ children }: { readonly children: ReactNode }) => (
  <ul className="grid min-w-0 gap-2 pointer-coarse:[--target-size:2rem]">{children}</ul>
);
