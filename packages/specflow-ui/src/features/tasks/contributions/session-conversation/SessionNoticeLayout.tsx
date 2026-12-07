import type { ReactNode } from 'react';
import { Collapsible } from '@nevo/ui';

/**
 * The one shape of a workflow notice above the agent Session's Composer: a title, quiet lines under
 * it, the actions beside them (under them where it is narrow), an optional alert (a command that
 * failed) and optional details behind a disclosure. No icon: every line starts at the same inset as the Composer's text.
 */
export function SessionNoticeLayout({
  label,
  title,
  meta = [],
  actions,
  alert,
  details,
}: {
  /** The region's accessible name (the step it is about). */
  readonly label: string;
  readonly title: ReactNode;
  readonly meta?: readonly ReactNode[];
  readonly actions?: ReactNode;
  readonly alert?: ReactNode;
  readonly details?: { readonly trigger: string; readonly content: ReactNode };
}) {
  return (
    <section aria-label={label} className="grid gap-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-1 basis-56 gap-0.5">
          <p className="text-label-md text-content-primary">{title}</p>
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
            <div className="pt-2">{details.content}</div>
          </Collapsible.Content>
        </Collapsible>
      ) : null}
    </section>
  );
}
