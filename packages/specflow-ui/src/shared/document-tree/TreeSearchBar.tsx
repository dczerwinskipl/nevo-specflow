import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '@nevo/ui';

interface TreeSearchBarProps extends HTMLAttributes<HTMLDivElement> {
  /** The `TreeSearchField` (give it `flex-1`) and an optional trailing control. */
  children: ReactNode;
  /**
   * Stays at the top of the scroller (opt-in), using the workspace's opaque material
   * throughout scrolling so rows cannot show through it.
   */
  sticky?: boolean;
}

/**
 * The search row of a tree pane: the field and an optional trailing control across the pane's full
 * width, with the same 12 px inset above, below and beside the field. A sticky bar keeps one
 * opaque workspace material at rest and while pinned, without a scroll-triggered divider or
 * surface change. A bar that is not sticky has no surface of its own.
 */
export const TreeSearchBar = forwardRef<HTMLDivElement, TreeSearchBarProps>(function TreeSearchBar(
  { children, sticky = false, className, ...props },
  ref,
) {
  return (
    <div
      ref={ref}
      role="search"
      className={cn(
        'flex min-w-0 items-center gap-1 p-3',
        sticky && 'workspace-docked-bar sticky top-0 z-10',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
});
