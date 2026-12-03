import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '@nevo/ui';

interface TreeSearchBarProps extends HTMLAttributes<HTMLDivElement> {
  /** The `TreeSearchField` (give it `flex-1`) and an optional trailing control. */
  children: ReactNode;
}

/**
 * The search row of a tree pane: the field and an optional trailing control across the pane's full
 * width, with the same 12 px inset around the row. Both trees keep this transparent row
 * outside their list viewport: it needs no sticky overlay, divider or separate surface.
 */
export const TreeSearchBar = forwardRef<HTMLDivElement, TreeSearchBarProps>(function TreeSearchBar(
  { children, className, ...props },
  ref,
) {
  return (
    <div
      ref={ref}
      role="search"
      className={cn('flex min-w-0 items-center gap-1 p-3', className)}
      {...props}
    >
      {children}
    </div>
  );
});
