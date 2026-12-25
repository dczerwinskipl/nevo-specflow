import type { ReactNode } from 'react';
import { cn } from '@nevo/ui';
import { ProblemMark, type ProblemLevel } from './ProblemMark';

export interface SettingRowProps {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly help?: ReactNode;
  /** Where the value comes from, in one column at the right edge. */
  readonly origin?: ReactNode;
  /** The value needs a look (a gap, an open door), or something does not work because of it. */
  readonly problem?: ProblemLevel;
  /** Nothing is set. */
  readonly muted?: boolean;
  /** A path, an address or a pattern. */
  readonly code?: boolean;
  /** One of many short rows. */
  readonly compact?: boolean;
  /** A paragraph: the full width under its name when narrow. */
  readonly prose?: boolean;
}

/**
 * One setting: its name on the left, its value on the right, help only where it is needed. A group
 * of the description list its {@link Section} is, so a value is read with its name.
 */
export function SettingRow({
  label,
  value,
  help,
  origin,
  problem,
  muted = false,
  code = false,
  compact = false,
  prose = false,
}: SettingRowProps) {
  return (
    <div
      className={cn(
        'relative grid min-w-0 gap-x-4 gap-y-1 @min-[36rem]/settings:grid-cols-[13rem_minmax(0,1fr)]',
        !prose && 'grid-cols-[7.5rem_minmax(0,1fr)]',
        compact ? 'py-2' : 'py-3',
      )}
    >
      <dt
        className={cn(
          'min-w-0 text-body-md text-content-secondary [overflow-wrap:anywhere]',
          origin && prose && 'pr-10 @min-[36rem]/settings:pr-0',
        )}
      >
        {label}
      </dt>
      <dd
        className={cn(
          'grid min-w-0 content-start gap-0.5',
          origin && '@min-[36rem]/settings:pr-34',
        )}
      >
        <div
          className={cn(
            'flex min-w-0 items-start gap-2 text-body-md',
            muted ? 'text-content-muted' : 'text-content-primary',
            origin && !prose && 'pr-10 @min-[36rem]/settings:pr-0',
          )}
        >
          {problem ? (
            <span className="flex h-[1lh] shrink-0 items-center">
              <ProblemMark level={problem} />
            </span>
          ) : null}
          <div
            className={cn(
              'max-w-[44rem] min-w-0 flex-1 [overflow-wrap:anywhere]',
              code && 'font-mono text-body-sm leading-[1.6]',
            )}
          >
            {value}
          </div>
        </div>
        {help ? (
          <div className="max-w-[36rem] text-body-sm text-content-secondary [overflow-wrap:anywhere]">
            {help}
          </div>
        ) : null}
      </dd>
      {origin ? (
        <dd
          className={cn(
            'absolute right-0 flex h-5 items-center @min-[36rem]/settings:w-30',
            compact ? 'top-2' : 'top-3',
          )}
        >
          {origin}
        </dd>
      ) : null}
    </div>
  );
}
