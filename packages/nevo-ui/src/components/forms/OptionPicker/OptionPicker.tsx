import type { MutableRefObject, ReactNode } from 'react';
import { Combobox, ComboboxGroup, ComboboxItem, type ComboboxLabels } from '../Combobox';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '../Select';
import type { PickerPresentation } from '../shared/usePickerPresentation';

export interface OptionPickerItem {
  value: string;
  /** Plain text used for filtering and as the accessible name of the chosen option. */
  textValue: string;
  /** A function receives `wraps`: true in either option list, false for the closed Select value. */
  label: ReactNode | ((wraps: boolean) => ReactNode);
  description?: ReactNode;
  meta?: ReactNode;
  /** Reachable and readable but not selectable; put the reason in `description`. */
  unavailable?: boolean;
}

/**
 * Up to this many options a closed `Select` is the right control; from the next one on a
 * searchable `Combobox` is (see "Select vs Combobox" in the component guidelines).
 */
export const OPTION_PICKER_SELECT_MAX = 8;

export interface OptionPickerProps {
  items: readonly OptionPickerItem[];
  value: string;
  onValueChange: (value: string) => void;
  /** Texts of the searchable list; the owner localises them. */
  labels: ComboboxLabels & { unavailableGroup?: string };
  placeholder?: string;
  invalid?: boolean;
  /** Use message only with a persistent visible error; invalid semantics and focus stay intact. */
  invalidAppearance?: 'border' | 'message';
  disabled?: boolean;
  /** Receives the focusable control (select trigger or combobox input), e.g. to focus an error. */
  controlRef?: MutableRefObject<HTMLElement | null>;
  presentation?: PickerPresentation;
}

const labelOf = (item: OptionPickerItem, wraps: boolean) =>
  typeof item.label === 'function' ? item.label(wraps) : item.label;

/**
 * Choose one option from a list the owner cannot bound in advance: a short list stays a `Select`,
 * a longer one becomes a searchable `Combobox`, with the same item anatomy either way. Inside a
 * `Field` both controls are labelled by `Field.Label`. Available options always precede
 * unavailable ones.
 */
export function OptionPicker({
  items,
  value,
  onValueChange,
  labels,
  placeholder,
  invalid,
  invalidAppearance,
  disabled,
  controlRef,
  presentation,
}: OptionPickerProps) {
  const availableItems = items.filter((item) => !item.unavailable);
  const unavailableItems = items.filter((item) => item.unavailable);
  const orderedItems = [...availableItems, ...unavailableItems];
  const unavailableLabel = labels.unavailableGroup ?? 'Unavailable';

  if (orderedItems.length > OPTION_PICKER_SELECT_MAX) {
    return (
      <Combobox
        inputRef={(node) => {
          if (controlRef) {
            controlRef.current = node;
          }
        }}
        value={value || null}
        invalid={invalid}
        invalidAppearance={invalidAppearance}
        disabled={disabled}
        placeholder={placeholder}
        labels={labels}
        presentation={presentation}
        onValueChange={(next) => {
          if (next !== null) {
            onValueChange(next);
          }
        }}
      >
        {availableItems.map((item) => (
          <ComboboxItem
            key={item.value}
            value={item.value}
            textValue={item.textValue}
            description={item.description}
            meta={item.meta}
            unavailable={item.unavailable}
          >
            {labelOf(item, true)}
          </ComboboxItem>
        ))}
        {unavailableItems.length > 0 ? (
          <ComboboxGroup label={unavailableLabel} count={unavailableItems.length} collapsible>
            {unavailableItems.map((item) => (
              <ComboboxItem
                key={item.value}
                value={item.value}
                textValue={item.textValue}
                description={item.description}
                meta={item.meta}
                unavailable={item.unavailable}
              >
                {labelOf(item, true)}
              </ComboboxItem>
            ))}
          </ComboboxGroup>
        ) : null}
      </Combobox>
    );
  }

  const selected = orderedItems.find((item) => item.value === value);

  return (
    <Select
      value={value}
      invalid={invalid}
      disabled={disabled}
      presentation={presentation}
      onValueChange={onValueChange}
    >
      <SelectTrigger
        invalidAppearance={invalidAppearance}
        ref={(node) => {
          if (controlRef) {
            controlRef.current = node;
          }
        }}
      >
        <SelectValue placeholder={placeholder}>
          {selected ? <span>{labelOf(selected, false)}</span> : undefined}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {availableItems.map((item) => (
          <SelectItem
            key={item.value}
            value={item.value}
            textValue={item.textValue}
            description={item.description}
            meta={item.meta}
            unavailable={item.unavailable}
          >
            {labelOf(item, true)}
          </SelectItem>
        ))}
        {unavailableItems.length > 0 ? (
          <>
            {availableItems.length > 0 ? <SelectSeparator /> : null}
            <SelectGroup>
              <SelectLabel>{unavailableLabel}</SelectLabel>
              {unavailableItems.map((item) => (
                <SelectItem
                  key={item.value}
                  value={item.value}
                  textValue={item.textValue}
                  description={item.description}
                  meta={item.meta}
                  unavailable={item.unavailable}
                >
                  {labelOf(item, true)}
                </SelectItem>
              ))}
            </SelectGroup>
          </>
        ) : null}
      </SelectContent>
    </Select>
  );
}
