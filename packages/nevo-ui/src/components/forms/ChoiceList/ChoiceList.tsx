import { useId, type ReactNode } from 'react';
import { cn } from '../../../lib';
import { Checkbox } from '../Checkbox';
import { RadioGroup, RadioGroupItem } from '../RadioGroup';

export interface ChoiceListOption {
  readonly value: string;
  readonly label: ReactNode;
  readonly description?: ReactNode;
  readonly disabled?: boolean;
  /** Marks the option non-interactive (for example when a selection limit is reached) while keeping focusability. */
  readonly ariaDisabled?: boolean;
}

export type ChoiceListProps = {
  options: readonly ChoiceListOption[];
  disabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  className?: string;
} & (
  | {
      mode?: 'single';
      value?: string;
      onValueChange: (value: string) => void;
    }
  | {
      mode: 'multiple';
      value: readonly string[];
      onValueChange: (value: string[]) => void;
    }
);

function ChoiceRow({
  id,
  control,
  label,
  description,
  descriptionId,
  selected,
  blocked,
}: {
  id: string;
  control: ReactNode;
  label: ReactNode;
  description?: ReactNode;
  descriptionId?: string | undefined;
  selected: boolean;
  blocked: boolean;
}) {
  return (
    <div
      data-selected={selected ? '' : undefined}
      className={cn(
        'flex min-h-target-touch w-full gap-3 rounded-control px-3 text-left transition-colors',
        description ? 'items-start py-2.5' : 'items-center py-2',
        blocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-surface-hover',
        selected && 'bg-surface-selected',
      )}
      onClick={(event) => {
        if (blocked) {
          return;
        }

        const target = event.target;
        if (target instanceof Element && target.closest('button, label, a')) {
          return;
        }

        document.getElementById(id)?.click();
      }}
    >
      {control}
      <div className="min-w-0 flex-1">
        <label
          htmlFor={id}
          className={cn(
            'block whitespace-pre-wrap break-words text-body-sm text-content-primary',
            description ? 'font-medium' : undefined,
            blocked ? 'cursor-not-allowed' : 'cursor-pointer',
          )}
        >
          {label}
        </label>
        {description ? (
          <div
            id={descriptionId}
            className={cn(
              'mt-0.5 block whitespace-pre-wrap break-words text-body-sm',
              selected ? 'text-content-secondary' : 'text-content-muted',
            )}
          >
            {description}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Shared full-row clickable option list for forms: Radio list in `single` mode, Checkbox list in
 * `multiple` mode. Separates option selection (subtle row highlight + radio/checkbox) from action
 * buttons, without individual option borders or cards.
 */
export function ChoiceList(props: ChoiceListProps) {
  const {
    options,
    disabled = false,
    'aria-label': ariaLabel,
    'aria-labelledby': ariaLabelledBy,
    'aria-describedby': ariaDescribedBy,
    className,
  } = props;
  const listId = useId();

  if (props.mode === 'multiple') {
    const selectedSet = new Set(props.value);

    const toggle = (optionValue: string, checked: boolean) => {
      const next = new Set(selectedSet);
      if (checked) {
        next.add(optionValue);
      } else {
        next.delete(optionValue);
      }

      props.onValueChange([...next]);
    };

    return (
      <div
        role="group"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={cn('grid gap-1', className)}
      >
        {options.map((option) => {
          const id = `${listId}-${option.value}`;
          const descriptionId = option.description ? `${id}-description` : undefined;
          const checked = selectedSet.has(option.value);
          const itemDisabled = disabled || option.disabled === true;
          const itemAriaDisabled = !itemDisabled && option.ariaDisabled === true;

          return (
            <ChoiceRow
              key={option.value}
              id={id}
              label={option.label}
              description={option.description}
              descriptionId={descriptionId}
              selected={checked}
              blocked={itemDisabled || itemAriaDisabled}
              control={
                <Checkbox
                  id={id}
                  checked={checked}
                  disabled={itemDisabled}
                  aria-disabled={itemAriaDisabled || undefined}
                  aria-describedby={descriptionId}
                  className={cn(
                    option.description && 'mt-0.5',
                    itemAriaDisabled && 'cursor-not-allowed',
                  )}
                  onCheckedChange={(nextChecked) => {
                    if (itemAriaDisabled) {
                      return;
                    }

                    toggle(option.value, nextChecked === true);
                  }}
                />
              }
            />
          );
        })}
      </div>
    );
  }

  const singleValue = props.value ?? '';

  return (
    <RadioGroup
      value={singleValue}
      onValueChange={props.onValueChange}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      className={className}
    >
      {options.map((option) => {
        const id = `${listId}-${option.value}`;
        const descriptionId = option.description ? `${id}-description` : undefined;
        const selected = singleValue === option.value;
        const itemDisabled = disabled || option.disabled === true;

        return (
          <ChoiceRow
            key={option.value}
            id={id}
            label={option.label}
            description={option.description}
            descriptionId={descriptionId}
            selected={selected}
            blocked={itemDisabled}
            control={
              <RadioGroupItem
                id={id}
                value={option.value}
                disabled={itemDisabled}
                aria-describedby={descriptionId}
                className={option.description ? 'mt-0.5' : undefined}
              />
            }
          />
        );
      })}
    </RadioGroup>
  );
}
