import type { ReactNode } from 'react';
import { Icon, cn, useWorkspaceCapabilities } from '@nevo/ui';
import { Link, type LinkProps } from '@tanstack/react-router';
import { ExternalLink } from 'lucide-react';
import { useCoarsePointer } from '../../../../shared/pointer/useCoarsePointer';
import { useReturnState } from '../visits';

const MOUSE_ROW = 28;
const TOUCH_ROW = 44;
const TWO_LINES = 48;

/** One line where there is room for its columns, else the name with the rest under it. */
export function useRowShape(): {
  /** Of a row in which nothing wraps. */
  readonly height: number;
  readonly hasTwoLines: boolean;
} {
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
  '-mx-2 flex w-[calc(100%+1rem)] min-w-0 items-center rounded-control-inline px-2 py-1.5 text-left text-body-sm text-content-primary pointer-coarse:text-body-md';
const LINKED =
  'cursor-pointer hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring';

export interface ListRowProps {
  /** Muted, before the name. */
  readonly reference?: string;
  readonly name: string;
  readonly icon?: ReactNode;
  /** How it stands; what does not fit goes on in the next line, a whole fact at a time. */
  readonly facts: readonly string[];
  readonly date: string;
  /** The page of this product that it opens; without one, and without `href`, it is a plain line. */
  readonly to?: Pick<LinkProps, 'to' | 'params' | 'search'> | undefined;
  /** Its page at the host, in a new tab. */
  readonly href?: string | undefined;
}

function Facts({ icon, facts }: { readonly icon: ReactNode; readonly facts: readonly string[] }) {
  return (
    <span className="flex min-w-0 items-start gap-1.5 text-content-muted">
      {icon ? <span className="flex h-[1lh] shrink-0 items-center">{icon}</span> : null}
      {/* A dot stands between two facts of one line: at the start of a line it is cut off. */}
      <span className="min-w-0 overflow-hidden">
        <span className="-ml-2.5 block">
          {facts.map((fact, index) => (
            <span key={fact} className="relative inline-block max-w-full pl-2.5 wrap-anywhere">
              {index > 0 ? (
                <span className="absolute left-0 w-2.5 text-center">{' · '}</span>
              ) : null}
              {fact}
            </span>
          ))}
        </span>
      </span>
    </span>
  );
}

/** One branch or pull request of the project: its name, how it stands, and a day. */
export function ListRow({ reference, name, icon, facts, date, to, href }: ListRowProps) {
  const { height, hasTwoLines } = useRowShape();
  const returnState = useReturnState();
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
  const label = (
    <>
      {reference ? <span className="text-content-muted">{reference} </span> : null}
      {name}
    </>
  );
  const parts = hasTwoLines ? (
    <>
      <span className="grid min-w-0 flex-1">
        <span className="line-clamp-2 wrap-anywhere">{label}</span>
        <span className="text-body-sm">
          <Facts icon={icon} facts={[...facts, date]} />
        </span>
      </span>
      {mark}
    </>
  ) : (
    <span className={cn('grid min-w-0 flex-1 gap-x-3', COLUMNS)}>
      <span className="flex min-w-0 items-center gap-1.5 self-start">
        <span className="truncate">{label}</span>
        {mark}
      </span>
      <Facts icon={icon} facts={facts} />
      <span className="text-right whitespace-nowrap text-content-muted">{date}</span>
    </span>
  );
  const row = {
    className: cn(ROW, hasTwoLines && 'gap-2', isLink && LINKED),
    style: { minHeight: height },
    // All of what the row may cut.
    title: [reference ? `${reference} ${name}` : name, facts.join(' · ')]
      .filter(Boolean)
      .join('\n'),
  };

  return to ? (
    <Link {...to} {...row} state={returnState}>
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
