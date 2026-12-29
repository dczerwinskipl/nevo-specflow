import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  forwardRef,
  useCallback,
  useEffect,
  useState,
  type ComponentPropsWithoutRef,
  type ComponentRef,
  type HTMLAttributes,
} from 'react';
import { cn } from '../../../lib';
import { designSlot, useDesignMetadata } from '@nevo/figma-capture/metadata';
import { IconButton } from '../../actions/IconButton';
import { useKeyboardAvoidance } from '../../behaviors/useVisualViewportInset';
import { usePortalScope } from '../../foundations/Environment/usePortalScope';
import { withPortalOpenState } from '../../foundations/Environment/portalOpenState';
import { useStableDialogSize } from './useStableDialogSize';

export const Dialog = withPortalOpenState(DialogPrimitive.Root);
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export interface DialogLabels {
  close: string;
}

const defaultDialogLabels: DialogLabels = { close: 'Close dialog' };

export const DialogContent = forwardRef<
  ComponentRef<typeof DialogPrimitive.Content>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    container?: HTMLElement | null;
    labels?: Partial<DialogLabels>;
    closeLabel?: string;
    showClose?: boolean;
    /** Keep the measured interactive frame while independent content arrives. */
    stabilizeSize?: boolean;
    /** An explicit new interaction context may establish a new natural frame. */
    sizeRevision?: unknown;
  }
>(function DialogContent(
  {
    children,
    className,
    container,
    closeLabel,
    labels: labelsProp,
    showClose = true,
    stabilizeSize = false,
    sizeRevision,
    style,
    ...props
  },
  ref,
) {
  // Re-centres within the visible area while the on-screen keyboard is open (no-op otherwise).
  const stable = useStableDialogSize(ref, stabilizeSize, sizeRevision);
  const keyboard = useKeyboardAvoidance(stable.ref, { mode: 'center' });
  const scope = usePortalScope(keyboard.ref, { forceMount: props.forceMount });
  const capture = useDesignMetadata('Dialog');
  const labels = { ...defaultDialogLabels, ...labelsProp };

  return (
    <>
      {scope.source}
      {scope.ready && (
        <DialogPrimitive.Portal container={container}>
          <DialogPrimitive.Overlay
            {...scope.attributes}
            style={scope.style}
            className="material-scrim fixed inset-0 z-40 bg-overlay"
          />
          <DialogPrimitive.Content
            {...scope.attributes}
            ref={scope.ref}
            className={cn(
              'material-dense fixed left-1/2 top-1/2 z-50 flex flex-col max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-hidden rounded-surface border border-border-default p-5 text-content-primary outline-none',
              className,
            )}
            style={{ ...scope.style, ...stable.style, ...style, ...keyboard.style }}
            {...props}
            {...capture}
          >
            {children}
            {showClose ? (
              <DialogPrimitive.Close asChild>
                <IconButton
                  aria-label={closeLabel ?? labels.close}
                  className="absolute right-3 top-3"
                  icon="close"
                  size="sm"
                  variant="ghost"
                  {...designSlot('Dialog', 'close')}
                />
              </DialogPrimitive.Close>
            ) : null}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      )}
    </>
  );
});

export const DialogHeader = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function DialogHeader({ className, ...props }, ref) {
    return <div ref={ref} className={cn('grid gap-1 pr-8', className)} {...props} />;
  },
);

export const DialogTitle = forwardRef<
  ComponentRef<typeof DialogPrimitive.Title>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(function DialogTitle({ className, ...props }, ref) {
  return (
    <DialogPrimitive.Title
      ref={ref}
      className={cn('m-0 text-title-sm text-content-primary', className)}
      {...designSlot('Dialog', 'title')}
      {...props}
    />
  );
});

export const DialogDescription = forwardRef<
  ComponentRef<typeof DialogPrimitive.Description>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(function DialogDescription({ className, ...props }, ref) {
  return (
    <DialogPrimitive.Description
      ref={ref}
      className={cn('m-0 text-body-sm text-content-muted', className)}
      {...designSlot('Dialog', 'description')}
      {...props}
    />
  );
});

/**
 * Where the content of a body ends on the screen: its children's boxes, not `scrollHeight`. The
 * touch area of a last text action reaches below its line and is not content that is cut off.
 */
function contentEnd(body: HTMLElement): number {
  if (body.childElementCount === 0) {
    // Text alone has no box to measure and no touch area either.
    return body.getBoundingClientRect().top - body.scrollTop + body.scrollHeight;
  }

  return Math.max(...Array.from(body.children, (child) => child.getBoundingClientRect().bottom));
}

/**
 * The scrolling body between the fixed header and footer. While more content is below the visible
 * part, its bottom edge shows a quiet separator (`data-more`), so a cut-off list reads as
 * scrollable; the edge is always laid out, so the cue never moves the footer.
 *
 * It reaches the side edges of the panel and keeps the panel's padding inside (the negative margin
 * matches `p-5` of `DialogContent`), so the scrollbar runs along the edge and not beside the content.
 *
 * A body that fits (`data-fits`) reaches 12 px (14 px on touch) into the space above the footer,
 * without moving anything: the touch area of a last text action ends there instead of making the
 * dialog scroll by a few pixels. The body stays the scroll container either way (consumers look for
 * it).
 */
export const DialogBody = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function DialogBody({ className, ...props }, ref) {
    const [node, setNode] = useState<HTMLDivElement | null>(null);
    const [more, setMore] = useState(false);
    const [fits, setFits] = useState(false);
    const setRefs = useCallback(
      (element: HTMLDivElement | null) => {
        setNode(element);
        if (typeof ref === 'function') {
          ref(element);
        } else if (ref) {
          ref.current = element;
        }
      },
      [ref],
    );
    useEffect(() => {
      if (!node) {
        return;
      }

      const measure = () => {
        // The margin takes back what a fitting body reaches into the footer's space.
        const reach = Number.parseFloat(getComputedStyle(node).marginBottom) || 0;
        const cut = contentEnd(node) > node.getBoundingClientRect().bottom + reach + 1;
        setMore(cut);
        setFits(!cut && node.scrollTop === 0);
      };

      measure();
      node.addEventListener('scroll', measure, { passive: true });
      // Size changes of the body and of its children (re-observed when the content is replaced);
      // without ResizeObserver the scroll position and content changes still update the edge.
      const sizes = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
      const observeAll = () => {
        if (!sizes) {
          return;
        }

        sizes.disconnect();
        sizes.observe(node);
        for (const child of Array.from(node.children)) {
          sizes.observe(child);
        }
      };

      observeAll();
      const content =
        typeof MutationObserver === 'undefined'
          ? undefined
          : new MutationObserver(() => {
              observeAll();
              measure();
            });
      content?.observe(node, { childList: true, subtree: true });

      return () => {
        node.removeEventListener('scroll', measure);
        sizes?.disconnect();
        content?.disconnect();
      };
    }, [node]);

    return (
      <div
        ref={setRefs}
        data-more={more || undefined}
        data-fits={fits || undefined}
        className={cn(
          'scrollbar-subtle -mx-5 min-h-0 overflow-y-auto px-5 border-b border-b-transparent data-[more=true]:border-b-border-subtle data-[fits=true]:-mb-3 data-[fits=true]:pb-3 pointer-coarse:data-[fits=true]:-mb-3.5 pointer-coarse:data-[fits=true]:pb-3.5',
          className,
        )}
        {...designSlot('Dialog', 'body')}
        {...props}
      />
    );
  },
);

export const DialogFooter = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function DialogFooter({ className, ...props }, ref) {
    return (
      <div
        ref={ref}
        className={cn(
          // Content to buttons: 24 px with the panel's 16 px gap, as between two groups.
          'mt-2 flex flex-col-reverse gap-2 *:min-w-0 *:w-full sm:flex-row sm:flex-wrap sm:justify-end sm:*:w-auto',
          className,
        )}
        {...designSlot('Dialog', 'footer')}
        {...props}
      />
    );
  },
);
