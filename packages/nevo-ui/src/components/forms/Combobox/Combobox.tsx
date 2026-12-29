import {
  Children,
  Fragment,
  createContext,
  isValidElement,
  useContext,
  useMemo,
  useState,
  type AriaAttributes,
  type ReactNode,
  type Ref,
} from 'react';
import { Root as DismissableLayer } from '@radix-ui/react-dismissable-layer';
import {
  Button as AriaButton,
  ComboBox as AriaComboBox,
  ComboBoxStateContext,
  Header as AriaHeader,
  Input as AriaInput,
  ListBox as AriaListBox,
  ListBoxItem as AriaListBoxItem,
  ListBoxSection as AriaListBoxSection,
  Popover as AriaPopover,
  OverlayTriggerStateContext,
  type Key,
} from 'react-aria-components';
import { designSlot } from '@nevo/figma-capture/metadata';
import { floatingContentClassName } from '../../../design-system/floatingRecipes';
import { cn } from '../../../lib';
import { Spinner } from '../../feedback/Spinner';
import { Icon } from '../../foundations/Icon';
import { usePortalScope } from '../../foundations/Environment/usePortalScope';
import { Typography } from '../../foundations/Typography';
import { useFieldControl } from '../Field';
import { PickerSheet, useResolvedPickerTitle } from '../shared/PickerSheet';
import { usePickerPresentation, type PickerPresentation } from '../shared/usePickerPresentation';
import {
  dropdownOptionDescriptionClassName,
  optionItemClassName,
  dropdownOptionLabelClassName,
  optionMetaClassName,
  optionSelectionAccentClassName,
} from '../shared/optionRecipes';
import { isAriaInvalid } from '../shared/textControlState';
import { textInputControlClassName } from '../TextInput/TextInput';
import { defaultComboboxFilter } from './filterOptions';

export interface ComboboxLabels {
  /** Accessible name of the chevron button. */
  showOptions: string;
  /** Shown when the filter matches nothing. */
  noResults: string;
  /** Shown (with a spinner) while `loading` is true and no option is available yet. */
  loading: string;
  /** Accessible name of the mobile sheet close button. */
  close?: string;
  /** Placeholder shown inside the mobile search input. */
  searchPlaceholder?: string;
}

export const defaultComboboxLabels: ComboboxLabels = {
  showOptions: 'Show options',
  noResults: 'No results',
  loading: 'Loading',
  close: 'Close',
  searchPlaceholder: 'Search…',
};

export interface MobileComboboxContextValue {
  mode: 'single' | 'multiple';
  selectedValues: readonly string[];
  onToggle: (value: string) => void;
  query: string;
  filterFn: (textValue: string, query: string) => boolean;
}

export const MobileComboboxContext = createContext<MobileComboboxContextValue | null>(null);

function extractComboboxItems(children: ReactNode): { value: string; textValue: string }[] {
  const result: { value: string; textValue: string }[] = [];

  for (const child of Children.toArray(children)) {
    if (!isValidElement(child)) {
      continue;
    }

    const props = child.props as {
      value?: string;
      textValue?: string;
      children?: ReactNode;
    };
    if (child.type === ComboboxItem && props.value !== undefined) {
      result.push({
        value: props.value,
        textValue:
          props.textValue ?? (typeof props.children === 'string' ? props.children : props.value),
      });
    } else if (child.type === Fragment || props.children !== undefined) {
      result.push(...extractComboboxItems(props.children));
    }
  }

  return result;
}

export interface ComboboxProps {
  /** Selected option value (`ComboboxItem value`), or `null` for none. */
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (value: string | null) => void;
  placeholder?: string;
  invalid?: boolean;
  /** Use message only with a persistent visible error; invalid semantics and focus stay intact. */
  invalidAppearance?: 'border' | 'message';
  disabled?: boolean;
  /**
   * Local filter `(optionText, query) => boolean`. Default: Polish-safe case/diacritic-insensitive
   * "contains". Pass `false` when the options are already filtered by the owner (async lookup).
   */
  filter?: ((textValue: string, query: string) => boolean) | false;
  /** Async lookup: sets `aria-busy` and shows a spinner row while there are no options. */
  loading?: boolean;
  /** Controlled input text, for async lookup. */
  inputValue?: string;
  onInputChange?: (value: string) => void;
  /** Allow a value that is not one of the options. Default false. */
  allowsCustomValue?: boolean;
  /** `input` (default): open while typing, via the chevron or ArrowDown. `focus`: open on focus. */
  menuTrigger?: 'focus' | 'input' | 'manual';
  labels?: Partial<ComboboxLabels>;
  /** Accessible name when the Combobox is not inside a `Field` with a label. */
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: AriaAttributes['aria-invalid'];
  autoFocus?: boolean;
  /** Ref to the text input, for focus management without DOM queries. */
  inputRef?: Ref<HTMLInputElement>;
  presentation?: PickerPresentation;
  className?: string;
  id?: string;
  name?: string;
  children: ReactNode;
}

export function Combobox({
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  allowsCustomValue = false,
  autoFocus,
  children,
  className,
  defaultValue,
  disabled,
  filter,
  id,
  inputRef,
  inputValue,
  invalid = false,
  invalidAppearance = 'border',
  labels: labelOverrides,
  loading = false,
  menuTrigger = 'input',
  name,
  onInputChange,
  onValueChange,
  placeholder,
  presentation: requestedPresentation = 'auto',
  value,
}: ComboboxProps) {
  const presentation = usePickerPresentation(requestedPresentation);
  const labels = { ...defaultComboboxLabels, ...labelOverrides };
  const field = useFieldControl({
    ariaDescribedBy,
    ariaInvalid: invalid ? true : ariaInvalid,
    ariaLabelledBy,
    disabled,
    id,
  });
  const resolvedInvalid = isAriaInvalid(field.ariaInvalid);
  const defaultFilter = useMemo(
    () => (filter === false ? () => true : (filter ?? defaultComboboxFilter)),
    [filter],
  );
  const [uncontrolledValue, setUncontrolledValue] = useState<string | null>(defaultValue ?? null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [focusOptionOnOpen, setFocusOptionOnOpen] = useState(false);
  const [mobileQuery, setMobileQuery] = useState('');
  const currentValue = value !== undefined ? value : uncontrolledValue;
  const title = useResolvedPickerTitle({
    ariaLabel,
    ariaLabelledBy: field.ariaLabelledBy,
    placeholder,
    fallback: labels.showOptions,
  });

  if (presentation === 'mobile') {
    const items = extractComboboxItems(children);
    const selectedItem =
      currentValue !== null ? items.find((i) => i.value === currentValue) : undefined;
    const displayLabel = selectedItem?.textValue ?? (allowsCustomValue ? currentValue : undefined);
    const activeQuery = inputValue ?? mobileQuery;
    const hasMatches = items.some(
      (i) => activeQuery.trim() === '' || defaultFilter(i.textValue, activeQuery),
    );

    const handleQueryChange = (next: string) => {
      setMobileQuery(next);
      onInputChange?.(next);
    };

    const handleSelect = (nextValue: string) => {
      if (value === undefined) {
        setUncontrolledValue(nextValue);
      }

      onValueChange?.(nextValue);
      setMobileOpen(false);
      setMobileQuery('');
    };

    return (
      <>
        <div className={cn('relative flex w-full min-w-0 flex-col', className)}>
          <button
            ref={inputRef as Ref<HTMLButtonElement>}
            type="button"
            role="combobox"
            id={field.id}
            disabled={field.disabled}
            aria-label={ariaLabel}
            aria-labelledby={field.ariaLabelledBy}
            aria-describedby={field.ariaDescribedBy}
            aria-invalid={field.ariaInvalid}
            aria-expanded={mobileOpen}
            aria-haspopup="listbox"
            data-invalid-appearance={invalidAppearance}
            className={cn(
              textInputControlClassName,
              'flex items-center justify-between gap-2 pr-9 text-left',
              !displayLabel && 'text-content-placeholder',
            )}
            onClick={(event) => {
              if (!field.disabled) {
                setFocusOptionOnOpen(event.detail === 0);
                setMobileQuery(inputValue ?? '');
                setMobileOpen(true);
              }
            }}
            onKeyDown={(event) => {
              if (!field.disabled && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                setFocusOptionOnOpen(true);
                setMobileQuery(inputValue ?? '');
                setMobileOpen(true);
              }
            }}
            {...(field.insideField ? designSlot('Field', 'control') : {})}
          >
            <span className="min-w-0 flex-1 truncate">{displayLabel ?? placeholder}</span>
            <span className="pointer-events-none absolute inset-y-0 right-0 inline-flex w-control-height-default items-center justify-center text-content-muted">
              <Icon name="chevron-down" size="sm" />
            </span>
          </button>
        </div>
        <PickerSheet
          open={mobileOpen}
          onOpenChange={(next) => {
            setMobileOpen(next);
            if (!next) {
              setFocusOptionOnOpen(false);
              setMobileQuery('');
            }
          }}
          focusOptionOnOpen={focusOptionOnOpen}
          title={title}
          closeLabel={labels.close ?? 'Close'}
          search={{
            value: inputValue ?? mobileQuery,
            onChange: handleQueryChange,
            placeholder: labels.searchPlaceholder ?? 'Search…',
          }}
        >
          <MobileComboboxContext.Provider
            value={{
              mode: 'single',
              selectedValues: currentValue !== null ? [currentValue] : [],
              onToggle: handleSelect,
              query: inputValue ?? mobileQuery,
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
      </>
    );
  }

  return (
    <AriaComboBox
      allowsCustomValue={allowsCustomValue}
      allowsEmptyCollection
      aria-busy={loading || undefined}
      aria-describedby={field.ariaDescribedBy}
      aria-label={ariaLabel}
      aria-labelledby={field.ariaLabelledBy}
      className={cn('relative flex w-full min-w-0 flex-col', className)}
      defaultFilter={defaultFilter}
      {...(value !== undefined
        ? { selectedKey: value }
        : { defaultSelectedKey: defaultValue ?? null })}
      {...(inputValue !== undefined ? { inputValue } : {})}
      formValue="key"
      isDisabled={field.disabled}
      isInvalid={resolvedInvalid}
      menuTrigger={menuTrigger}
      name={name}
      onInputChange={onInputChange}
      onSelectionChange={(key: Key | null) => onValueChange?.(key === null ? null : String(key))}
    >
      <div className="relative w-full min-w-0">
        <ComboboxInput
          invalidAppearance={invalidAppearance}
          autoFocus={autoFocus}
          id={field.id}
          inputRef={inputRef}
          insideField={field.insideField}
          placeholder={placeholder}
        />
        <AriaButton
          aria-label={labels.showOptions}
          className="absolute inset-y-0 right-0 inline-flex w-control-height-default cursor-pointer items-center justify-center rounded-control text-content-muted outline-none hover:text-content-primary disabled:cursor-not-allowed"
        >
          <Icon name="chevron-down" size="sm" />
        </AriaButton>
      </div>
      <ComboboxPopover labels={labels} loading={loading}>
        {children}
      </ComboboxPopover>
    </AriaComboBox>
  );
}

/** The list of `Combobox` and `MultiSelect`. Internal: not exported from the package. */
export function ComboboxPopover({
  labels,
  loading,
  children,
}: {
  labels: ComboboxLabels;
  loading: boolean;
  children: ReactNode;
}) {
  const state = useContext(OverlayTriggerStateContext);
  const scope = usePortalScope<HTMLElement>(undefined, { open: state?.isOpen });

  return (
    <>
      {/* Register the React Aria portal with Radix too: it stays interactive inside a
          modal, and Escape belongs to this list before the enclosing Dialog. */}
      {scope.source}
      <DismissableLayer asChild>
        <AriaPopover
          isOpen={state ? state.isOpen && scope.ready : undefined}
          onOpenChange={(next) => state?.setOpen(next)}
          {...scope.attributes}
          ref={scope.ref}
          style={scope.style}
          className={cn(
            floatingContentClassName,
            'pointer-events-auto flex w-max max-w-[calc(100vw-1rem)] flex-col',
          )}
          containerPadding={8}
          offset={8}
          placement="bottom start"
        >
          <AriaListBox
            // The popover (`p-1`) sizes to its content; the list keeps it at least as wide as the input.
            className="scroll-area-viewport max-h-72 min-h-0 min-w-[calc(var(--trigger-width)-var(--spacing)*2)] flex-1 overflow-y-auto outline-none"
            renderEmptyState={() =>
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
            }
          >
            {toDesktopComboboxChildren(children)}
          </AriaListBox>
        </AriaPopover>
      </DismissableLayer>
    </>
  );
}

/**
 * The input also opens the list on click or tap (React Aria opens it only on typing, the chevron
 * and ArrowDown), so a touch user does not get a keyboard with no list.
 */
function ComboboxInput({
  invalidAppearance,
  autoFocus,
  id,
  inputRef,
  insideField,
  placeholder,
}: {
  invalidAppearance: 'border' | 'message';
  autoFocus: boolean | undefined;
  id: string | undefined;
  inputRef: Ref<HTMLInputElement> | undefined;
  insideField: boolean;
  placeholder: string | undefined;
}) {
  const state = useContext(ComboBoxStateContext);

  return (
    <AriaInput
      data-invalid-appearance={invalidAppearance}
      autoFocus={autoFocus}
      className={cn(textInputControlClassName, 'pr-9 text-ellipsis placeholder:text-ellipsis')}
      id={id}
      onClick={() => {
        if (state && !state.isOpen) {
          state.open(null, 'manual');
        }
      }}
      placeholder={placeholder}
      ref={inputRef}
      {...(insideField ? designSlot('Field', 'control') : {})}
    />
  );
}

/** An option of `Combobox` or `MultiSelect`. In a `MultiSelect` a chosen option has a check mark. */
export interface ComboboxItemProps {
  /** Stable option value reported by `onValueChange`. */
  value: string;
  /** Plain text used for the input, filtering and the accessible name. Defaults to string children. */
  textValue?: string;
  /** Secondary line under the label. Wraps; stays readable when the option is unavailable. */
  description?: ReactNode;
  /** Metadata below the label (text or Badge), before the reason. Never shown in the input. */
  meta?: ReactNode;
  /**
   * Not selectable; put the reason in `description`. v1 divergence from `SelectItem`:
   * the option is `aria-disabled` and skipped by arrow keys (react-aria ListBox cannot focus it).
   */
  unavailable?: boolean;
  className?: string;
  children: ReactNode;
}

export function ComboboxItem({
  children,
  className,
  description,
  meta,
  textValue,
  unavailable = false,
  value,
}: ComboboxItemProps) {
  const mobile = useContext(MobileComboboxContext);
  const hasDescription = description !== undefined && description !== null && description !== false;
  const hasMeta = meta !== undefined && meta !== null && meta !== false;
  const structured = hasDescription || hasMeta;
  const keepsReasonReadable = structured && unavailable;
  const resolvedTextValue = textValue ?? (typeof children === 'string' ? children : '');

  const [isFocused, setIsFocused] = useState(false);

  if (mobile) {
    if (mobile.query.trim() !== '' && !mobile.filterFn(resolvedTextValue, mobile.query)) {
      return null;
    }

    const isSelected = mobile.selectedValues.includes(value);

    return (
      <button
        type="button"
        role="option"
        tabIndex={-1}
        aria-selected={isSelected}
        aria-disabled={unavailable ? true : undefined}
        data-focused={isFocused ? '' : undefined}
        data-selected={isSelected ? '' : undefined}
        data-unavailable={unavailable ? '' : undefined}
        className={cn(
          optionItemClassName({ keepsReasonReadable, unavailable }),
          'min-h-target-touch w-full justify-center px-3 text-left focus:outline-solid focus:outline-1 focus:-outline-offset-1 focus:outline-focus-ring',
          isSelected && 'bg-surface-selected',
          mobile.mode === 'multiple' && 'pr-9',
          className,
        )}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        onClick={() => {
          if (!unavailable) {
            mobile.onToggle(value);
          }
        }}
      >
        <span className="flex w-full min-w-0 flex-col items-start gap-0.5">
          <span className={cn('flex w-full min-w-0', keepsReasonReadable && 'opacity-50')}>
            <span
              className={cn(
                dropdownOptionLabelClassName,
                hasDescription ? 'text-label-sm' : 'text-body-sm',
              )}
              data-combobox-item-part="label"
            >
              {children}
            </span>
          </span>
          {hasMeta ? (
            <span
              className={cn(optionMetaClassName, keepsReasonReadable && 'opacity-50')}
              data-combobox-item-part="meta"
            >
              {meta}
            </span>
          ) : null}
          {hasDescription ? (
            <span
              className={cn(dropdownOptionDescriptionClassName, 'text-body-sm')}
              data-combobox-item-part="description"
            >
              {description}
            </span>
          ) : null}
        </span>
        {isSelected && mobile.mode === 'multiple' ? (
          <span
            aria-hidden="true"
            className="absolute right-control-padding-compact top-2.5 flex h-[1lh] items-center text-body-sm text-action-primary"
          >
            <Icon name="check" size="sm" />
          </span>
        ) : null}
        {isSelected && mobile.mode !== 'multiple' ? (
          <span
            aria-hidden="true"
            className={optionSelectionAccentClassName}
            data-selection-accent=""
          />
        ) : null}
      </button>
    );
  }

  return (
    <AriaListBoxItem
      className={({ selectionMode }) =>
        cn(
          optionItemClassName({ keepsReasonReadable, unavailable }),
          selectionMode === 'multiple' && 'pr-9',
          className,
        )
      }
      data-unavailable={unavailable ? '' : undefined}
      id={value}
      isDisabled={unavailable}
      textValue={textValue ?? (typeof children === 'string' ? children : undefined)}
    >
      {({ isSelected, selectionMode }) => (
        <>
          <span className="flex w-full min-w-0 flex-col items-start gap-0.5">
            <span className={cn('flex w-full min-w-0', keepsReasonReadable && 'opacity-50')}>
              {/* A slotted label would remove the visible metadata/reason from the accessible name. */}
              <span
                className={cn(
                  dropdownOptionLabelClassName,
                  hasDescription ? 'text-label-sm' : 'text-body-sm',
                )}
                data-combobox-item-part="label"
              >
                {children}
              </span>
            </span>
            {hasMeta ? (
              <span
                className={cn(optionMetaClassName, keepsReasonReadable && 'opacity-50')}
                data-combobox-item-part="meta"
              >
                {meta}
              </span>
            ) : null}
            {hasDescription ? (
              <span
                className={cn(dropdownOptionDescriptionClassName, 'text-body-sm')}
                data-combobox-item-part="description"
              >
                {description}
              </span>
            ) : null}
          </span>
          {isSelected && selectionMode === 'multiple' ? (
            <span
              aria-hidden="true"
              className="absolute right-control-padding-compact top-1.5 flex h-[1lh] items-center text-body-sm text-action-primary"
            >
              <Icon name="check" size="sm" />
            </span>
          ) : null}
          {isSelected && selectionMode !== 'multiple' ? (
            <span
              aria-hidden="true"
              className={optionSelectionAccentClassName}
              data-selection-accent=""
            />
          ) : null}
        </>
      )}
    </AriaListBoxItem>
  );
}

function toDesktopComboboxChildren(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (isValidElement(child) && child.type === ComboboxGroup) {
      const { children: groupChildren } = child.props as ComboboxGroupProps;

      return groupChildren;
    }

    return child;
  });
}

export interface ComboboxGroupProps {
  label: ReactNode;
  /** On mobile, collapse this group by default until tapped or searched. */
  collapsible?: boolean;
  count?: number;
  children: ReactNode;
}

export function ComboboxGroup({ children, collapsible = false, count, label }: ComboboxGroupProps) {
  const mobile = useContext(MobileComboboxContext);
  const [expanded, setExpanded] = useState(false);

  if (mobile) {
    const items = extractComboboxItems(children);
    const isSearching = mobile.query.trim() !== '';
    const anyVisible = items.some(
      (i) => !isSearching || mobile.filterFn(i.textValue, mobile.query),
    );
    if (!anyVisible) {
      return null;
    }

    if (collapsible && !isSearching && !expanded) {
      return (
        <div role="group" className="mt-1 border-t border-divider pt-1">
          <button
            type="button"
            aria-expanded={false}
            className="flex min-h-target-touch w-full items-center justify-between rounded-control px-3 text-left text-body-sm font-medium text-content-secondary hover:bg-surface-hover"
            onClick={() => setExpanded(true)}
          >
            <span>
              {label}
              {count !== undefined ? ` (${count})` : null}
            </span>
            <Icon name="chevron-down" size="sm" className="text-content-muted" />
          </button>
        </div>
      );
    }

    return (
      <div role="group" className={collapsible ? 'mt-1 border-t border-divider pt-1' : undefined}>
        <Typography
          as="span"
          className="block px-3 pb-1 pt-2 text-content-muted"
          variant="section-label"
        >
          {label}
          {count !== undefined ? ` (${count})` : null}
        </Typography>
        {children}
      </div>
    );
  }

  return (
    <AriaListBoxSection>
      <AriaHeader>
        <Typography
          as="span"
          className="block px-3 pb-1 pt-2 text-content-muted"
          variant="section-label"
        >
          {label}
        </Typography>
      </AriaHeader>
      {children}
    </AriaListBoxSection>
  );
}
