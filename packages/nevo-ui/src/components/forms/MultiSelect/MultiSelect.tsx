import {
  useContext,
  useMemo,
  useRef,
  type AriaAttributes,
  type ContextType,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  Button as AriaButton,
  ComboBox as AriaComboBox,
  ComboBoxStateContext,
  ComboBoxValue as AriaComboBoxValue,
  Group as AriaGroup,
  Input as AriaInput,
} from 'react-aria-components';
import { designSlot } from '@nevo/figma-capture/metadata';
import { cn } from '../../../lib';
import { Icon } from '../../foundations/Icon';
import {
  ComboboxPopover,
  defaultComboboxLabels,
  type ComboboxLabels,
  type ComboboxProps,
} from '../Combobox/Combobox';
import { defaultComboboxFilter } from '../Combobox/filterOptions';
import { useFieldControl } from '../Field';
import { isAriaInvalid } from '../shared/textControlState';

export interface MultiSelectLabels extends ComboboxLabels {
  /** Accessible name of the button that removes a chosen option. */
  remove: (name: string) => string;
}

export const defaultMultiSelectLabels: MultiSelectLabels = {
  ...defaultComboboxLabels,
  remove: (name) => `Remove ${name}`,
};

export interface MultiSelectProps extends Pick<
  ComboboxProps,
  'className' | 'disabled' | 'filter' | 'id' | 'invalid' | 'loading' | 'name'
> {
  /** The chosen `ComboboxItem` values, in the order they are shown. */
  value: readonly string[];
  onValueChange: (value: string[]) => void;
  /** Also shown next to the chosen options. Leave it out when nothing is left to choose. */
  placeholder?: string;
  /** What is typed, to look options up elsewhere or to offer the typed text as a new option. */
  onInputChange?: (value: string) => void;
  labels?: Partial<MultiSelectLabels>;
  /** Accessible name when the MultiSelect is not inside a `Field` with a label. */
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: AriaAttributes['aria-invalid'];
  /** `ComboboxItem` and `ComboboxGroup`. */
  children: ReactNode;
}

/** `Combobox` for several options: the chosen ones stay in the field and the list stays open. */
export function MultiSelect({
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  children,
  className,
  disabled,
  filter,
  id,
  invalid = false,
  labels: labelOverrides,
  loading = false,
  name,
  onInputChange,
  onValueChange,
  placeholder,
  value,
}: MultiSelectProps) {
  const labels = { ...defaultMultiSelectLabels, ...labelOverrides };
  const field = useFieldControl({
    ariaDescribedBy,
    ariaInvalid: invalid ? true : ariaInvalid,
    ariaLabelledBy,
    disabled,
    id,
  });
  const defaultFilter = useMemo(
    () => (filter === false ? () => true : (filter ?? defaultComboboxFilter)),
    [filter],
  );

  return (
    <AriaComboBox
      allowsEmptyCollection
      aria-busy={loading || undefined}
      aria-describedby={field.ariaDescribedBy}
      aria-label={ariaLabel}
      aria-labelledby={field.ariaLabelledBy}
      className={cn('w-full min-w-0', className)}
      defaultFilter={defaultFilter}
      isDisabled={field.disabled}
      isInvalid={isAriaInvalid(field.ariaInvalid)}
      name={name}
      selectionMode="multiple"
      value={value}
      onChange={(keys) => onValueChange(keys.map(String))}
      onInputChange={onInputChange}
    >
      <MultiSelectControl
        disabled={field.disabled}
        id={field.id}
        insideField={field.insideField}
        labels={labels}
        placeholder={placeholder}
        value={value}
        onValueChange={onValueChange}
      />
      <ComboboxPopover labels={labels} loading={loading}>
        {children}
      </ComboboxPopover>
    </AriaComboBox>
  );
}

function MultiSelectControl({
  disabled,
  id,
  insideField,
  labels,
  onValueChange,
  placeholder,
  value,
}: {
  disabled: boolean;
  id: string | undefined;
  insideField: boolean;
  labels: MultiSelectLabels;
  onValueChange: (value: string[]) => void;
  placeholder: string | undefined;
  value: readonly string[];
}) {
  const state = useContext(ComboBoxStateContext);
  const input = useRef<HTMLInputElement>(null);
  const openList = () => {
    if (state && !state.isOpen && !disabled) {
      state.open(null, 'manual');
    }
  };

  return (
    <AriaGroup
      className="input-group relative flex min-h-control-height-default w-full min-w-0 cursor-text flex-wrap items-center gap-1 rounded-control border border-solid border-control-edge bg-surface-field py-1 pl-1 pr-9 text-content-primary shadow-(--shadow-recessed) transition-colors data-[disabled]:cursor-not-allowed data-[disabled]:border-border-subtle data-[disabled]:bg-surface-subtle data-[disabled]:text-content-muted data-[disabled]:shadow-none"
      // The space between the chosen options belongs to the text input.
      onClick={(event: MouseEvent) => {
        if (event.target === event.currentTarget) {
          input.current?.focus();
          openList();
        }
      }}
      {...(insideField ? designSlot('Field', 'control') : {})}
    >
      <AriaComboBoxValue className="contents">
        {({ state: { selectedItems } }) =>
          value.map((key) => (
            <Chosen
              disabled={disabled}
              key={key}
              label={selectedItems.find((item) => item.key === key)?.textValue ?? key}
              removeLabel={labels.remove}
              onRemove={() => onValueChange(value.filter((other) => other !== key))}
            />
          ))
        }
      </AriaComboBoxValue>
      <AriaInput
        className="h-control-height-inline min-w-20 flex-auto border-0 bg-transparent px-control-padding-inline py-0 font-sans text-body-md text-content-primary text-ellipsis outline-none placeholder:text-ellipsis placeholder:text-content-placeholder disabled:cursor-not-allowed"
        // The whole field shows the focus.
        data-focus-ring="delegated"
        id={id}
        placeholder={disabled && value.length > 0 ? undefined : placeholder}
        ref={input}
        // Room for the whole placeholder: on the line of the chosen options or on the next one.
        size={Math.max(placeholder?.length ?? 0, 8)}
        onClick={openList}
        // Enter takes the only match. React Aria needs an arrow key first and drops the typed text.
        onKeyDownCapture={(event: KeyboardEvent<HTMLInputElement>) => {
          // While an input method composes, Enter accepts its text.
          const enter = event.key === 'Enter' && !event.nativeEvent.isComposing;
          const only = enter && state ? onlyMatch(state) : undefined;
          if (only !== undefined) {
            event.preventDefault();
            event.stopPropagation();
            state?.selectionManager.select(only);
          }
        }}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === 'Backspace' && event.currentTarget.value === '' && value.length > 0) {
            onValueChange(value.slice(0, -1));
          }
        }}
      />
      <AriaButton
        aria-label={labels.showOptions}
        className="absolute right-0 top-0 inline-flex h-control-height-default w-control-height-default cursor-pointer items-center justify-center rounded-control text-content-muted outline-none hover:text-content-primary disabled:cursor-not-allowed"
      >
        <Icon name="chevron-down" size="sm" />
      </AriaButton>
    </AriaGroup>
  );
}

type ListState = NonNullable<ContextType<typeof ComboBoxStateContext>>;

function onlyMatch({ collection, inputValue, isOpen, selectionManager }: ListState) {
  if (!isOpen || inputValue === '' || selectionManager.focusedKey !== null) {
    return undefined;
  }

  const matches = [...collection.getKeys()].filter(
    (key) =>
      collection.getItem(key)?.type === 'item' &&
      !selectionManager.isDisabled(key) &&
      !selectionManager.isSelected(key),
  );

  return matches.length === 1 ? matches[0] : undefined;
}

/** The keyboard removes with Backspace or in the list, so the button is for the pointer and is no tab stop. */
function Chosen({
  disabled,
  label,
  onRemove,
  removeLabel,
}: {
  disabled: boolean;
  label: string;
  onRemove: () => void;
  removeLabel: (name: string) => string;
}) {
  return (
    <span
      className={cn(
        'inline-flex min-h-control-height-inline min-w-0 max-w-full items-center rounded-control-inline bg-surface-selected pl-2 text-body-sm',
        disabled ? 'pr-2 text-content-secondary' : 'text-content-primary',
      )}
      data-multi-select-part="chosen"
    >
      <span className="min-w-0 wrap-anywhere">{label}</span>
      {disabled ? null : (
        <button
          aria-label={removeLabel(label)}
          className="inline-flex size-control-height-inline shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-content-secondary hover:text-content-primary"
          tabIndex={-1}
          type="button"
          // The input keeps the focus, so the list does not close.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onRemove}
        >
          <Icon name="close" size="sm" />
        </button>
      )}
    </span>
  );
}
