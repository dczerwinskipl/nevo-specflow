import {
  Children,
  Fragment,
  isValidElement,
  useContext,
  useMemo,
  useRef,
  useState,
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
import { Button } from '../../actions/Button';
import { Spinner } from '../../feedback/Spinner';
import { Icon } from '../../foundations/Icon';
import {
  ComboboxItem,
  ComboboxPopover,
  MobileComboboxContext,
  defaultComboboxLabels,
  type ComboboxLabels,
  type ComboboxProps,
} from '../Combobox/Combobox';
import { defaultComboboxFilter } from '../Combobox/filterOptions';
import { useFieldControl } from '../Field';
import { PickerSheet, useResolvedPickerTitle } from '../shared/PickerSheet';
import { usePickerPresentation, type PickerPresentation } from '../shared/usePickerPresentation';
import { isAriaInvalid } from '../shared/textControlState';

export interface MultiSelectLabels extends ComboboxLabels {
  /** Accessible name of the button that removes a chosen option. */
  remove: (name: string) => string;
  /** Confirm button in the mobile sheet footer. */
  done?: string;
}

export const defaultMultiSelectLabels: MultiSelectLabels = {
  ...defaultComboboxLabels,
  remove: (name) => `Remove ${name}`,
  done: 'Done',
};

function extractMultiSelectItems(children: ReactNode): { value: string; textValue: string }[] {
  const result: { value: string; textValue: string }[] = [];

  for (const child of Children.toArray(children)) {
    if (!isValidElement(child)) {
      continue;
    }

    const props = child.props as { value?: string; textValue?: string; children?: ReactNode };
    if (child.type === ComboboxItem && props.value !== undefined) {
      result.push({
        value: props.value,
        textValue:
          props.textValue ?? (typeof props.children === 'string' ? props.children : props.value),
      });
    } else if (child.type === Fragment || props.children !== undefined) {
      result.push(...extractMultiSelectItems(props.children));
    }
  }

  return result;
}

export interface MultiSelectProps extends Pick<
  ComboboxProps,
  'className' | 'disabled' | 'filter' | 'id' | 'invalid' | 'loading' | 'name' | 'required'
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
  presentation?: PickerPresentation;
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
  presentation: requestedPresentation = 'auto',
  required,
  value,
}: MultiSelectProps) {
  const presentation = usePickerPresentation(requestedPresentation);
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
  const [mobileOpen, setMobileOpen] = useState(false);
  const [focusOptionOnOpen, setFocusOptionOnOpen] = useState(false);
  const [mobileQuery, setMobileQuery] = useState('');
  const [draftValue, setDraftValue] = useState<readonly string[]>(value);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const title = useResolvedPickerTitle({
    ariaLabel,
    ariaLabelledBy: field.ariaLabelledBy,
    placeholder,
    fallback: labels.showOptions,
  });

  if (presentation === 'mobile') {
    const items = extractMultiSelectItems(children);
    const hasMatches = items.some(
      (i) => mobileQuery.trim() === '' || defaultFilter(i.textValue, mobileQuery),
    );
    const openSheet = (fromKeyboard = false) => {
      if (field.disabled) {
        return;
      }

      setFocusOptionOnOpen(fromKeyboard);
      setDraftValue(value);
      setMobileQuery('');
      setMobileOpen(true);
    };

    const toggleDraft = (targetValue: string) => {
      setDraftValue((prev) =>
        prev.includes(targetValue)
          ? prev.filter((other) => other !== targetValue)
          : [...prev, targetValue],
      );
    };

    return (
      <div className={cn('relative w-full min-w-0', className)}>
        <div
          data-disabled={field.disabled ? '' : undefined}
          data-invalid={isAriaInvalid(field.ariaInvalid) ? '' : undefined}
          className="input-group relative flex min-h-control-height-default w-full min-w-0 cursor-pointer flex-wrap items-center gap-1 rounded-control border border-solid border-control-edge bg-surface-field py-1 pl-1 pr-9 text-content-primary shadow-(--shadow-recessed) transition-colors data-[disabled]:cursor-not-allowed data-[disabled]:border-border-subtle data-[disabled]:bg-surface-subtle data-[disabled]:text-content-muted data-[disabled]:shadow-none"
          onClick={() => openSheet(false)}
          {...(field.insideField ? designSlot('Field', 'control') : {})}
        >
          {value.map((key) => {
            const label = items.find((item) => item.value === key)?.textValue ?? key;

            return (
              <Chosen
                disabled={field.disabled}
                key={key}
                label={label}
                removeLabel={labels.remove}
                onRemove={() => onValueChange(value.filter((other) => other !== key))}
              />
            );
          })}
          <button
            ref={mobileTriggerRef}
            type="button"
            role="combobox"
            id={field.id}
            disabled={field.disabled}
            aria-invalid={field.ariaInvalid}
            aria-required={required ? true : undefined}
            aria-describedby={field.ariaDescribedBy}
            aria-label={ariaLabel}
            aria-labelledby={field.ariaLabelledBy}
            aria-expanded={mobileOpen}
            aria-haspopup="listbox"
            onClick={(event) => {
              event.stopPropagation();
              openSheet(event.detail === 0);
            }}
            onKeyDown={(event) => {
              if (!field.disabled && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                openSheet(true);
              }
            }}
            className="min-w-2 flex-1 truncate bg-transparent px-control-padding-inline text-left text-body-md text-content-placeholder outline-none disabled:cursor-not-allowed"
          >
            {value.length === 0 ? placeholder : null}
          </button>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-0 top-0 inline-flex h-control-height-default w-control-height-default items-center justify-center text-content-muted"
          >
            <Icon name="chevron-down" size="sm" />
          </span>
        </div>
        {name
          ? value.map((item) => (
              <input key={item} type="hidden" name={name} value={item} disabled={field.disabled} />
            ))
          : null}
        {required ? (
          <input
            tabIndex={-1}
            aria-hidden="true"
            required
            disabled={field.disabled}
            value={value.length > 0 ? value.join(',') : ''}
            onChange={() => {
              /* Controlled by MultiSelect picker state. */
            }}
            onInvalid={() => {
              requestAnimationFrame(() => mobileTriggerRef.current?.focus());
            }}
            className="pointer-events-none absolute inset-x-0 bottom-0 h-px w-full opacity-0"
          />
        ) : null}
        <PickerSheet
          open={mobileOpen}
          onOpenChange={(next) => {
            // Closing without pressing Done discards buffered draft changes.
            setMobileOpen(next);
            if (!next) {
              setFocusOptionOnOpen(false);
              setMobileQuery('');
            }
          }}
          focusOptionOnOpen={focusOptionOnOpen}
          title={title}
          closeLabel={labels.close ?? 'Close'}
          multiselectable
          search={{
            value: mobileQuery,
            onChange: (next) => {
              setMobileQuery(next);
              onInputChange?.(next);
            },
            placeholder: labels.searchPlaceholder ?? 'Search…',
          }}
          footer={
            <Button
              variant="primary"
              className="w-full"
              onClick={() => {
                onValueChange([...draftValue]);
                setMobileOpen(false);
                setMobileQuery('');
              }}
            >
              {labels.done ?? 'Done'}
            </Button>
          }
        >
          <MobileComboboxContext.Provider
            value={{
              mode: 'multiple',
              selectedValues: draftValue,
              onToggle: toggleDraft,
              query: mobileQuery,
              filterFn: defaultFilter,
            }}
          >
            {children}
            {!hasMatches ? (
              loading ? (
                <div
                  className="flex items-center gap-2 px-control-padding-compact py-2 text-body-sm text-content-muted"
                  role="status"
                >
                  <Spinner size="sm" />
                  {labels.loading}
                </div>
              ) : (
                <div
                  className="px-control-padding-compact py-2 text-body-sm text-content-muted"
                  role="status"
                >
                  {labels.noResults}
                </div>
              )
            ) : null}
          </MobileComboboxContext.Provider>
        </PickerSheet>
      </div>
    );
  }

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
      isRequired={Boolean(required && value.length === 0)}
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
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          <Icon name="close" size="sm" />
        </button>
      )}
    </span>
  );
}
