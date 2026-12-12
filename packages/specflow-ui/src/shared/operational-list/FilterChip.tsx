import type { HTMLAttributes } from 'react';
import { Icon, IconButton, Typography } from '@nevo/ui';

export interface FilterChipProps {
  /** What the list is filtered to ("Ready to start", "Task: Return users to where they were"). */
  readonly text: string;
  /** The remove control's accessible name ("Show all tasks"). */
  readonly clearLabel: string;
  /** Removes the filter (the page replaces its history entry). */
  readonly onClear: () => void;
  /** Data attributes that identify the filter (`data-group-filter`, `data-task-filter`). */
  readonly dataAttributes?: Readonly<Record<`data-${string}`, string>>;
}

/**
 * The active filter of a collection page as a removable chip: the filter glyph, what the list is
 * filtered to and `×` to show the whole collection again. The Tasks page's group and blocking
 * filters and the Sessions page's Task filter share it.
 */
export function FilterChip({ text, clearLabel, onClear, dataAttributes }: FilterChipProps) {
  return (
    <div
      role="status"
      className="flex w-fit max-w-full items-center gap-2 rounded-control border border-border-default bg-surface-subtle py-1 pr-1 pl-3"
      {...(dataAttributes as HTMLAttributes<HTMLDivElement>)}
    >
      <Icon name="filter" size="sm" aria-hidden="true" />
      <Typography as="span" variant="label-sm" className="min-w-0 [overflow-wrap:anywhere]">
        {text}
      </Typography>
      <IconButton
        icon="close"
        size="xs"
        variant="ghost"
        aria-label={clearLabel}
        onClick={onClear}
      />
    </div>
  );
}
