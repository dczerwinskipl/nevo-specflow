import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Badge, Icon, cn } from '@nevo/ui';
import type { SettingsPlace } from '../pages/settingsPages';
import { PlaceLink } from '../pages/settingsPlace';
import { rowHoverClassName } from './rowStyles';

export interface TableCell {
  /** Absent: a dash in the table, nothing under the name. */
  readonly value?: ReactNode;
  /** Said before the value where the columns have no headings, when it does not speak for itself. */
  readonly label?: string;
}

export interface TableRow {
  readonly key: string;
  readonly icon?: ReactNode;
  readonly name: string;
  /** Beside the name. */
  readonly badge?: string;
  readonly cells: readonly TableCell[];
  readonly opens: SettingsPlace;
}

// Wide: columns, with room for the longest effort and state once there is some. Narrow: the facts
// in a line under the name.
const columnsClassName =
  '@min-[36rem]/settings:grid @min-[36rem]/settings:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_6rem_9rem] @min-[42rem]/settings:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_8rem_11rem] @min-[36rem]/settings:items-center @min-[36rem]/settings:gap-x-4';

/**
 * Rows with the same three facts, each leading to its details. The roles are given, because the
 * grid and the line it becomes on a phone would take them from a `<table>`.
 */
export function LinkTable({
  label,
  columns,
  rows,
}: {
  label: string;
  /** The name's column, then the cells'. */
  columns: readonly [string, string, string, string];
  rows: readonly TableRow[];
}) {
  return (
    <div role="table" aria-label={label} className="relative divide-y divide-divider">
      <div
        role="row"
        className="sr-only items-center gap-3 py-2 text-body-sm text-content-muted @min-[36rem]/settings:not-sr-only @min-[36rem]/settings:flex @min-[36rem]/settings:py-2"
      >
        <div role="presentation" className={cn('min-w-0 flex-1', columnsClassName)}>
          {columns.map((column) => (
            <span key={column} role="columnheader">
              {column}
            </span>
          ))}
        </div>
        <span className="w-4 shrink-0" />
      </div>
      {rows.map((row) => (
        <div
          key={row.key}
          role="row"
          className={cn('relative flex items-center gap-3 py-2.5', rowHoverClassName)}
        >
          <div
            role="presentation"
            className={cn('flex min-w-0 flex-1 flex-wrap gap-x-3', columnsClassName)}
          >
            <span
              role="cell"
              className="flex min-w-0 basis-full items-center gap-2 text-body-md text-content-primary"
            >
              {row.icon ? (
                <span className="flex shrink-0 text-content-secondary">{row.icon}</span>
              ) : null}
              <PlaceLink place={row.opens} stretched>
                {row.name}
              </PlaceLink>
              {row.badge ? <Badge>{row.badge}</Badge> : null}
            </span>
            {row.cells.map(({ value, label: said }, index) => (
              <span
                key={columns[index + 1]}
                role="cell"
                className={cn(
                  'min-w-0 text-body-sm text-content-secondary [overflow-wrap:anywhere] @min-[36rem]/settings:text-body-md',
                  value === undefined && 'hidden @min-[36rem]/settings:block',
                )}
              >
                {said ? <span className="@min-[36rem]/settings:hidden">{said}: </span> : null}
                {value ?? '–'}
              </span>
            ))}
          </div>
          <Icon name={ChevronRight} size="sm" className="shrink-0 text-content-muted" />
        </div>
      ))}
    </div>
  );
}
