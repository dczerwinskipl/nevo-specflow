import type { ReactNode } from 'react';
import {
  Icon,
  StatusIndicator,
  Typography,
  cn,
  hitAreaClassName,
  useOptionalInformationListContext,
  type StatusTone,
} from '@nevo/ui';

export interface OperationalGroupHeaderProps {
  readonly label: string;
  readonly count?: number;
  readonly tone?: StatusTone;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly controlsId?: string;
  readonly ariaLabel?: string;
  readonly className?: string;
  readonly selectable?: boolean;
  readonly ariaDisabled?: boolean;
  readonly headingTag?: 'h2' | 'h3' | 'h4' | 'span';
  /** The heading's id, for a list or section labelled by it. */
  readonly headingId?: string;
  /**
   * What stands over the rows' leading marks (the checkbox of the whole group; `null` keeps the place
   * free). The chevron is then at the end of the band.
   */
  readonly leading?: ReactNode;
}

/**
 * The one group header of every grouped list (Specifications, Tasks page, the Overview's Tasks): a
 * filled band, so a header never reads as one of its rows (owner, 2026-11-27; the same header on
 * every list, owner 2026-12-11), with the disclosure chevron, the group's tone, name and count.
 */

export function OperationalGroupHeader({
  label,
  count,
  tone,
  expanded,
  onToggle,
  controlsId,
  ariaLabel,
  className,
  selectable = false,
  ariaDisabled = false,
  headingTag = 'h2',
  headingId,
  leading,
}: OperationalGroupHeaderProps) {
  const listContext = useOptionalInformationListContext();
  const effectiveSelectable = selectable || (listContext?.selectable ?? false);

  const disclosure = (
    <div className={'flex size-8 shrink-0 items-center justify-center'}>
      {/* The toggle reaches the 44 px target on coarse pointers by its hit area, not its size. */}
      <button
        type="button"
        className={cn(
          hitAreaClassName,
          'flex h-control-height-default w-full cursor-pointer items-center justify-center rounded-control outline-none hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring aria-disabled:cursor-default',
        )}
        aria-expanded={expanded}
        aria-disabled={ariaDisabled ? 'true' : undefined}
        aria-controls={controlsId}
        aria-label={ariaLabel ?? label}
        onClick={() => {
          if (!ariaDisabled) {
            onToggle();
          }
        }}
      >
        <Icon
          className={cn('text-content-muted transition-transform', expanded && 'rotate-90')}
          name="chevron-right"
          size="sm"
        />
      </button>
    </div>
  );

  return (
    <div
      className={cn(
        'flex min-h-control-height-default min-w-0 items-center',
        'gap-x-3 rounded-control bg-surface-control px-2',
        className,
      )}
      data-spec-section-header
      data-selectable={effectiveSelectable ? 'true' : undefined}
    >
      {/* Utility slot: 32px to align chevron with checkboxes when selectable */}
      {leading === undefined ? (
        disclosure
      ) : (
        <div className="flex size-8 shrink-0 items-center justify-center">{leading}</div>
      )}

      <div className="flex min-w-0 flex-1 items-center gap-2 pr-3">
        {tone ? (
          <div className="flex size-4 shrink-0 items-center justify-center">
            <StatusIndicator tone={tone} />
          </div>
        ) : null}
        <Typography
          as={headingTag}
          {...(headingId ? { id: headingId } : {})}
          variant="label-sm"
          // A group label sits under the section title: medium weight, so the title stays the one
          // semibold heading of the section (owner review 2026-12-01).
          className="font-medium text-content-primary"
        >
          {label}
        </Typography>
        {count !== undefined ? (
          <Typography variant="body-sm" className="text-content-muted">
            {count}
          </Typography>
        ) : null}
      </div>
      {leading === undefined ? null : disclosure}
    </div>
  );
}
