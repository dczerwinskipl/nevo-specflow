import type { ReactNode } from 'react';
import { Icon, cn, useWorkspaceCapabilities } from '@nevo/ui';
import { Link, type LinkProps } from '@tanstack/react-router';
import { ExternalLink } from 'lucide-react';
import { useCoarsePointer } from '../../../../shared/pointer/useCoarsePointer';

const MOUSE_ROW = 28;
const TOUCH_ROW = 44;
const TWO_LINES = 48;

/** One line where there is room for its columns, else the name with the rest under it. */
export function useRowShape(): { readonly height: number; readonly hasTwoLines: boolean } {
  const { supportsSplit } = useWorkspaceCapabilities();
  const isTouch = useCoarsePointer();

  return {
    hasTwoLines: !supportsSplit,
    height: !supportsSplit ? TWO_LINES : isTouch ? TOUCH_ROW : MOUSE_ROW,
  };
}

/** The same of every list on the page, so that states and days stand under each other. */
const COLUMNS = 'grid-cols-[minmax(0,1fr)_18rem_4.5rem]';

const ROW =
  '-mx-2 flex w-[calc(100%+1rem)] min-w-0 items-center rounded-control-inline px-2 text-left text-body-sm text-content-primary pointer-coarse:text-body-md';
const LINKED =
  'cursor-pointer hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring';

export interface ListRowProps {
  readonly name: ReactNode;
  /** All of what the row may cut. */
  readonly title: string;
  readonly state?: ReactNode;
  /** The same on one line of text, muted. */
  readonly date: string;
  /** The page of this product that it opens; without one, and without `href`, it is a plain line. */
  readonly to?: Pick<LinkProps, 'to' | 'params' | 'search'> | undefined;
  /** Its page at the host, in a new tab. */
  readonly href?: string | undefined;
}

/** One branch or pull request of the project: its name, how it stands, and a day. */
export function ListRow({ name, title, state, date, to, href }: ListRowProps) {
  const { height, hasTwoLines } = useRowShape();
  const isLink = to !== undefined || href !== undefined;
  // Under a finger what opens a screen of its own says so; what leaves the product always does.
  const mark = href ? (
    <Icon name={ExternalLink} size="sm" className="shrink-0 text-content-muted" />
  ) : to ? (
    <Icon
      name="chevron-right"
      size="sm"
      className="hidden shrink-0 text-content-muted pointer-coarse:block"
    />
  ) : null;
  const parts = hasTwoLines ? (
    <>
      <span className="grid min-w-0 flex-1">
        <span className="truncate">{name}</span>
        <span className="flex min-w-0 items-center text-body-sm text-content-muted">
          {state ? (
            <>
              <span className="min-w-0 truncate">{state}</span>
              <span aria-hidden="true" className="shrink-0 px-1">
                ·
              </span>
            </>
          ) : null}
          <span className="shrink-0">{date}</span>
        </span>
      </span>
      {mark}
    </>
  ) : (
    <span className={cn('grid min-w-0 flex-1 items-center gap-x-3', COLUMNS)}>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate">{name}</span>
        {mark}
      </span>
      <span className="truncate text-content-muted">{state}</span>
      <span className="text-right whitespace-nowrap text-content-muted">{date}</span>
    </span>
  );
  const row = {
    className: cn(ROW, hasTwoLines && 'gap-2', isLink && LINKED),
    style: { height },
    title,
  };

  return to ? (
    <Link {...to} {...row}>
      {parts}
    </Link>
  ) : href ? (
    <a {...row} href={href} target="_blank" rel="noreferrer noopener">
      {parts}
    </a>
  ) : (
    <div {...row}>{parts}</div>
  );
}
