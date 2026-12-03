import { useContext, useState, type ReactNode } from 'react';
import {
  Dialog as AriaDialog,
  Popover as AriaPopover,
  OverlayTriggerStateContext,
  type PopoverProps,
} from 'react-aria-components';
import { floatingSurfaceClassName } from '../../../../design-system/floatingRecipes';
import { cn } from '../../../../lib';
import { usePortalScope } from '../../../foundations/Environment/usePortalScope';

export interface PickerPopoverProps extends Omit<PopoverProps, 'children' | 'className'> {
  children: ReactNode;
  className?: string;
}

/**
 * Legacy date/time family popover.
 * Keep only while a repo-wide search still finds a consumer.
 * New adaptive pickers use AdaptivePickerSurface.
 */
export function PickerPopover({ children, className, style, ...props }: PickerPopoverProps) {
  const state = useContext(OverlayTriggerStateContext);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(props.defaultOpen ?? false);
  const open =
    props.isOpen ??
    (props.defaultOpen === undefined ? state?.isOpen : undefined) ??
    uncontrolledOpen;
  const scope = usePortalScope<HTMLElement>(undefined, {
    open: props.isEntering ? true : props.isExiting ? true : open,
  });

  return (
    <>
      {scope.source}
      <AriaPopover
        {...scope.attributes}
        {...props}
        isOpen={open && scope.ready}
        isEntering={props.isEntering && scope.ready}
        isExiting={props.isExiting && scope.ready}
        onOpenChange={(next) => {
          if (props.isOpen === undefined) {
            if (state && props.defaultOpen === undefined) {
              state.setOpen(next);
            } else {
              setUncontrolledOpen(next);
            }
          }

          props.onOpenChange?.(next);
        }}
        ref={scope.ref}
        style={
          typeof style === 'function'
            ? (state) => ({ ...scope.style, ...style(state) })
            : { ...scope.style, ...style }
        }
        className={cn(floatingSurfaceClassName, className)}
      >
        <AriaDialog className="outline-none">{children}</AriaDialog>
      </AriaPopover>
    </>
  );
}
