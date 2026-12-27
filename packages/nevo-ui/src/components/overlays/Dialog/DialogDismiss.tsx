import { forwardRef } from 'react';
import { cn } from '../../../lib';
import { Button, type ButtonProps } from '../../actions/Button';

/**
 * Leaves a dialog without its action (Cancel, Not now), in `DialogFooter` and `AlertDialogFooter`.
 * In a row of buttons it is an ordinary secondary button; in the stacked footer below `sm`, where
 * every button is as wide as the panel, it has no outline, so only the action looks like one. The
 * only button of a footer keeps the outline at every width.
 */
export const DialogDismiss = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'variant'>>(
  function DialogDismiss({ className, ...props }, ref) {
    return (
      <Button
        ref={ref}
        variant="secondary"
        className={cn(
          // Without an outline its own height reads as space: pulled towards the panel's edge.
          'max-sm:not-only:-mb-2 max-sm:not-only:border-transparent max-sm:not-only:bg-transparent max-sm:not-only:shadow-none max-sm:not-only:hover:border-transparent max-sm:not-only:hover:bg-surface-hover max-sm:not-only:active:shadow-none',
          className,
        )}
        {...props}
      />
    );
  },
);
