import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '@nevo/ui';

interface TreeSearchBarProps extends HTMLAttributes<HTMLDivElement> {
  /** The `TreeSearchField` (give it `flex-1`) and an optional trailing control. */
  children: ReactNode;
}

/**
 * The search row of a tree pane: the field and an optional trailing control across the pane's full
 * width, with the same 12 px inset around the row. Both trees keep the bar sticky with one
 * opaque workspace material at rest and while pinned, without a scroll-triggered divider or
 * surface change.
 */
export const TreeSearchBar = forwardRef<HTMLDivElement, TreeSearchBarProps>(function TreeSearchBar(
  { children, className, ...props },
  ref,
) {
  return (
    <div
      ref={ref}
      role="search"
      className={cn(
        'workspace-docked-bar sticky top-0 z-10 flex min-w-0 items-center gap-1 p-3',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
});
