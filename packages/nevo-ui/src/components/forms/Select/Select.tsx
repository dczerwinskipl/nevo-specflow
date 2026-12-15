import * as SelectPrimitive from '@radix-ui/react-select';
import {
  createContext,
  forwardRef,
  useContext,
  useId,
  type ReactNode,
  type ComponentPropsWithoutRef,
  type ComponentRef,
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
import {
  dropdownOptionDescriptionClassName,
  optionItemClassName,
  dropdownOptionLabelClassName,
  optionMetaClassName,
  optionSelectionAccentClassName,
} from '../shared/optionRecipes';
import { isAriaInvalid } from '../shared/textControlState';

interface SelectContextValue {
  disabled: boolean;
  invalid: boolean;
}
const SelectContext = createContext<SelectContextValue>({ disabled: false, invalid: false });
const ScopedSelectRoot = withPortalOpenState(SelectPrimitive.Root);

export type SelectProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Root> & {
  invalid?: boolean;
};

export function Select({ disabled = false, invalid = false, ...props }: SelectProps) {
  const field = useFieldControl({
    ariaInvalid: invalid ? true : undefined,
    disabled,
  });
  const resolvedInvalid = isAriaInvalid(field.ariaInvalid);

  return (
    <SelectContext.Provider value={{ disabled: field.disabled, invalid: resolvedInvalid }}>
      <ScopedSelectRoot disabled={field.disabled} {...props} />
    </SelectContext.Provider>
  );
}

export const SelectGroup = SelectPrimitive.Group;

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
    autoFocus,
    children,
    className,
    disabled: disabledProp,
    id,
    invalidAppearance = 'border',
    ...props
  },
  ref,
) {
  const root = useContext(SelectContext);
  const field = useFieldControl({
    ariaDescribedBy,
    ariaInvalid: root.invalid ? true : ariaInvalid,
    disabled: disabledProp === true || root.disabled,
    id,
  });
  const invalid = isAriaInvalid(field.ariaInvalid);
  const state = field.disabled ? 'disabled' : invalid ? 'invalid' : autoFocus ? 'focus' : 'default';
  const capture = useDesignMetadata('Select', { state });

  return (
    <SelectPrimitive.Trigger
      ref={ref}
      aria-describedby={field.ariaDescribedBy}
      aria-invalid={field.ariaInvalid}
      data-invalid-appearance={invalidAppearance}
      autoFocus={autoFocus}
      className={cn(selectTriggerVariants({ state }), className)}
      disabled={field.disabled}
      id={field.id}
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
  function SelectValue({ className, ...props }, ref) {
    return (
      <SelectPrimitive.Value
        ref={ref}
        className={cn('min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap', className)}
        {...props}
        {...designSlot('Select', 'value')}
      />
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
  const scope = usePortalScope(ref);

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
      ...props
    },
    ref,
  ) {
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

    const label = (
      <SelectPrimitive.ItemText asChild>
        {/* `label-sm` (weight 600), not `body-sm` (weight 400), whenever a description sits
            underneath — `design-system.principles.information-hierarchy`'s own canonical table:
            "Field label -> label-sm ... not body-sm font-medium" / "Description -> body-sm,
            content-secondary". Both previously rendered at the same weight and a similar-enough
            `text-current`/`text-content-secondary` lightness in this theme to read as one
            undifferentiated block. A plain option with no description keeps `body-sm` unchanged —
            this only strengthens the pairing the hierarchy table is actually about. */}
        <Typography
          className={cn(selectItemLabelClassName, !structured && 'flex-1')}
          {...designSlot('SelectItem', 'label')}
          variant={hasDescription ? 'label-sm' : 'body-sm'}
        >
          {children}
        </Typography>
      </SelectPrimitive.ItemText>
    );

    return (
      <SelectPrimitive.Item
        ref={ref}
        aria-describedby={describedBy}
        {...(unavailable ? { 'aria-disabled': true } : {})}
        autoFocus={autoFocus}
        className={cn(selectItemClassName({ keepsReasonReadable, unavailable }), className)}
        data-unavailable={unavailable ? '' : undefined}
        disabled={disabled}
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
        {structured ? (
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
        )}
        <SelectPrimitive.ItemIndicator asChild>
          <span
            aria-hidden="true"
            className={optionSelectionAccentClassName}
            {...designSlot('SelectItem', 'indicator')}
          />
        </SelectPrimitive.ItemIndicator>
      </SelectPrimitive.Item>
    );
  },
);

export const SelectLabel = forwardRef<
  ComponentRef<typeof SelectPrimitive.Label>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(function SelectLabel({ children, className, ...props }, ref) {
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
  return (
    <SelectPrimitive.Separator
      ref={ref}
      className={cn(floatingSeparatorClassName, className)}
      {...props}
    />
  );
});
