import type { ReactNode } from 'react';
import {
  Dialog as AriaDialog,
  Popover as AriaPopover,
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
  const scope = usePortalScope<HTMLElement>();

  return (
    <>
      {scope.source}
      <AriaPopover
        {...scope.attributes}
        {...props}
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
