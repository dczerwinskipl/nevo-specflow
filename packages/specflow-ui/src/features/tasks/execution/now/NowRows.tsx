import type { MouseEvent, ReactNode } from 'react';
import {
  Icon,
  Typography,
  cn,
  hitAreaBlockClassName,
  type IconGlyph,
  type StatusTone,
} from '@nevo/ui';

/**
 * The one row grammar of NOW (both screens, every subject): a group label with its count, then rows
 * of the same shape: a state mark, the subject (a Task on the Specification, the step on the Task),
 * one facts line ("step · state · time"), the executor line of an agent's attempt, an optional
 * detail sentence, and the row's commands beside it (under it on a narrow container).
 */

export const nowToneText: Record<StatusTone, string> = {
  neutral: 'text-content-secondary',
  info: 'text-status-info',
  success: 'text-status-success',
  attention: 'text-status-attention',
  danger: 'text-content-error',
};

export interface NowMark {
  readonly icon: IconGlyph;
  readonly className: string;
}

/** A spinning in-progress mark in the info tone, static under reduced motion. */
export const runningMark: NowMark = {
  icon: 'loader',
  className: cn(nowToneText.info, 'animate-spin motion-reduce:animate-none'),
};

/** A group of NOW: its label and count on one line (with the group's own link), then its rows. */
export function NowGroup({
  group,
  label,
  count,
  trailing,
  footer,
  children,
}: {
  readonly group: string;
  readonly label: string;
  readonly count?: number;
  /** The group's own link on its label line ("All ready tasks ›"). */
  readonly trailing?: ReactNode;
  /** Under the rows ("Show N more"). */
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section
      role="group"
      className="grid min-w-0 gap-0.5"
      aria-label={label}
      data-now-group={group}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <Typography as="h3" variant="label-sm" className="text-content-secondary">
          {label}
        </Typography>
        {count !== undefined && count > 1 ? (
          <Typography as="span" variant="body-sm" className="text-content-muted">
            {count}
          </Typography>
        ) : null}
        {trailing ? <span className="ml-auto text-body-sm">{trailing}</span> : null}
      </div>
      <ul className="grid min-w-0">{children}</ul>
      {footer}
    </section>
  );
}

/** One facts line: its parts joined by " · ", a part with a tone in that status tone. */
export function NowFacts({
  parts,
}: {
  readonly parts: readonly (
    string | undefined | false | { readonly text: string; readonly tone: StatusTone }
  )[];
}) {
  const shown = parts.filter(
    (part): part is string | { readonly text: string; readonly tone: StatusTone } =>
      part !== undefined && part !== false && part !== '',
  );

  return (
    <>
      {shown.map((part, index) => (
        <span key={index}>
          {index > 0 ? <span className="text-content-muted"> · </span> : null}
          {typeof part === 'string' ? (
            <span className="text-content-secondary">{part}</span>
          ) : (
            <span className={nowToneText[part.tone]} data-now-row-state={part.tone}>
              {part.text}
            </span>
          )}
        </span>
      ))}
    </>
  );
}

/**
 * One NOW row. With `open` the subject block is one link (to the Task); its commands are separate
 * targets beside it, never nested in it.
 */
export function NowRow({
  mark,
  title,
  facts,
  executor,
  detail,
  commands,
  notice,
  open,
  data,
}: {
  readonly mark: NowMark;
  readonly title: ReactNode;
  readonly facts?: ReactNode;
  /** Who works on it (an agent's attempt): the provider mark and the agent's name. */
  readonly executor?: ReactNode;
  readonly detail?: ReactNode;
  readonly commands?: ReactNode;
  /** Under the row, full width: what happened to a command just used (a refusal, a moved-on state). */
  readonly notice?: ReactNode;
  readonly open?: { readonly href: string; readonly onOpen: () => void };
  /** `data-now-row` value (the row's state or kind, for tests and stories). */
  readonly data?: string;
}) {
  const body = (
    <>
      <span className="flex h-6 shrink-0 items-center">
        <Icon name={mark.icon} size="sm" aria-hidden="true" className={mark.className} />
      </span>
      <span className="grid min-w-0 gap-0.5">
        <span
          className={cn(
            'line-clamp-2 text-body-md font-medium text-content-primary [overflow-wrap:anywhere]',
            open && 'group-hover/row:underline',
          )}
        >
          {title}
        </span>
        {facts ? <span className="text-body-sm [overflow-wrap:anywhere]">{facts}</span> : null}
        {executor}
        {detail ? (
          <span className="text-body-sm text-content-secondary [overflow-wrap:anywhere]">
            {detail}
          </span>
        ) : null}
      </span>
    </>
  );

  return (
    <li className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1" data-now-row={data ?? ''}>
      {open ? (
        <a
          href={open.href}
          onClick={(event: MouseEvent) => {
            event.preventDefault();
            open.onOpen();
          }}
          className={cn(
            'group/row -mx-1 flex min-w-0 flex-1 basis-56 items-start gap-3 rounded-control px-1 py-1 underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-ring',
            hitAreaBlockClassName,
          )}
          data-now-row-target=""
        >
          {body}
        </a>
      ) : (
        <div className="flex min-w-0 flex-1 basis-56 items-start gap-3 py-1">{body}</div>
      )}
      {commands ? (
        <span
          className="ml-8 flex min-w-0 flex-wrap items-center gap-2 py-1 @min-[40rem]/app-content:ml-0"
          data-now-row-commands=""
        >
          {commands}
        </span>
      ) : null}
      {notice ? (
        <div className="ml-8 min-w-0 basis-full" data-now-row-notice="">
          {notice}
        </div>
      ) : null}
    </li>
  );
}
