import type { ReactNode } from 'react';
import { cn, fastColorTransitionClassName } from '@nevo/ui';

/**
 * The geometry of a product navigation row (Session Context's rows, the hand-off record of the
 * Session conversation): three tracks, so icons, text and trailing marks line up from row to row.
 *
 * ```text
 * [ icon-md ] 12px [ text ................................ ] 12px [ trailing (icon-sm) ]
 * ```
 *
 * - The row has no inline padding of its own: the leading icon starts at the content edge owned by
 *   the host, and the trailing track ends at the other content edge. Hover and focus surfaces bleed
 *   outward into the host padding through a `::before` (`-inset-x-2`) instead of pushing the
 *   visible content inward.
 * - A one-line row is 40 px (`py-2.5` + a 20 px `body-md` line); a multi-line row grows from its
 *   content. On coarse pointers the hit area is expanded on the block axis to the touch target
 *   (`--target-size`) without growing the visual row (component-guidelines "Target size").
 */
export const navigationRowGridClassName =
  'grid w-full min-w-0 grid-cols-[var(--spacing-icon-md)_minmax(0,1fr)_var(--spacing-icon-sm)] items-center gap-x-3 py-2.5 text-left';

export interface NavigationRowProps {
  /** The leading track's content (an icon, a status mark). */
  readonly leading: ReactNode;
  /**
   * `center` (default): the leading mark is centred on the whole row. `first-line`: it stays on the
   * first line of a multi-line row (a record whose first line is the subject).
   */
  readonly leadingAlign?: 'center' | 'first-line';
  /** Extra classes of the leading track (its colour). */
  readonly leadingClassName?: string;
  /** The text track: a label and an optional secondary line. */
  readonly children: ReactNode;
  /** The trailing track (a chevron, a menu); absent: the track stays empty unless `spanTrailing`. */
  readonly trailing?: ReactNode;
  /** Span the content across the trailing track when `trailing` is omitted (e.g. inline `SplitButton`). */
  readonly spanTrailing?: boolean;
  /** When omitted the row is static (no hover); the geometry stays identical. */
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
  /** Extra classes of the list item (a divider between rows). */
  readonly className?: string;
}

/** One `<li>` on the {@link navigationRowGridClassName} geometry, a button when it opens something. */
export function NavigationRow({
  leading,
  leadingAlign = 'center',
  leadingClassName,
  children,
  trailing,
  spanTrailing = false,
  onClick,
  ariaLabel,
  className,
}: NavigationRowProps) {
  const spansTrailing = spanTrailing && trailing === undefined;
  const body = (
    <>
      <span
        className={cn(
          'relative flex items-center justify-center',
          leadingAlign === 'first-line' && 'self-start pt-0.5',
          leadingClassName,
        )}
      >
        {leading}
      </span>
      <span className={cn('relative grid min-w-0 gap-0.5', spansTrailing && 'col-span-2')}>
        {children}
      </span>
      {spansTrailing ? null : (trailing ?? <span aria-hidden="true" />)}
    </>
  );

  return (
    <li className={cn('min-w-0', className)}>
      {onClick ? (
        <button
          type="button"
          data-focus-ring="delegated"
          aria-label={ariaLabel}
          onClick={onClick}
          className={cn(
            navigationRowGridClassName,
            'group relative cursor-pointer outline-none',
            // Hover/focus surface bleeds into the host's inline padding; content stays on the grid.
            "before:absolute before:-inset-x-2 before:inset-y-0.5 before:rounded-control before:content-['']",
            'before:transition-colors before:[transition-duration:var(--motion-duration-fast)] motion-reduce:before:transition-none',
            'hover:before:bg-surface-hover focus-visible:before:outline-2 focus-visible:before:outline-focus-ring',
            // Touch target: expand the block axis only, never the visual row.
            "after:absolute after:inset-x-0 after:top-1/2 after:h-[max(100%,var(--target-size))] after:-translate-y-1/2 after:content-['']",
            fastColorTransitionClassName,
          )}
        >
          {body}
        </button>
      ) : (
        <div className={navigationRowGridClassName}>{body}</div>
      )}
    </li>
  );
}
