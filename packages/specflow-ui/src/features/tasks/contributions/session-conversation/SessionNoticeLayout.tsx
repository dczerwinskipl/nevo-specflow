import type { ReactNode } from 'react';
import { Collapsible, cn, useWorkspaceCapabilities } from '@nevo/ui';

/**
 * The one shape of a workflow notice above the agent Session's Composer: an optional quiet lead
 * line (what already happened), a title, quiet lines under it, the actions beside them (under them
 * where it is narrow), an optional alert (a command that failed) and optional details behind a
 * disclosure. Every line starts at the same inset as the Composer's text.
 */
export function SessionNoticeLayout({
  label,
  lead,
  afterLead,
  title,
  meta = [],
  actions,
  actionsBeside = false,
  alert,
  details,
}: {
  /** The region's accessible name (the step it is about). */
  readonly label: string;
  /** A quiet line above the title: what already happened, before what comes next. */
  readonly lead?: ReactNode;
  /** A quiet line right under the lead (an attempt's commit); absent: nothing is rendered. */
  readonly afterLead?: ReactNode;
  /** Absent for a notice of quiet lines only. */
  readonly title?: ReactNode;
  readonly meta?: readonly ReactNode[];
  readonly actions?: ReactNode;
  /**
   * A notice of short lines and its actions: where the workspace does not split (a phone whatever
   * its width, or a desktop workspace under 840 px, as with the navigation open) the actions always
   * go under the lines, in one row at equal widths; where the workspace splits, the
   * notice's own width decides: where the lines have room (a desktop, also beside an open preview)
   * the actions sit beside them at their own width at the end edge, in a narrow column (a Session
   * beside a wide Secondary) under them, so the lines keep the whole width. The title keeps to two lines at most (a long configured name
   * is cut there; the full one is where the notice leads).
   */
  readonly actionsBeside?: boolean;
  readonly alert?: ReactNode;
  readonly details?: { readonly trigger: string; readonly content: ReactNode };
}) {
  // A wide phone's notice can be as wide as a Session's beside an open preview on a desktop: the
  // layout, not the width, tells a phone apart. Until the shell has measured, `supportsSplit` is a
  // guess: the notice keeps beside, so a desktop never flashes its actions under the lines.
  const { supportsSplit, measured } = useWorkspaceCapabilities();
  const layout = !actionsBeside ? 'wrap' : supportsSplit || !measured ? 'beside' : 'under';

  return (
    <section
      aria-label={label}
      className={cn('grid gap-2 px-4 py-3', actionsBeside && '@container')}
    >
      <div
        className={cn(
          'flex justify-between gap-x-4 gap-y-2',
          // 24rem: the actions beside three lines that still read whole at their usual length (a
          // Session beside an open preview).
          {
            wrap: 'flex-wrap items-center',
            beside: 'flex-col @sm:flex-row @sm:items-center',
            under: 'flex-col',
          }[layout],
        )}
      >
        <div className={cn('grid min-w-0 flex-1 gap-0.5', !actionsBeside && 'basis-56')}>
          {lead ? (
            <p
              className={cn(
                'text-body-sm text-content-secondary',
                // Beside the actions the lead bounds its own parts (a step and its result).
                actionsBeside ? 'min-w-0' : 'flex items-center gap-1.5',
              )}
            >
              {lead}
            </p>
          ) : null}
          {afterLead ? <p className="text-body-sm text-content-muted">{afterLead}</p> : null}
          {title ? (
            <p
              className={cn(
                'text-label-md text-content-primary',
                actionsBeside && 'line-clamp-2 [overflow-wrap:anywhere]',
              )}
            >
              {title}
            </p>
          ) : null}
          {meta.map((line, index) => (
            <p
              key={index}
              className={cn(
                'text-body-sm text-content-secondary',
                // A role's configured name may be long too.
                actionsBeside && 'line-clamp-2 [overflow-wrap:anywhere]',
              )}
            >
              {line}
            </p>
          ))}
        </div>
        {actions ? (
          <div
            className={cn(
              'gap-2',
              // Under the lines, the buttons share one row at equal widths, and stack (each at the
              // full width) only when their labels do not fit side by side.
              {
                wrap: 'flex flex-wrap items-center',
                beside:
                  'flex flex-wrap @sm:shrink-0 @sm:flex-nowrap @sm:items-center [&>*]:min-w-fit [&>*]:flex-1 [&>*]:basis-0 @sm:[&>*]:flex-none @sm:[&>*]:basis-auto',
                under: 'flex flex-wrap [&>*]:min-w-fit [&>*]:flex-1 [&>*]:basis-0',
              }[layout],
            )}
          >
            {actions}
          </div>
        ) : null}
      </div>
      {alert}
      {details ? (
        <Collapsible density="inline" className="text-body-sm text-content-secondary">
          <Collapsible.Trigger>{details.trigger}</Collapsible.Trigger>
          <Collapsible.Content>
            {/* Capped where the screen is short (a phone with its keyboard open, landscape): the
                details scroll inside, so the notice never pushes the Composer off the screen. What
                stays outside them (the floating controls, the rest of the notice, the Composer) is
                about 22rem where the actions wrap under the lines, 18.5rem where they sit beside;
                measured at 375×420 and 812×375. */}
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
      ) : null}
    </section>
  );
}
