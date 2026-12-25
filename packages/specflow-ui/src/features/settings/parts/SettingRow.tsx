import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Icon, cn } from '@nevo/ui';
import type { SettingsPlace } from '../pages/settingsPages';
import { PlaceLink } from '../pages/settingsPlace';
import { ProblemMark, type ProblemLevel } from './ProblemMark';
import { rowHoverClassName } from './rowStyles';

export interface SettingRowProps {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly help?: ReactNode;
  /** Where the value comes from, when that is not the page's own scope. */
  readonly origin?: ReactNode;
  /** The value needs a look (a gap, an open door), or something does not work because of it. */
  readonly problem?: ProblemLevel;
  /** Nothing is set. */
  readonly muted?: boolean;
  /** A path, an address or a pattern. */
  readonly code?: boolean;
  /** One of many short rows. */
  readonly compact?: boolean;
  /** A paragraph or a step: the full width under its name when narrow. */
  readonly prose?: boolean;
  /** The whole row opens this place. */
  readonly opens?: SettingsPlace;
  /** `li`: a step of an ordered {@link Section}, with a description list of its own. */
  readonly as?: 'div' | 'li';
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
  opens,
  as = 'div',
}: SettingRowProps) {
  const frame = cn(
    'relative min-w-0',
    compact ? 'py-2' : 'py-3',
    // The chevron's place, which it takes out of the flow.
    opens && ['pr-7', rowHoverClassName],
  );
  const columns = cn(
    'grid gap-x-4 gap-y-1 @min-[36rem]/settings:grid-cols-[13rem_minmax(0,1fr)_auto]',
    !prose && 'grid-cols-[7.5rem_minmax(0,1fr)]',
  );
  const content = (
    <>
      <dt
        className={cn(
          'min-w-0 text-body-md text-content-secondary [overflow-wrap:anywhere]',
          // A name on two lines keeps the origin right under the value.
          origin && !prose && 'row-span-2 @min-[36rem]/settings:row-span-1',
        )}
      >
        {label}
      </dt>
      <dd className="grid min-w-0 content-start gap-0.5">
        <div
          className={cn(
            'flex min-w-0 items-start gap-2 text-body-md',
            muted ? 'text-content-muted' : 'text-content-primary',
          )}
        >
          {problem ? (
            <span className="flex h-[1lh] shrink-0 items-center">
              <ProblemMark level={problem} />
            </span>
          ) : null}
          <div
            className={cn(
              'min-w-0 flex-1 [overflow-wrap:anywhere]',
              code && 'font-mono text-body-sm leading-[1.6]',
            )}
          >
            {opens ? (
              <PlaceLink place={opens} stretched>
                {value}
              </PlaceLink>
            ) : (
              value
            )}
          </div>
        </div>
        {help ? (
          <div className="max-w-[36rem] text-body-sm text-content-secondary [overflow-wrap:anywhere]">
            {help}
          </div>
        ) : null}
        {opens ? (
          <span
            className={cn(
              'absolute right-0 flex h-5 items-center text-content-muted',
              compact ? 'top-2' : 'top-3',
            )}
          >
            <Icon name={ChevronRight} size="sm" />
          </span>
        ) : null}
      </dd>
      {origin ? (
        <dd
          className={cn(
            'flex flex-wrap gap-x-3 @min-[36rem]/settings:col-start-3 @min-[36rem]/settings:pt-0.5 @min-[36rem]/settings:flex-col @min-[36rem]/settings:items-end',
            !prose && 'col-start-2',
          )}
        >
          {origin}
        </dd>
      ) : null}
    </>
  );

  return as === 'li' ? (
    <li className={frame}>
      <dl className={columns}>{content}</dl>
    </li>
  ) : (
    <div className={cn(columns, frame)}>{content}</div>
  );
}
