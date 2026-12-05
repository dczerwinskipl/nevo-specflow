import { useId, type ReactNode } from 'react';
import {
  choiceSurfaceCheckClassName,
  choiceSurfaceClassName,
  choiceSurfaceTracksClassName,
  cn,
  Icon,
} from '@nevo/ui';

/**
 * A single-choice group of tiles (native radios in `label` cards, the design system's choice
 * surface recipe). The product component the recipe leaves to the consumer: it wires the native
 * radio, its name/description to the tile text and the invisible-check geometry once, so each
 * choice of a form (workspace place, agent provider) only supplies content.
 */
export function ChoiceTileGroup({
  columns,
  className,
  children,
  invalid = false,
  describedBy,
  ...label
}: {
  /** Responsive column classes of the grid, for example `@2xl:grid-cols-3`. */
  readonly columns?: string;
  readonly className?: string;
  readonly children: ReactNode;
  /** The choice blocks the form (`aria-invalid`); `describedBy` names the message that says why. */
  readonly invalid?: boolean;
  readonly describedBy?: string;
} & ({ 'aria-labelledby': string } | { 'aria-label': string })) {
  return (
    <div
      role="radiogroup"
      className={cn('grid items-stretch gap-3', columns, className)}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={describedBy}
      {...label}
    >
      {children}
    </div>
  );
}

export interface ChoiceTileProps {
  /** Radio group name shared by the tiles of one group. */
  readonly name: string;
  readonly value?: string;
  readonly checked: boolean;
  readonly onSelect: () => void;
  readonly icon: ReactNode;
  readonly title: ReactNode;
  /** The explanation under the title; it describes the radio for assistive technology. */
  readonly description?: ReactNode;
  /** A row of facts (availability, badges) below the description. */
  readonly meta?: ReactNode;
  /** A last remark below the facts. */
  readonly note?: ReactNode;
  /** Cannot be chosen and is skipped by the keyboard (native `disabled`). */
  readonly disabled?: boolean;
  /** Cannot be chosen but stays reachable so its reason can be read (`aria-disabled`). */
  readonly blocked?: boolean;
  /** Colour of the icon while the tile is available; the muted tone replaces it when not. */
  readonly iconClassName?: string;
  /**
   * `compact`: a short list of named choices (the agent picker): a 28 px mark centred on the left
   * (greyed out while unavailable), the title over a one-line description and the check slot, 72 px
   * high without `limits` in both layouts; from `stackAt` a column (see there). `meta` and `note` are not shown.
   */
  readonly size?: 'default' | 'compact';
  /**
   * `compact` only: facts below the header across the tile's width (the agent picker's provider
   * limits). The header keeps one position with or without them.
   */
  readonly limits?: ReactNode;
  /** The element that says `limits` to assistive technology; it also describes the radio. */
  readonly limitsDescriptionId?: string;
  /**
   * `compact` only: from this container breakpoint (the group's multi-column one) the tile is a
   * column: the mark beside the title with the check at its end, the description under both.
   */
  readonly stackAt?: 'lg' | '2xl';
}

/**
 * Placement of a `compact` tile's parts: the row layout (the mark and the check centred on the
 * title and description), then the column layout from `stackAt`. Static strings for Tailwind.
 */
const compactPlacement = {
  none: { mark: '', description: '', check: '' },
  // The column layout keeps the row layout's 72 px: the 28 px mark overhangs its title row by 2 px
  // at each edge (`-my-0.5`), so the header row is the title's height, as in the row layout.
  lg: {
    mark: '@lg:row-span-1 @lg:-my-0.5',
    description: '@lg:col-start-1 @lg:col-span-3',
    check: '@lg:row-span-1',
  },
  '2xl': {
    mark: '@2xl:row-span-1 @2xl:-my-0.5',
    description: '@2xl:col-start-1 @2xl:col-span-3',
    check: '@2xl:row-span-1',
  },
} as const;

export function ChoiceTile({
  name,
  value,
  checked,
  onSelect,
  icon,
  title,
  description,
  meta,
  note,
  disabled = false,
  blocked = false,
  iconClassName,
  size = 'default',
  limits,
  limitsDescriptionId,
  stackAt,
}: ChoiceTileProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  const unavailable = disabled || blocked;
  const radio = (
    <input
      className="sr-only"
      type="radio"
      name={name}
      value={value}
      checked={checked}
      disabled={disabled}
      aria-disabled={blocked || undefined}
      aria-labelledby={titleId}
      aria-describedby={
        [description ? descriptionId : undefined, limits ? limitsDescriptionId : undefined]
          .filter(Boolean)
          .join(' ') || undefined
      }
      onChange={() => {
        if (!blocked && !disabled) {
          onSelect();
        }
      }}
    />
  );
  const check = (
    <span className={cn(choiceSurfaceCheckClassName, !checked && 'invisible')} aria-hidden="true">
      <Icon name="check" size="sm" />
    </span>
  );

  if (size === 'compact') {
    const place = compactPlacement[stackAt ?? 'none'];

    return (
      <label
        aria-disabled={blocked || undefined}
        className={cn(
          choiceSurfaceClassName,
          'grid grid-cols-[1.75rem_minmax(0,1fr)_var(--spacing-icon-md)] content-start items-center gap-x-2.5 gap-y-0.5 px-3.5 py-3.5',
        )}
      >
        {radio}
        <span
          className={cn(
            'col-start-1 row-span-2 row-start-1 flex size-7 items-center justify-center',
            place.mark,
            unavailable ? 'text-content-muted opacity-60 grayscale' : iconClassName,
          )}
        >
          {icon}
        </span>
        <span
          id={titleId}
          className={cn(
            'col-start-2 row-start-1 truncate text-title-md',
            unavailable ? 'text-content-secondary' : 'text-content-primary',
          )}
        >
          {title}
        </span>
        {/* One line by contract: the consumer keeps the description short. */}
        {description ? (
          <span
            id={descriptionId}
            className={cn(
              'col-start-2 row-start-2 flex h-4 min-w-0 items-center gap-1.5 overflow-hidden text-body-sm whitespace-nowrap text-content-secondary',
              place.description,
            )}
          >
            {description}
          </span>
        ) : null}
        <span className={cn('col-start-3 row-span-2 row-start-1 flex', place.check)}>{check}</span>
        {limits ? (
          <span className="col-span-3 row-start-3 mt-3 block min-w-0">{limits}</span>
        ) : null}
      </label>
    );
  }

  return (
    <label
      aria-disabled={blocked || undefined}
      className={cn(choiceSurfaceClassName, choiceSurfaceTracksClassName)}
    >
      {radio}
      <span className={cn(unavailable ? 'text-content-muted' : iconClassName)}>{icon}</span>
      <span className="min-w-0 break-words">
        <strong
          id={titleId}
          className={cn(
            'block text-title-sm',
            unavailable ? 'text-content-secondary' : 'text-content-primary',
          )}
        >
          {title}
        </strong>
        {description ? (
          <span id={descriptionId} className="mt-1 block text-body-sm text-content-secondary">
            {description}
          </span>
        ) : null}
        {meta ? (
          <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm text-content-secondary">
            {meta}
          </span>
        ) : null}
        {note ? (
          <span className="mt-1 block text-body-sm text-content-secondary">{note}</span>
        ) : null}
      </span>
      {check}
    </label>
  );
}
