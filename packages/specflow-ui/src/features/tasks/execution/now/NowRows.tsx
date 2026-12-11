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
 * The one row grammar of NOW (both screens, every subject; owner, 2026-12-11): a group label with
 * its count, then rows of the same shape: a state mark, the title (a Task on the Specification; on
 * the Task's own NOW its state), ONE facts line (`step · state · provider · age`, no attempt numbers,
 * effort or ids by default), an optional detail sentence for a state that must be explained, and
 * the row's commands at its right, wrapping under it only when the row has no room left.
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
  lead,
  footer,
  children,
}: {
  readonly group: string;
  readonly label: string;
  readonly count?: number;
  /** The group's own link on its label line ("View all ›"). */
  readonly trailing?: ReactNode;
  /** One line above the rows that holds for all of them (why their starts wait). */
  readonly lead?: ReactNode;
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
      {lead}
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
  titleTone,
  facts,
  detail,
  commands,
  notice,
  open,
  data,
}: {
  readonly mark: NowMark;
  /** The subject (a Task), or on a Task's own NOW the state, which then leads in its tone. */
  readonly title: ReactNode;
  readonly titleTone?: StatusTone;
  /** The one facts line: `step · state · provider · age`. */
  readonly facts?: ReactNode;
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
            'line-clamp-2 text-body-md font-medium [overflow-wrap:anywhere]',
            titleTone ? nowToneText[titleTone] : 'text-content-primary',
            open && 'group-hover/row:underline',
          )}
          {...(titleTone ? { 'data-now-row-state': titleTone } : {})}
        >
          {title}
        </span>
        {facts ? <span className="text-body-sm [overflow-wrap:anywhere]">{facts}</span> : null}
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
            'group/row -mx-1 flex min-w-0 flex-1 basis-40 items-start gap-3 rounded-control px-1 py-1 underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-ring',
            hitAreaBlockClassName,
          )}
          data-now-row-target=""
        >
          {body}
        </a>
      ) : (
        <div className="flex min-w-0 flex-1 basis-40 items-start gap-3 py-1">{body}</div>
      )}
      {/* Content left, the commands right; they wrap under it only when the row has no room. */}
      {commands ? (
        <span
          className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 py-1"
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
