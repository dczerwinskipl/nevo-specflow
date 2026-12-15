import { useContext, type ReactNode } from 'react';
import {
  Dialog,
  Modal,
  ModalOverlay,
  Popover,
  OverlayTriggerStateContext,
} from 'react-aria-components';
import { floatingSurfaceClassName } from '../../../../design-system/floatingRecipes';
import { cn } from '../../../../lib';
import { usePortalScope } from '../../../foundations/Environment/usePortalScope';
import type { PickerPresentation } from './usePickerPresentation';

export interface AdaptivePickerSurfaceProps {
  'aria-label': string;
  children: ReactNode;
  className?: string;
  presentation: PickerPresentation;
}

export function AdaptivePickerSurface({
  'aria-label': ariaLabel,
  children,
  className,
  presentation,
}: AdaptivePickerSurfaceProps) {
  const state = useContext(OverlayTriggerStateContext);
  const scope = usePortalScope<HTMLElement>(undefined, { open: state?.isOpen });
  const opening = {
    isOpen: state ? state.isOpen && scope.ready : undefined,
    onOpenChange: (next: boolean) => state?.setOpen(next),
  };
  if (presentation === 'mobile') {
    return (
      <>
        {scope.source}
        <ModalOverlay
          {...opening}
          {...scope.attributes}
          ref={scope.ref}
          style={scope.style}
          className="fixed inset-0 z-50 flex items-end justify-center bg-overlay px-2 pt-12 text-content-primary"
          isDismissable
        >
          <Modal className="w-full max-w-sm min-w-0 outline-none">
            <Dialog
              aria-label={ariaLabel}
              className={cn(
                'max-h-[calc(100dvh-3rem)] w-full min-w-0 overflow-y-auto rounded-t-surface border border-border-default bg-surface-raised px-4 pt-4 outline-none shadow-2xl',
                'pb-[calc(1rem+env(safe-area-inset-bottom))]',
                className,
              )}
            >
              {children}
            </Dialog>
          </Modal>
        </ModalOverlay>
      </>
    );
  }

  return (
    <>
      {scope.source}
      <Popover
        {...opening}
        {...scope.attributes}
        ref={scope.ref}
        style={scope.style}
        className={cn(floatingSurfaceClassName, className)}
      >
        <Dialog aria-label={ariaLabel} className="outline-none">
          {children}
        </Dialog>
      </Popover>
    </>
  );
}
