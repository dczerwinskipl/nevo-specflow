import { useId, type CSSProperties, type ReactNode } from 'react';
import { choiceSurfaceClassName, cn } from '@nevo/ui';

/**
 * A single-choice group of tiles (native radios in `label` cards, the design system's choice
 * surface recipe). The product component the recipe leaves to the consumer: it wires the native
 * radio, its name/description to the tile text and its content geometry once, so each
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
  /** `default` only: a badge on the title's line; it is not part of the choice's name. */
  readonly titleMeta?: ReactNode;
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
   * (greyed out while unavailable), with title and status sharing the header and no trailing slot.
   * `meta` and `note` are not shown. Interactive configuration is a sibling of the label.
   * `row`: the same card for a longer list (the start dialog's Sessions): a 24 px mark beside the
   * title with the description under it, in one tight row. Only icon, title and description show.
   */
  readonly size?: 'default' | 'compact' | 'row';
  /** Less space inside the card: a short option of a form, or an agent in a dialog. */
  readonly dense?: boolean;
  /**
   * `compact` only: facts below the header across the tile's width (the agent picker's provider
   * limits). The header keeps one position with or without them.
   */
  readonly limits?: ReactNode;
  /** The element that says `limits` to assistive technology; it also describes the radio. */
  readonly limitsDescriptionId?: string;
  /** `compact` only: controls in a separate region inside the card, outside its radio label. */
  readonly configuration?: ReactNode;
  /**
   * `compact` only: one full-width row. The name, the status and the facts each start at one edge
   * down the list. `configurationBeside` puts the controls on the first line, when no facts take it.
   */
  readonly compactRow?:
    | {
        readonly identityWidth: number;
        readonly statusWidth: number;
        readonly configurationBeside: boolean;
      }
    | undefined;
}

/** The mark of a tile without an icon of its own: the design system's radio, drawn by the tile. */
export function ChoiceTileRadioMark({ checked }: { readonly checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        // Centred on the title's first line.
        'mt-0.5 flex size-4 items-center justify-center rounded-full border bg-surface-control',
        checked ? 'border-action-primary' : 'border-border-control',
      )}
    >
      {checked ? <span className="size-2 rounded-full bg-action-primary" /> : null}
    </span>
  );
}

export function ChoiceTile({
  name,
  value,
  checked,
  onSelect,
  icon,
  title,
  titleMeta,
  description,
  meta,
  note,
  disabled = false,
  blocked = false,
  iconClassName,
  size = 'default',
  dense = false,
  limits,
  limitsDescriptionId,
  configuration,
  compactRow,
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

  if (size === 'compact') {
    const beside = Boolean(compactRow?.configurationBeside && configuration);

    return (
      <div
        aria-disabled={blocked || undefined}
        data-choice-card=""
        style={
          compactRow
            ? ({
                '--choice-identity-width': `${compactRow.identityWidth}px`,
                '--choice-status-width': `${compactRow.statusWidth}px`,
              } as CSSProperties)
            : undefined
        }
        className={cn(choiceSurfaceClassName, 'grid grid-cols-1 content-start p-0')}
      >
        <label
          data-choice-summary=""
          className={cn(
            'grid min-w-0 cursor-inherit content-start gap-x-6',
            dense ? 'gap-y-1.5 px-3.5 py-2.5' : 'gap-y-2.5 p-3.5',
            beside ? 'col-start-1 row-start-1' : configuration && 'pb-1',
            compactRow && 'grid-cols-[var(--choice-identity-width)_minmax(0,1fr)]',
          )}
        >
          {radio}
          <span
            className="grid min-w-0 grid-cols-[1.75rem_minmax(0,1fr)] items-center self-start gap-x-2.5"
            data-choice-header=""
          >
            <span
              className={cn(
                'flex size-7 items-center justify-center',
                unavailable ? 'text-content-muted opacity-60 grayscale' : iconClassName,
              )}
            >
              {icon}
            </span>
            <span
              className={cn(
                'min-h-7 min-w-0 items-center gap-x-3 gap-y-1',
                compactRow
                  ? 'grid grid-cols-[minmax(0,1fr)_var(--choice-status-width)]'
                  : 'flex flex-wrap justify-between',
              )}
            >
              <span
                id={titleId}
                className={cn(
                  // A long name wraps: a cut one cannot be read on a touch screen.
                  'min-w-0 max-w-full wrap-anywhere text-title-md',
                  unavailable ? 'text-content-secondary' : 'text-content-primary',
                )}
              >
                {title}
              </span>
              {description ? (
                <span
                  id={descriptionId}
                  className="flex shrink-0 items-center gap-1.5 text-body-sm whitespace-nowrap text-content-secondary"
                >
                  {description}
                </span>
              ) : null}
            </span>
          </span>
          {limits ? <span className="block min-w-0">{limits}</span> : null}
        </label>
        {configuration ? (
          <div
            role="group"
            data-choice-configuration=""
            aria-labelledby={titleId}
            className={cn(
              'min-w-0 px-3.5',
              // The facts' edge, on the first line or under them: a row has one start edge per part.
              compactRow && 'ml-[calc(var(--choice-identity-width)+2.375rem)] pl-0',
              beside
                ? cn('col-start-1 row-start-1', dense ? 'py-2.5' : 'py-3.5')
                : dense
                  ? 'pb-1'
                  : 'pb-2',
            )}
          >
            {configuration}
          </div>
        ) : null}
      </div>
    );
  }

  if (size === 'row') {
    return (
      <label
        aria-disabled={blocked || undefined}
        className={cn(
          choiceSurfaceClassName,
          'grid grid-cols-[1.5rem_minmax(0,1fr)] items-center gap-x-3 px-3.5 py-2.5',
        )}
      >
        {radio}
        <span
          className={cn(
            'flex',
            unavailable ? 'text-content-muted opacity-60 grayscale' : iconClassName,
          )}
        >
          {icon}
        </span>
        <span className="min-w-0 wrap-anywhere">
          <span
            id={titleId}
            className={cn(
              'block text-title-sm',
              unavailable ? 'text-content-secondary' : 'text-content-primary',
            )}
          >
            {title}
          </span>
          {description ? (
            <span id={descriptionId} className="mt-0.5 block text-body-sm text-content-secondary">
              {description}
            </span>
          ) : null}
        </span>
      </label>
    );
  }

  return (
    <label
      aria-disabled={blocked || undefined}
      className={cn(
        choiceSurfaceClassName,
        'grid grid-cols-[var(--spacing-icon-md)_minmax(0,1fr)] items-start gap-3',
        dense && 'py-2.5',
      )}
    >
      {radio}
      <span className={cn(unavailable ? 'text-content-muted' : iconClassName)}>{icon}</span>
      <span className="min-w-0 break-words">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <strong
            id={titleId}
            className={cn(
              'block text-title-sm',
              unavailable ? 'text-content-secondary' : 'text-content-primary',
            )}
          >
            {title}
          </strong>
          {titleMeta}
        </span>
        {description ? (
          <span
            id={descriptionId}
            className={cn('block text-body-sm text-content-secondary', dense ? 'mt-0.5' : 'mt-1')}
          >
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
    </label>
  );
}
