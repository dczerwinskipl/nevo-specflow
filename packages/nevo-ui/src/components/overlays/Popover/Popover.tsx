import * as PopoverPrimitive from '@radix-ui/react-popover';
import { forwardRef, type ComponentPropsWithoutRef, type ComponentRef } from 'react';
import { designSlot, useDesignMetadata } from '@nevo/figma-capture/metadata';
import { floatingSurfaceClassName } from '../../../design-system/floatingRecipes';
import { cn } from '../../../lib';
import { usePortalScope } from '../../foundations/Environment/usePortalScope';
import { withPortalOpenState } from '../../foundations/Environment/portalOpenState';

export const Popover = withPortalOpenState(PopoverPrimitive.Root);
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;
export const PopoverClose = PopoverPrimitive.Close;

export type PopoverContentProps = ComponentPropsWithoutRef<typeof PopoverPrimitive.Content> & {
  container?: HTMLElement | null;
  motion?: 'default' | 'navigation';
};

export const PopoverContent = forwardRef<
  ComponentRef<typeof PopoverPrimitive.Content>,
  PopoverContentProps
>(function PopoverContent(
  {
    align = 'start',
    children,
    className,
    collisionPadding = 8,
    container,
    motion = 'default',
    sideOffset = 8,
    style,
    ...props
  },
  ref,
) {
  const capture = useDesignMetadata('Popover');
  const scope = usePortalScope(ref, { forceMount: props.forceMount });

  return (
    <>
      {scope.source}
      {scope.ready && (
        <PopoverPrimitive.Portal container={container}>
          <PopoverPrimitive.Content
            {...scope.attributes}
            ref={scope.ref}
            align={align}
            className={cn(
              'popover-content',
              floatingSurfaceClassName,
              // Clamp to the collision-aware available size so the surface never outgrows the visible
              // viewport (a software keyboard shrinks it); consumers still own width and padding.
              'flex min-w-0 max-w-(--radix-popover-content-available-width) max-h-(--radix-popover-content-available-height) flex-col',
              className,
            )}
            collisionPadding={collisionPadding}
            sideOffset={sideOffset}
            data-motion={motion}
            style={{ ...scope.style, ...style }}
            {...props}
            {...capture}
          >
            <div
              className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
              {...designSlot('Popover', 'content')}
            >
              {children}
            </div>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      )}
    </>
  );
});
