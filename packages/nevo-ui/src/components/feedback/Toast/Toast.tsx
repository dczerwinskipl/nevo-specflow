import * as ToastPrimitive from '@radix-ui/react-toast';
import { forwardRef, useState, type ComponentPropsWithoutRef, type ComponentRef } from 'react';
import { cn } from '../../../lib';
import { designSlot, useDesignMetadata } from '@nevo/figma-capture/metadata';
import type { StatusTone } from '../../../design-system/statusTone';
import { IconButton } from '../../actions/IconButton';
import { Icon, type IconGlyph } from '../../foundations/Icon';
import { usePortalScope } from '../../foundations/Environment/usePortalScope';

const defaultToastDismissLabel = 'Dismiss notification';
export const ToastProvider = ToastPrimitive.Provider;
export const ToastViewport = forwardRef<
  ComponentRef<typeof ToastPrimitive.Viewport>,
  ComponentPropsWithoutRef<typeof ToastPrimitive.Viewport>
>(function ToastViewport({ className, ...props }, ref) {
  return (
    <ToastPrimitive.Viewport
      ref={ref}
      className={cn(
        'fixed bottom-0 right-0 z-[100] flex w-full flex-col gap-2 p-4 outline-none sm:max-w-sm',
        className,
      )}
      {...props}
    />
  );
});
/** Icon, title and close button share the first row; without an icon its column takes no space. */
export const Toast = forwardRef<
  ComponentRef<typeof ToastPrimitive.Root>,
  ComponentPropsWithoutRef<typeof ToastPrimitive.Root>
>(function Toast({ className, style, ...props }, ref) {
  const capture = useDesignMetadata('Toast');
  const [uncontrolledOpen, setUncontrolledOpen] = useState(props.defaultOpen ?? true);
  const open = props.open ?? uncontrolledOpen;
  const scope = usePortalScope(ref, { open, forceMount: props.forceMount });

  return (
    <>
      {scope.source}
      {scope.ready && (
        <ToastPrimitive.Root
          {...scope.attributes}
          ref={scope.ref}
          className={cn(
            'material-frosted relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center rounded-composite border border-border-default py-2 pr-2 pl-4 text-content-primary',
            className,
          )}
          style={{ ...scope.style, ...style }}
          {...props}
          open={open}
          onOpenChange={(next) => {
            if (props.open === undefined) {
              setUncontrolledOpen(next);
            }

            props.onOpenChange?.(next);
          }}
          {...capture}
        />
      )}
    </>
  );
});
const toastIconTones = {
  neutral: 'text-content-muted',
  info: 'text-status-info',
  success: 'text-status-success',
  attention: 'text-status-attention',
  danger: 'text-status-danger',
} as const satisfies Record<StatusTone, string>;
export interface ToastIconProps {
  name: IconGlyph;
  tone?: StatusTone;
}
/** Decorative: the title carries the message, so the icon may only repeat its outcome. */
export function ToastIcon({ name, tone = 'neutral' }: ToastIconProps) {
  return (
    <span className={cn('col-start-1 row-start-1 mr-3 flex', toastIconTones[tone])}>
      <Icon name={name} size="md" />
    </span>
  );
}

export const ToastTitle = forwardRef<
  ComponentRef<typeof ToastPrimitive.Title>,
  ComponentPropsWithoutRef<typeof ToastPrimitive.Title>
>(function ToastTitle({ className, ...props }, ref) {
  return (
    <ToastPrimitive.Title
      ref={ref}
      className={cn(
        'col-start-2 row-start-1 m-0 min-w-0 text-label-md text-content-primary [overflow-wrap:anywhere]',
        className,
      )}
      {...designSlot('Toast', 'title')}
      {...props}
    />
  );
});
export const ToastDescription = forwardRef<
  ComponentRef<typeof ToastPrimitive.Description>,
  ComponentPropsWithoutRef<typeof ToastPrimitive.Description>
>(function ToastDescription({ className, ...props }, ref) {
  return (
    <ToastPrimitive.Description
      ref={ref}
      className={cn(
        'col-start-2 min-w-0 pb-1 text-body-sm text-content-muted [overflow-wrap:anywhere]',
        className,
      )}
      {...designSlot('Toast', 'description')}
      {...props}
    />
  );
});
export const ToastAction = forwardRef<
  ComponentRef<typeof ToastPrimitive.Action>,
  ComponentPropsWithoutRef<typeof ToastPrimitive.Action>
>(function ToastAction({ className, ...props }, ref) {
  return (
    <ToastPrimitive.Action
      ref={ref}
      className={cn('col-start-2 justify-self-start', className)}
      {...props}
    />
  );
});
export const ToastClose = forwardRef<
  ComponentRef<typeof ToastPrimitive.Close>,
  ComponentPropsWithoutRef<typeof ToastPrimitive.Close> & {
    dismissLabel?: string;
  }
>(function ToastClose({ dismissLabel, ...props }, ref) {
  return (
    <ToastPrimitive.Close ref={ref} asChild {...props}>
      <IconButton
        aria-label={dismissLabel ?? defaultToastDismissLabel}
        className="col-start-3 row-start-1 ml-3"
        icon="close"
        size="xs"
        variant="ghost"
        {...designSlot('Toast', 'close')}
      />
    </ToastPrimitive.Close>
  );
});
