import * as AlertDialogPrimitive from '@radix-ui/react-alert-dialog';
import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ComponentRef,
  type HTMLAttributes,
} from 'react';
import { cn } from '../../../lib';
import { useKeyboardAvoidance } from '../../behaviors/useVisualViewportInset';
import { designSlot, useDesignMetadata } from '@nevo/figma-capture/metadata';
import { usePortalScope } from '../../foundations/Environment/usePortalScope';
import { withPortalOpenState } from '../../foundations/Environment/portalOpenState';

export const AlertDialog = withPortalOpenState(AlertDialogPrimitive.Root);
export const AlertDialogTrigger = AlertDialogPrimitive.Trigger;
export const AlertDialogCancel = AlertDialogPrimitive.Cancel;
export const AlertDialogAction = AlertDialogPrimitive.Action;

export const AlertDialogContent = forwardRef<
  ComponentRef<typeof AlertDialogPrimitive.Content>,
  ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Content> & { container?: HTMLElement | null }
>(function AlertDialogContent({ className, container, style, ...props }, ref) {
  const capture = useDesignMetadata('AlertDialog');
  // Re-centres within the visible area while the on-screen keyboard is open (no-op otherwise).
  const keyboard = useKeyboardAvoidance(ref, { mode: 'center' });
  const scope = usePortalScope(keyboard.ref, { forceMount: props.forceMount });

  return (
    <>
      {scope.source}
      {scope.ready && (
        <AlertDialogPrimitive.Portal container={container}>
          <AlertDialogPrimitive.Overlay
            {...scope.attributes}
            style={scope.style}
            className="material-scrim fixed inset-0 z-40 bg-overlay"
          />
          <AlertDialogPrimitive.Content
            {...scope.attributes}
            ref={scope.ref}
            className={cn(
              'material-dense fixed left-1/2 top-1/2 z-50 grid w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-surface border border-border-default p-5 text-content-primary outline-none',
              className,
            )}
            style={{ ...scope.style, ...style, ...keyboard.style }}
            {...props}
            {...capture}
          />
        </AlertDialogPrimitive.Portal>
      )}
    </>
  );
});

export const AlertDialogHeader = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function AlertDialogHeader({ className, ...props }, ref) {
    return <div ref={ref} className={cn('grid gap-1', className)} {...props} />;
  },
);

export const AlertDialogTitle = forwardRef<
  ComponentRef<typeof AlertDialogPrimitive.Title>,
  ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Title>
>(function AlertDialogTitle({ className, ...props }, ref) {
  return (
    <AlertDialogPrimitive.Title
      ref={ref}
      className={cn('m-0 text-title-sm text-content-primary', className)}
      {...designSlot('AlertDialog', 'title')}
      {...props}
    />
  );
});

export const AlertDialogDescription = forwardRef<
  ComponentRef<typeof AlertDialogPrimitive.Description>,
  ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Description>
>(function AlertDialogDescription({ className, ...props }, ref) {
  return (
    <AlertDialogPrimitive.Description
      ref={ref}
      className={cn('m-0 text-body-sm text-content-muted', className)}
      {...designSlot('AlertDialog', 'description')}
      {...props}
    />
  );
});

export const AlertDialogFooter = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function AlertDialogFooter({ className, ...props }, ref) {
    return (
      <div
        ref={ref}
        className={cn(
          'mt-1 flex flex-col-reverse gap-2 *:min-w-0 *:w-full sm:flex-row sm:flex-wrap sm:justify-end sm:*:w-auto',
          className,
        )}
        {...designSlot('AlertDialog', 'footer')}
        {...props}
      />
    );
  },
);
