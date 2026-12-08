import type { ReactNode } from 'react';
import { Collapsible, cn } from '@nevo/ui';

/**
 * The one shape of a workflow notice above the agent Session's Composer: an optional quiet lead
 * line (what already happened), a title, quiet lines under it, the actions beside them (under them where it is narrow), an optional alert (a command that
 * failed) and optional details behind a disclosure. No icon: every line starts at the same inset as the Composer's text.
 */
export function SessionNoticeLayout({
  label,
  lead,
  kicker,
  title,
  meta = [],
  actions,
  alert,
  details,
}: {
  /** The region's accessible name (the step it is about). */
  readonly label: string;
  /** A quiet line above the title: what already happened, before what comes next. */
  readonly lead?: ReactNode;
  /** A quiet label right above the title, naming what the title is ("Next step"). */
  readonly kicker?: string;
  /** Absent for a notice of quiet lines only. */
  readonly title?: ReactNode;
  readonly meta?: readonly ReactNode[];
  readonly actions?: ReactNode;
  readonly alert?: ReactNode;
  readonly details?: { readonly trigger: string; readonly content: ReactNode };
}) {
  return (
    <section aria-label={label} className="grid gap-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-1 basis-56 gap-0.5">
          {lead ? (
            <p className="flex items-center gap-1 text-body-sm text-content-secondary">{lead}</p>
          ) : null}
          {kicker ? (
            <p className={cn('text-body-sm text-content-muted', lead && 'mt-2')}>{kicker}</p>
          ) : null}
          {title ? <p className="text-label-md text-content-primary">{title}</p> : null}
          {meta.map((line, index) => (
            <p key={index} className="text-body-sm text-content-secondary">
              {line}
            </p>
          ))}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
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
