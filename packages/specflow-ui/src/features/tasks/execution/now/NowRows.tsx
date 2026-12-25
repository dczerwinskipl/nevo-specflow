import type { MouseEvent, ReactNode } from 'react';
import { Icon, Typography, cn, hitAreaBlockClassName, type StatusTone } from '@nevo/ui';

/**
 * The one row grammar of NOW (both screens, every subject; owner, 2026-12-11): a group label with
 * its count, then rows of the same shape: a state mark, the title (a Task on the Specification; on
 * the Task's own NOW its state), ONE facts line (`step · state · provider · age`, no attempt numbers,
 * effort or ids by default), an optional detail sentence for a state that must be explained, and
 * the row's commands at its right, wrapping under it only when the row has no room left (owner,
 * 2026-12-11, variant B): then they start under the facts line, at the text's left edge, while the
 * row's `⋯` (`data-now-row-menu`) stays in its top-right corner, on the title line.
 */

/** Where the text starts: past the state mark and the gap after it. */
const TEXT_INDENT = 'ml-[calc(var(--spacing-icon-sm)+0.75rem)]';
/**
 * The content's 12rem less that indent: the commands carry it, so they still fall under the content
 * exactly when it would have less than 12rem beside them.
 */
const CONTENT_BASIS = 'basis-[calc(12rem-var(--spacing-icon-sm)-0.75rem)]';

import {
  runningMark,
  taskToneText as nowToneText,
  type TaskMark as NowMark,
} from '../../read-model';

export { nowToneText, runningMark, type NowMark };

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
    | string
    | undefined
    | false
    | { readonly text: string; readonly tone: StatusTone; readonly hint?: ReactNode }
  )[];
}) {
  const shown = parts.filter(
    (part): part is Exclude<typeof part, undefined | false> =>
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
            <>
              <span className={nowToneText[part.tone]} data-now-row-state={part.tone}>
                {part.text}
              </span>
              {part.hint}
            </>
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
  titleLink = false,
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
  /**
   * The facts hold a control of their own (a state's (i)): only the title is the link then, stretched
   * over the whole block, as a control may not be nested in a link.
   */
  readonly titleLink?: boolean;
  /** `data-now-row` value (the row's state or kind, for tests and stories). */
  readonly data?: string;
}) {
  const link = open
    ? {
        href: open.href,
        onClick: (event: MouseEvent) => {
          event.preventDefault();
          open.onOpen();
        },
        'data-now-row-target': '',
      }
    : undefined;
  const body = (
    <>
      <span className="flex h-6 shrink-0 items-center">
        <Icon name={mark.icon} size="sm" aria-hidden="true" className={mark.className} />
      </span>
      <span className="grid min-w-0 gap-0.5">
        <span
          className={cn(
            'text-body-md font-medium [overflow-wrap:anywhere]',
            titleTone ? nowToneText[titleTone] : 'text-content-primary',
            open && 'group-hover/row:underline',
          )}
          {...(titleTone ? { 'data-now-row-state': titleTone } : {})}
        >
          {link && titleLink ? (
            <a
              {...link}
              className="underline-offset-2 outline-none after:absolute after:inset-0 after:rounded-control focus-visible:after:outline-2 focus-visible:after:outline-focus-ring"
            >
              {title}
            </a>
          ) : (
            title
          )}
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
    <li
      className={cn(
        'relative flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1',
        // The `⋯` belongs to the whole row: its place is kept at the right, never wrapped.
        'has-[[data-now-row-menu]]:pr-[calc(var(--spacing-control-height-compact)+0.5rem)]',
      )}
      data-now-row={data ?? ''}
    >
      {link && !titleLink ? (
        <a
          {...link}
          className={cn(
            'group/row -mx-1 flex min-w-0 flex-1 items-start gap-3 rounded-control px-1 py-1 underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-ring',
            CONTENT_BASIS,
            hitAreaBlockClassName,
          )}
        >
          {body}
        </a>
      ) : (
        <div
          className={cn(
            'flex min-w-0 flex-1 items-start gap-3 py-1',
            link && 'group/row relative -mx-1 px-1',
            // Its sentence says what to do: on a phone the commands go under it, not beside it.
            titleLink ? 'basis-64' : CONTENT_BASIS,
          )}
        >
          {body}
        </div>
      )}
      {/*
        Content left (it grows, so the commands sit at the right), the commands right; they wrap
        under the facts only when the row has no room, at the text's left edge. The `⋯` is placed
        in the row's top-right corner on both layouts.
      */}
      {commands ? (
        <span
          className={cn(
            'flex min-w-0 flex-wrap items-center gap-2 has-[>:not([data-now-row-menu])]:py-1',
            TEXT_INDENT,
            '[&>[data-now-row-menu]]:absolute [&>[data-now-row-menu]]:top-1 [&>[data-now-row-menu]]:right-0',
          )}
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
