import { forwardRef } from 'react';
import { cn } from '../../../lib';
import { Button, type ButtonProps } from '../../actions/Button';

/**
 * Leaves a dialog without its action (Cancel, Not now) and stands beside at least one other button,
 * in `DialogFooter` and `AlertDialogFooter`. In a row of buttons it is an ordinary secondary button;
 * in the stacked footer below `sm`, where every button is as wide as the panel, it has no outline,
 * so only the action looks like one. A footer with a single button uses `Button`.
 */
export const DialogDismiss = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'variant'>>(
  function DialogDismiss({ className, ...props }, ref) {
    return (
      <Button
        ref={ref}
        variant="secondary"
        className={cn(
          // Without an outline its own height reads as space: pulled towards the panel's edge.
          'max-sm:-mb-2 max-sm:border-transparent max-sm:bg-transparent max-sm:shadow-none max-sm:hover:border-transparent max-sm:hover:bg-surface-hover max-sm:active:shadow-none',
          className,
        )}
        {...props}
      />
    );
  },
);
