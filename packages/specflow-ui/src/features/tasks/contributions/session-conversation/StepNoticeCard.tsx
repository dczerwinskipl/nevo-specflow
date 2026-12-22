import type { ReactNode } from 'react';
import { Collapsible, cn, useWorkspaceCapabilities } from '@nevo/ui';
import { HandoffRows } from './handoff/HandoffRows';

/**
 * The card of every step notice above the Composer (the Continue notice and the outcome notice):
 * the hand-off record's rows, details behind a disclosure, then at most the notice's own actions
 * and a command's failure. One frame, so the notices of a Session read as one family with the
 * record in the conversation.
 */
export function StepNoticeCard({
  label,
  kind,
  rows,
  actions,
  alert,
  details,
}: {
  /** The region's accessible name (the step it is about). */
  readonly label: string;
  /** Which notice it is (`data-step-notice`). */
  readonly kind: string;
  readonly rows: ReactNode;
  /** Secondary first, primary last; at most two. */
  readonly actions?: ReactNode;
  readonly alert?: ReactNode;
  readonly details?: { readonly trigger: string; readonly content: ReactNode };
}) {
  // Where the workspace does not split (a phone whatever its width, or a desktop workspace under
  // 840 px) the actions share one row at equal widths; else they keep their own width at the end
  // edge. Until the shell has measured, they keep their own width.
  const { supportsSplit, measured } = useWorkspaceCapabilities();
  const under = measured && !supportsSplit;

  return (
    <section aria-label={label} className="grid px-4 py-1" data-step-notice={kind}>
      <HandoffRows>{rows}</HandoffRows>
      {details ? (
        // On the rows' text track, under the line whose reason it unfolds, before the actions that
        // resolve it.
        <div className="grid grid-cols-[var(--spacing-icon-md)_minmax(0,1fr)] gap-x-3 pb-1">
          <Collapsible
            density="inline"
            className="col-start-2 min-w-0 text-body-sm text-content-secondary"
          >
            <Collapsible.Trigger>{details.trigger}</Collapsible.Trigger>
            <Collapsible.Content>
              {/* Capped where the screen is short (a phone with its keyboard open, landscape): the
                  details scroll inside, so the notice never pushes the Composer off the screen. */}
              <div
                // A region that scrolls is reachable by keyboard.
                tabIndex={0}
                aria-label={details.trigger}
                role="region"
                className="mt-2 max-h-[max(3rem,min(30dvh,calc(100dvh-22rem)))] sm:max-h-[max(3rem,min(30dvh,calc(100dvh-18.5rem)))] overflow-y-auto overscroll-contain rounded-control-inline focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                {details.content}
              </div>
            </Collapsible.Content>
          </Collapsible>
        </div>
      ) : null}
      {actions ? (
        <div
          className={cn(
            'flex flex-wrap items-center justify-end gap-2 pt-1 pb-2',
            // Stacked at full width only when they do not fit side by side; keep overflow menus compact.
            under &&
              '[&>*:not([aria-haspopup="menu"])]:min-w-fit [&>*:not([aria-haspopup="menu"])]:flex-1 [&>*:not([aria-haspopup="menu"])]:basis-0',
          )}
        >
          {actions}
        </div>
      ) : null}
      {alert ? <div className="pb-3">{alert}</div> : null}
    </section>
  );
}
