import { forwardRef, type AnchorHTMLAttributes } from 'react';
import { createLink } from '@tanstack/react-router';
import { cn, hitAreaBlockClassName, Link, linkVariants } from '@nevo/ui';

/** Shared link/button treatment for a body Back, including local flow steps. */
export const flowBackClassName = cn(
  linkVariants({ layout: 'standalone', tone: 'muted' }),
  'min-w-0 gap-1.5 outline-none focus-visible:outline-2 focus-visible:outline-focus-ring active:bg-surface-hover disabled:pointer-events-none disabled:opacity-50',
);
/**
 * Breadcrumbs own current-page semantics; ancestors still use canonical router links. The block-axis
 * hit area lifts the one-line label to the target-size floor without changing how it looks.
 */
export const LocationLink = createLink(
  forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement>>(function AncestorLink(
    { className, ...props },
    ref,
  ) {
    return (
      <a
        {...props}
        ref={ref}
        className={cn(
          'outline-none focus-visible:outline-2 focus-visible:outline-focus-ring',
          hitAreaBlockClassName,
          className,
        )}
        aria-current={undefined}
      />
    );
  }),
);

/** A contextual "back" link standing alone in its own row: DS standalone layout owns the hit area. */
export const BackLink = createLink(
  forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement>>(function BackAnchor(
    { className, ...props },
    ref,
  ) {
    return (
      <Link
        {...props}
        ref={ref}
        layout="standalone"
        tone="muted"
        className={cn(flowBackClassName, className)}
        aria-current={undefined}
      />
    );
  }),
);

/** A router link that stands alone in its own row (for example "all sessions"): DS standalone layout owns the hit area. */
export const StandaloneLink = createLink(
  forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement>>(function StandaloneAnchor(
    { className, ...props },
    ref,
  ) {
    return (
      <Link
        {...props}
        ref={ref}
        layout="standalone"
        className={cn('gap-1.5 text-body-sm', className)}
        aria-current={undefined}
      />
    );
  }),
);
