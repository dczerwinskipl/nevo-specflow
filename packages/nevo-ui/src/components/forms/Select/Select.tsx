import * as SelectPrimitive from '@radix-ui/react-select';
import {
  Children,
  Fragment,
  createContext,
  forwardRef,
  isValidElement,
  useContext,
  useId,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { tv } from 'tailwind-variants/lite';
import { designSlot, useDesignMetadata } from '@nevo/figma-capture/metadata';
import {
  floatingContentClassName,
  floatingLabelClassName,
  floatingSeparatorClassName,
} from '../../../design-system/floatingRecipes';
import { cn } from '../../../lib';
import { Icon } from '../../foundations/Icon';
import { Typography } from '../../foundations/Typography';
import { usePortalScope } from '../../foundations/Environment/usePortalScope';
import { withPortalOpenState } from '../../foundations/Environment/portalOpenState';
import { useFieldControl } from '../Field';
import { PickerSheet, useResolvedPickerTitle } from '../shared/PickerSheet';
import { usePickerPresentation, type PickerPresentation } from '../shared/usePickerPresentation';
import {
  dropdownOptionDescriptionClassName,
  optionItemClassName,
  dropdownOptionLabelClassName,
  optionMetaClassName,
} from '../shared/optionRecipes';
import { isAriaInvalid } from '../shared/textControlState';

interface SelectContextValue {
  disabled: boolean;
  invalid: boolean;
}
const SelectContext = createContext<SelectContextValue>({ disabled: false, invalid: false });
const ScopedSelectRoot = withPortalOpenState(SelectPrimitive.Root);

interface MobileSelectContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  focusOptionOnOpen: boolean;
  setFocusOptionOnOpen: (focus: boolean) => void;
  value: string | undefined;
  onSelect: (value: string) => void;
  selectedLabel: ReactNode;
  ariaLabel: string | undefined;
  ariaLabelledBy: string | undefined;
  placeholder: string | undefined;
  required: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  setTriggerInfo: (info: {
    ariaLabel?: string | undefined;
    ariaLabelledBy?: string | undefined;
  }) => void;
  setPlaceholder: (placeholder: string | undefined) => void;
}
const MobileSelectContext = createContext<MobileSelectContextValue | null>(null);

function findSelectItemLabel(children: ReactNode, targetValue: string | undefined): ReactNode {
  if (targetValue === undefined) {
    return undefined;
  }

  for (const child of Children.toArray(children)) {
    if (!isValidElement(child)) {
      continue;
    }

    const props = child.props as { value?: string; children?: ReactNode };
    if (child.type === SelectItem && props.value === targetValue) {
      return props.children;
    }

    if (child.type === Fragment || props.children !== undefined) {
      const nested = findSelectItemLabel(props.children, targetValue);
      if (nested !== undefined) {
        return nested;
      }
    }
  }

  return undefined;
}

export type SelectProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Root> & {
  invalid?: boolean;
  presentation?: PickerPresentation;
};

export function Select({
  children,
  defaultOpen = false,
  defaultValue,
  disabled = false,
  invalid = false,
  onOpenChange,
  onValueChange,
  open: controlledOpen,
  presentation: requestedPresentation = 'auto',
  value: controlledValue,
  ...props
}: SelectProps) {
  const presentation = usePickerPresentation(requestedPresentation);
  const field = useFieldControl({
    ariaInvalid: invalid ? true : undefined,
    disabled,
  });
  const resolvedInvalid = isAriaInvalid(field.ariaInvalid);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const [uncontrolledValue, setUncontrolledValue] = useState(defaultValue);
  const [triggerInfo, setTriggerInfo] = useState<{
    ariaLabel?: string | undefined;
    ariaLabelledBy?: string | undefined;
  }>({});
  const [placeholder, setPlaceholder] = useState<string | undefined>(undefined);
  const [focusOptionOnOpen, setFocusOptionOnOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const open = controlledOpen ?? uncontrolledOpen;
  const currentValue = controlledValue ?? uncontrolledValue;
  const setOpen = (next: boolean) => {
    if (!next) {
      setFocusOptionOnOpen(false);
    }

    if (controlledOpen === undefined) {
      setUncontrolledOpen(next);
    }

    onOpenChange?.(next);
  };

  const onSelect = (nextValue: string) => {
    if (controlledValue === undefined) {
      setUncontrolledValue(nextValue);
    }

    onValueChange?.(nextValue);
    setOpen(false);
  };

  if (presentation === 'mobile') {
    const selectedLabel = findSelectItemLabel(children, currentValue);

    return (
      <SelectContext.Provider value={{ disabled: field.disabled, invalid: resolvedInvalid }}>
        <MobileSelectContext.Provider
          value={{
            open,
            setOpen,
            focusOptionOnOpen,
            setFocusOptionOnOpen,
            value: currentValue,
            onSelect,
            selectedLabel,
            ariaLabel: triggerInfo.ariaLabel,
            ariaLabelledBy: triggerInfo.ariaLabelledBy ?? field.ariaLabelledBy,
            placeholder,
            required: Boolean(props.required),
            triggerRef,
            setTriggerInfo,
            setPlaceholder,
          }}
        >
          {props.name || props.required ? (
            <div className="relative w-full min-w-0">
              {children}
              <input
                tabIndex={-1}
                aria-hidden="true"
                name={props.name}
                required={props.required}
                disabled={field.disabled}
                value={currentValue ?? ''}
                onChange={() => {
                  /* Controlled by Select picker state. */
                }}
                onInvalid={() => {
                  requestAnimationFrame(() => triggerRef.current?.focus());
                }}
                className="pointer-events-none absolute inset-x-0 bottom-0 h-px w-full opacity-0"
              />
            </div>
          ) : (
            children
          )}
        </MobileSelectContext.Provider>
      </SelectContext.Provider>
    );
  }

  return (
    <SelectContext.Provider value={{ disabled: field.disabled, invalid: resolvedInvalid }}>
      <ScopedSelectRoot
        defaultOpen={defaultOpen}
        disabled={field.disabled}
        onOpenChange={onOpenChange}
        onValueChange={(next) => {
          if (controlledValue === undefined) {
            setUncontrolledValue(next);
          }

          onValueChange?.(next);
        }}
        open={controlledOpen}
        {...(currentValue !== undefined ? { value: currentValue } : {})}
        {...props}
      >
        {children}
      </ScopedSelectRoot>
    </SelectContext.Provider>
  );
}

export const SelectGroup = forwardRef<
  ComponentRef<typeof SelectPrimitive.Group>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.Group>
>(function SelectGroup(props, ref) {
  const mobile = useContext(MobileSelectContext);
  if (mobile) {
    return <div ref={ref} role="group" {...props} />;
  }

  return <SelectPrimitive.Group ref={ref} {...props} />;
});

export const selectTriggerDefaults = { state: 'default' } as const;

export const selectTriggerVariants = tv({
  base: 'select-trigger inline-flex h-control-height-default w-full min-w-0 cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-control border border-solid bg-surface-field px-control-padding-default shadow-(--shadow-recessed) text-left text-body-md text-content-primary transition-colors data-[placeholder]:text-content-placeholder disabled:cursor-not-allowed [&>[data-design-slot=value]]:min-w-0 [&>[data-design-slot=value]]:flex-1 [&>[data-design-slot=value]]:overflow-hidden [&>[data-design-slot=value]]:text-ellipsis [&>[data-design-slot=value]]:whitespace-nowrap [&>[data-design-slot=value]>*]:block [&>[data-design-slot=value]>*]:overflow-hidden [&>[data-design-slot=value]>*]:text-ellipsis [&>[data-design-slot=value]>*]:whitespace-nowrap [&>[data-design-slot=value]_*]:whitespace-nowrap [&>[data-design-slot=value]_*]:text-ellipsis [&>[data-design-slot=value]_*]:overflow-hidden',
  variants: {
    state: {
      default: 'border-control-edge',
      focus: 'border-focus-ring',
      disabled: 'border-border-subtle bg-surface-subtle text-content-muted opacity-60',
      invalid: 'border-border-error',
    },
  },
  defaultVariants: selectTriggerDefaults,
});

export type SelectTriggerProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> & {
  /** Use message only with a persistent visible error; invalid semantics and focus stay intact. */
  invalidAppearance?: 'border' | 'message';
};

export const SelectTrigger = forwardRef<
  ComponentRef<typeof SelectPrimitive.Trigger>,
  SelectTriggerProps
>(function SelectTrigger(
  {
    'aria-describedby': ariaDescribedBy,
    'aria-invalid': ariaInvalid,
    'aria-label': ariaLabel,
    'aria-labelledby': ariaLabelledBy,
    autoFocus,
    children,
    className,
    disabled: disabledProp,
    id,
    invalidAppearance = 'border',
    onClick,
    onKeyDown,
    ...props
  },
  ref,
) {
  const root = useContext(SelectContext);
  const mobile = useContext(MobileSelectContext);
  const field = useFieldControl({
    ariaDescribedBy,
    ariaInvalid: root.invalid ? true : ariaInvalid,
    ariaLabelledBy,
    disabled: disabledProp === true || root.disabled,
    id,
  });
  const invalid = isAriaInvalid(field.ariaInvalid);
  const state = field.disabled ? 'disabled' : invalid ? 'invalid' : autoFocus ? 'focus' : 'default';
  const capture = useDesignMetadata('Select', { state });
  const lastTriggerInfo = useRef('');

  if (mobile) {
    const infoKey = `${ariaLabel ?? ''}|${field.ariaLabelledBy ?? ''}`;
    if (lastTriggerInfo.current !== infoKey) {
      lastTriggerInfo.current = infoKey;
      queueMicrotask(() =>
        mobile.setTriggerInfo({ ariaLabel, ariaLabelledBy: field.ariaLabelledBy }),
      );
    }

    const isPlaceholder = mobile.value === undefined || mobile.value === '';

    return (
      <button
        ref={(node) => {
          mobile.triggerRef.current = node;
          if (typeof ref === 'function') {
            ref(node);
          } else if (ref) {
            ref.current = node;
          }
        }}
        type="button"
        role="combobox"
        aria-describedby={field.ariaDescribedBy}
        aria-expanded={mobile.open}
        aria-haspopup="listbox"
        aria-invalid={field.ariaInvalid}
        aria-required={mobile.required || undefined}
        aria-label={ariaLabel}
        aria-labelledby={field.ariaLabelledBy}
        data-invalid-appearance={invalidAppearance}
        data-placeholder={isPlaceholder ? '' : undefined}
        autoFocus={autoFocus}
        className={cn(selectTriggerVariants({ state }), className)}
        disabled={field.disabled}
        id={field.id}
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented && !field.disabled) {
            mobile.setFocusOptionOnOpen(event.detail === 0);
            mobile.setOpen(true);
          }
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (
            !event.defaultPrevented &&
            !field.disabled &&
            (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === ' ')
          ) {
            event.preventDefault();
            mobile.setFocusOptionOnOpen(true);
            mobile.setOpen(true);
          }
        }}
        {...(field.insideField ? designSlot('Field', 'control') : {})}
        {...capture}
        {...props}
      >
        {children}
        <span
          className="inline-flex shrink-0 text-content-muted"
          {...designSlot('Select', 'trailingIcon')}
        >
          <Icon name="chevron-down" size="sm" />
        </span>
      </button>
    );
  }

  return (
    <SelectPrimitive.Trigger
      ref={ref}
      aria-describedby={field.ariaDescribedBy}
      aria-invalid={field.ariaInvalid}
      aria-label={ariaLabel}
      aria-labelledby={field.ariaLabelledBy}
      data-invalid-appearance={invalidAppearance}
      autoFocus={autoFocus}
      className={cn(selectTriggerVariants({ state }), className)}
      disabled={field.disabled}
      id={field.id}
      onClick={onClick}
      {...props}
      {...(field.insideField ? designSlot('Field', 'control') : {})}
      {...capture}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <span
          className="inline-flex shrink-0 text-content-muted"
          {...designSlot('Select', 'trailingIcon')}
        >
          <Icon name="chevron-down" size="sm" />
        </span>
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
});

export type SelectValueProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Value>;

export const SelectValue = forwardRef<ComponentRef<typeof SelectPrimitive.Value>, SelectValueProps>(
  function SelectValue({ children, className, placeholder, ...props }, ref) {
    const mobile = useContext(MobileSelectContext);
    const lastPlaceholder = useRef<string | undefined>(undefined);

    if (mobile) {
      const placeholderText = typeof placeholder === 'string' ? placeholder : undefined;
      if (lastPlaceholder.current !== placeholderText) {
        lastPlaceholder.current = placeholderText;
        queueMicrotask(() => mobile.setPlaceholder(placeholderText));
      }

      const hasValue = mobile.value !== undefined && mobile.value !== '';

      return (
        <span
          ref={ref}
          className={cn(
            'min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap',
            className,
          )}
          {...designSlot('Select', 'value')}
        >
          {hasValue ? (children ?? mobile.selectedLabel ?? mobile.value) : placeholder}
        </span>
      );
    }

    return (
      <SelectPrimitive.Value
        ref={ref}
        className={cn('min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap', className)}
        placeholder={placeholder}
        {...props}
        {...designSlot('Select', 'value')}
      >
        {children}
      </SelectPrimitive.Value>
    );
  },
);

export type SelectContentProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Content> & {
  container?: HTMLElement | null;
};

export const SelectContent = forwardRef<
  ComponentRef<typeof SelectPrimitive.Content>,
  SelectContentProps
>(function SelectContent(
  {
    align = 'start',
    children,
    className,
    container,
    position = 'popper',
    sideOffset = 8,
    style,
    ...props
  },
  ref,
) {
  const mobile = useContext(MobileSelectContext);
  const scope = usePortalScope(ref);
  const title = useResolvedPickerTitle({
    ariaLabel: mobile?.ariaLabel,
    ariaLabelledBy: mobile?.ariaLabelledBy,
    placeholder: mobile?.placeholder,
  });

  if (mobile) {
    return (
      <PickerSheet
        open={mobile.open}
        onOpenChange={mobile.setOpen}
        size="compact"
        title={title}
        focusOptionOnOpen={mobile.focusOptionOnOpen}
      >
        {children}
      </PickerSheet>
    );
  }

  return (
    <>
      {scope.source}
      {scope.ready && (
        <SelectPrimitive.Portal container={container}>
          <SelectPrimitive.Content
            {...scope.attributes}
            ref={scope.ref}
            align={align}
            className={cn(
              'select-content w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-2rem)]',
              floatingContentClassName,
              className,
            )}
            position={position}
            sideOffset={sideOffset}
            style={{ ...scope.style, ...style }}
            {...props}
          >
            <SelectPrimitive.Viewport className="max-h-72 p-0">{children}</SelectPrimitive.Viewport>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      )}
    </>
  );
});

export type SelectItemProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Item> & {
  /** Secondary line under the label. Wraps, stays readable when the item is disabled/unavailable. */
  description?: ReactNode;
  /** Metadata below the label (text or Badge), before the reason. Never shown in the trigger value. */
  meta?: ReactNode;
  /**
   * Keeps the item reachable (focus, arrow keys, screen readers) but blocks selection.
   * Radix removes natively `disabled` items from keyboard navigation, so use this together
   * with `description` when the user must be able to reach and read the reason.
   */
  unavailable?: boolean;
};

const selectItemLabelClassName = dropdownOptionLabelClassName;

/** Root class contract for an item; shared with `Combobox` through `optionRecipes`. */
export const selectItemClassName = optionItemClassName;

export const SelectItem = forwardRef<ComponentRef<typeof SelectPrimitive.Item>, SelectItemProps>(
  function SelectItem(
    {
      autoFocus,
      children,
      className,
      description,
      disabled,
      meta,
      onClick,
      onKeyDown,
      onPointerUp,
      unavailable = false,
      value,
      ...props
    },
    ref,
  ) {
    const mobile = useContext(MobileSelectContext);
    const baseId = useId();
    const descriptionId = `${baseId}-description`;
    const metaId = `${baseId}-meta`;
    const hasDescription =
      description !== undefined && description !== null && description !== false;
    const hasMeta = meta !== undefined && meta !== null && meta !== false;
    const structured = hasDescription || hasMeta;
    const blocked = disabled === true || unavailable;
    const keepsReasonReadable = structured && blocked;
    const capture = useDesignMetadata('SelectItem', {
      state: blocked ? 'disabled' : autoFocus ? 'highlighted' : 'default',
    });
    const describedBy =
      [hasMeta ? metaId : null, hasDescription ? descriptionId : null].filter(Boolean).join(' ') ||
      undefined;
    const block = (event: { preventDefault: () => void }) => event.preventDefault();

    const label = mobile ? (
      <Typography
        className={selectItemLabelClassName}
        {...designSlot('SelectItem', 'label')}
        variant={hasDescription ? 'label-sm' : 'body-sm'}
      >
        {children}
      </Typography>
    ) : (
      <SelectPrimitive.ItemText asChild>
        <Typography
          className={cn(selectItemLabelClassName, !structured && 'flex-1')}
          {...designSlot('SelectItem', 'label')}
          variant={hasDescription ? 'label-sm' : 'body-sm'}
        >
          {children}
        </Typography>
      </SelectPrimitive.ItemText>
    );

    const content = structured ? (
      <span className="flex w-full min-w-0 flex-col items-start gap-0.5">
        <span className={cn('flex w-full min-w-0', keepsReasonReadable && 'opacity-50')}>
          {label}
        </span>
        {hasMeta ? (
          <span
            className={cn(optionMetaClassName, keepsReasonReadable && 'opacity-50')}
            id={metaId}
            data-select-item-part="meta"
          >
            {meta}
          </span>
        ) : null}
        {hasDescription ? (
          <Typography
            className={dropdownOptionDescriptionClassName}
            id={descriptionId}
            data-select-item-part="description"
            variant="body-sm"
          >
            {description}
          </Typography>
        ) : null}
      </span>
    ) : (
      label
    );

    const [isFocused, setIsFocused] = useState(false);

    if (mobile) {
      const selected = mobile.value === value;

      return (
        <button
          ref={ref as React.Ref<HTMLButtonElement>}
          type="button"
          role="option"
          tabIndex={-1}
          aria-selected={selected}
          aria-describedby={describedBy}
          aria-disabled={blocked ? true : undefined}
          data-highlighted={isFocused ? '' : undefined}
          data-selected={selected ? '' : undefined}
          data-state={selected ? 'checked' : 'unchecked'}
          data-unavailable={unavailable ? '' : undefined}
          disabled={disabled}
          className={cn(
            selectItemClassName({ keepsReasonReadable, unavailable }),
            'min-h-target-touch w-full justify-center pl-3 pr-9 text-left focus:outline-solid focus:outline-1 focus:-outline-offset-1 focus:outline-focus-ring',
            selected && 'bg-surface-selected',
            className,
          )}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          onClick={() => {
            if (!blocked) {
              mobile.onSelect(value);
            }
          }}
          {...capture}
        >
          {content}
          {selected ? (
            <span
              aria-hidden="true"
              className={cn(
                'absolute right-3 flex items-center text-action-primary',
                hasDescription ? 'top-2.5 h-[1lh]' : 'top-1/2 -translate-y-1/2',
              )}
              {...designSlot('SelectItem', 'indicator')}
            >
              <Icon name="check" size="sm" />
            </span>
          ) : null}
        </button>
      );
    }

    return (
      <SelectPrimitive.Item
        ref={ref}
        aria-describedby={describedBy}
        {...(unavailable ? { 'aria-disabled': true } : {})}
        autoFocus={autoFocus}
        className={cn(selectItemClassName({ keepsReasonReadable, unavailable }), className)}
        data-unavailable={unavailable ? '' : undefined}
        disabled={disabled}
        value={value}
        onClick={(event) => {
          onClick?.(event);
          if (unavailable) {
            block(event);
          }
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (unavailable && (event.key === 'Enter' || event.key === ' ')) {
            block(event);
          }
        }}
        onPointerUp={(event) => {
          onPointerUp?.(event);
          if (unavailable) {
            block(event);
          }
        }}
        {...props}
        {...capture}
      >
        {content}
        <SelectPrimitive.ItemIndicator asChild>
          <span
            aria-hidden="true"
            className={cn(
              'absolute right-2.5 flex items-center text-action-primary',
              hasDescription ? 'top-1.5 h-[1lh]' : 'top-1/2 -translate-y-1/2',
            )}
            {...designSlot('SelectItem', 'indicator')}
          >
            <Icon name="check" size="sm" />
          </span>
        </SelectPrimitive.ItemIndicator>
      </SelectPrimitive.Item>
    );
  },
);

export const SelectLabel = forwardRef<
  ComponentRef<typeof SelectPrimitive.Label>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(function SelectLabel({ children, className, ...props }, ref) {
  const mobile = useContext(MobileSelectContext);
  if (mobile) {
    return (
      <div ref={ref} className={cn(floatingLabelClassName, className)} {...props}>
        <Typography as="span" className="text-inherit" variant="section-label">
          {children}
        </Typography>
      </div>
    );
  }

  return (
    <SelectPrimitive.Label ref={ref} className={cn(floatingLabelClassName, className)} {...props}>
      <Typography as="span" className="text-inherit" variant="section-label">
        {children}
      </Typography>
    </SelectPrimitive.Label>
  );
});

export const SelectSeparator = forwardRef<
  ComponentRef<typeof SelectPrimitive.Separator>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(function SelectSeparator({ className, ...props }, ref) {
  const mobile = useContext(MobileSelectContext);
  if (mobile) {
    return (
      <div
        ref={ref}
        className={cn(floatingSeparatorClassName, className)}
        role="separator"
        {...props}
      />
    );
  }

  return (
    <SelectPrimitive.Separator
      ref={ref}
      className={cn(floatingSeparatorClassName, className)}
      {...props}
    />
  );
});
