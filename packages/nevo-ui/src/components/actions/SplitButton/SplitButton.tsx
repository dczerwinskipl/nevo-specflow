import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../../../lib';
import { Icon, type IconGlyph } from '../../foundations/Icon';
import { Menu, MenuContent, MenuTrigger } from '../../overlays/Menu';
import {
  Button,
  buttonDefaults,
  buttonVariants,
  type ButtonLabelOverflow,
  type ButtonSize,
} from '../Button';

export type SplitButtonVariant = 'primary' | 'secondary';

export interface SplitButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  readonly children: ReactNode;
  readonly variant?: SplitButtonVariant;
  readonly size?: ButtonSize;
  readonly leadingIcon?: IconGlyph;
  readonly labelOverflow?: ButtonLabelOverflow;
  /**
   * Alternative actions rendered inside the attached dropdown menu (`MenuItem`, `MenuSeparator`).
   * When omitted or falsy, `SplitButton` renders a standard `Button`.
   */
  readonly menu?: ReactNode;
  /** Accessible name and tooltip for the dropdown trigger button. */
  readonly menuTriggerLabel: string;
  readonly menuDisabled?: boolean;
  readonly menuAlign?: 'start' | 'end';
}

/**
 * Primary action paired with an attached contextual menu of alternative variants.
 * Renders as a single atomic unit that does not split across flex-wrap lines, and falls back
 * to a plain `Button` when no alternatives (`menu`) are provided.
 */
export const SplitButton = forwardRef<HTMLButtonElement, SplitButtonProps>(function SplitButton(
  {
    children,
    className,
    disabled,
    labelOverflow = 'wrap',
    leadingIcon,
    menu,
    menuAlign = 'end',
    menuDisabled = false,
    menuTriggerLabel,
    size = buttonDefaults.size,
    type = 'button',
    variant = 'primary',
    ...props
  },
  ref,
) {
  if (!menu) {
    return (
      <Button
        ref={ref}
        className={className}
        disabled={disabled}
        labelOverflow={labelOverflow}
        leadingIcon={leadingIcon}
        size={size}
        type={type}
        variant={variant}
        {...props}
      >
        {children}
      </Button>
    );
  }

  return (
    <div
      className={cn('inline-flex max-w-full shrink-0 items-stretch', className)}
      data-split-button=""
    >
      <Button
        ref={ref}
        className="rounded-r-none border-r-0"
        disabled={disabled}
        labelOverflow={labelOverflow}
        leadingIcon={leadingIcon}
        size={size}
        type={type}
        variant={variant}
        {...props}
      >
        {children}
      </Button>
      <Menu modal={false}>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label={menuTriggerLabel}
            title={menuTriggerLabel}
            disabled={menuDisabled}
            className={cn(
              buttonVariants({ variant, size }),
              'shrink-0 rounded-l-none',
              size === 'sm' ? 'px-1.5' : 'px-2',
              variant === 'primary' ? 'border-l border-l-content-on-primary/25' : '',
            )}
          >
            <Icon name="chevron-down" size={size} aria-hidden="true" />
          </button>
        </MenuTrigger>
        <MenuContent
          align={menuAlign}
          sideOffset={6}
          collisionPadding={8}
          className="w-auto min-w-[12rem]"
        >
          {menu}
        </MenuContent>
      </Menu>
    </div>
  );
});
