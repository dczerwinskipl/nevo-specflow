import { forwardRef, type HTMLAttributes } from 'react';
import { cn } from '../../../lib';

/**
 * The state tones of a distribution, from the Visual conventions: done is success, active is
 * info (blue), `info-subtle` the lighter blue of something started that is not running now,
 * `neutral` the lighter neutral of something that can start, `track` the empty track of what
 * waits, `muted` what was dropped (ended without completing), `danger` what failed.
 */
export type ProgressDistributionTone =
  'success' | 'info' | 'info-subtle' | 'neutral' | 'track' | 'muted' | 'danger';

export interface ProgressDistributionPart {
  readonly tone: ProgressDistributionTone;
  readonly count: number;
}

const toneClasses: Record<ProgressDistributionTone, string> = {
  success: 'bg-status-success',
  info: 'bg-status-info',
  'info-subtle': 'bg-status-info/35',
  neutral: 'bg-content-muted',
  track: 'bg-progress-track',
  muted: 'bg-content-muted/45',
  danger: 'bg-status-danger',
};

/**
 * The compact bar supports a row's name: the parts that are not progress (can start, dropped)
 * recede, and stay distinct from each other and from the empty track.
 */
const compactToneClasses: Partial<Record<ProgressDistributionTone, string>> = {
  neutral: 'bg-content-muted/65',
  muted: 'bg-content-muted/35',
};

/** Above this many items a segment would be a hairline: one continuous stacked bar instead. */
export const progressDistributionMaxSegments = 24;

export type ProgressDistributionProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  'aria-label' | 'children' | 'role'
> & {
  /** The parts in reading order (done first); each item is one segment. */
  readonly parts: readonly ProgressDistributionPart[];
  /** The accessible summary of every part ("1 of 11 tasks done, 1 in progress, …"). */
  readonly 'aria-label': string;
  readonly size?: 'default' | 'compact';
};

/**
 * How a set of items stands, one segment per item coloured by its state, in the style of the
 * segmented position track (`Progress` position mode): a distribution, so the parts read as
 * progress when the caller orders them done first. Up to {@link progressDistributionMaxSegments}
 * items it is discrete; above, one continuous bar of the same colours in proportion. It spans its
 * container. One image named by `aria-label`; the parts are not read one by one.
 */
export const ProgressDistribution = forwardRef<HTMLDivElement, ProgressDistributionProps>(
  function ProgressDistribution({ parts, size = 'default', className, ...props }, ref) {
    const visible = parts.filter((part) => Number.isSafeInteger(part.count) && part.count > 0);
    const total = visible.reduce((sum, part) => sum + part.count, 0);
    if (total === 0) {
      return null;
    }

    const discrete = total <= progressDistributionMaxSegments;
    const tone = (part: ProgressDistributionTone) =>
      (size === 'compact' ? compactToneClasses[part] : undefined) ?? toneClasses[part];

    return (
      <div
        ref={ref}
        role="img"
        data-progress-representation={discrete ? 'distribution' : 'distribution-stacked'}
        className={cn(
          'flex w-full overflow-hidden rounded-full',
          size === 'compact' ? 'h-progress-track-compact' : 'h-progress-track',
          discrete && 'gap-0.5',
          className,
        )}
        {...props}
      >
        {discrete
          ? visible.flatMap((part, partIndex) =>
              Array.from({ length: part.count }, (_, index) => (
                <div
                  key={`${partIndex}-${index}`}
                  aria-hidden="true"
                  data-progress-segment={part.tone}
                  className={cn('h-full min-w-1 flex-1 rounded-[2px]', tone(part.tone))}
                />
              )),
            )
          : visible.map((part, partIndex) => (
              <div
                key={partIndex}
                aria-hidden="true"
                data-progress-part={part.tone}
                className={cn('h-full', tone(part.tone))}
                style={{ width: `${(part.count / total) * 100}%` }}
              />
            ))}
      </div>
    );
  },
);
