import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type KeyboardEvent,
} from 'react';
import { tv } from 'tailwind-variants/lite';
import { designSlot, useDesignMetadata } from '@nevo/figma-capture/metadata';
import { fastColorTransitionClassName } from '../../../design-system/interactionRecipes';
import { cn } from '../../../lib';
import {
  collectEnabledItemValues,
  findEnabledItems,
  resolveRovingIndex,
  resolveRovingTabStop,
  useControllableSelection,
} from '../../behaviors/rovingSelection';
import { Typography } from '../../foundations/Typography';

interface ControlledProps {
  value: string;
  defaultValue?: never;
  onValueChange: (value: string) => void;
}

interface UncontrolledProps {
  value?: never;
  defaultValue: string;
  onValueChange?: (value: string) => void;
}

/**
 * `row` (default): one row sized by its content, as always. `fit`: the full available width, one row
 * while every label fits on it at its natural size, otherwise two columns (2×2 for four items).
 */
export type SegmentedControlLayout = 'row' | 'fit';

export type SegmentedControlProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  'defaultValue' | 'onChange'
> & {
  layout?: SegmentedControlLayout;
} & (ControlledProps | UncontrolledProps);

interface SegmentedControlContextValue {
  selectedValue: string;
  select: (value: string) => void;
}

const SegmentedControlContext = createContext<SegmentedControlContextValue | null>(null);
const SegmentedControlTabStopContext = createContext<string | null | undefined>(undefined);
/** `fit` layout: labels keep their natural width, so the one-row width can be measured. */
const SegmentedControlFitContext = createContext(false);

const px = (value: string) => Number.parseFloat(value) || 0;

/**
 * The width one row needs: every label at its natural width plus its item's horizontal padding,
 * the gaps and the control's own padding. It depends only on the labels and the tokens, never on
 * the layout in use, so measuring in either layout gives the same answer: switching cannot make
 * the other layout's measurement disagree, and the control never oscillates.
 */
function oneRowWidth(root: HTMLElement) {
  const items = [...root.querySelectorAll<HTMLElement>('[data-segmented-control-value]')];
  const rootStyle = getComputedStyle(root);
  const gap = px(rootStyle.columnGap);
  const labels = items.reduce((sum, item) => {
    const style = getComputedStyle(item);
    const label = item.querySelector<HTMLElement>('[data-segmented-control-label]');

    return (
      sum +
      (label?.getBoundingClientRect().width ?? 0) +
      px(style.paddingLeft) +
      px(style.paddingRight) +
      px(style.borderLeftWidth) +
      px(style.borderRightWidth)
    );
  }, 0);

  return (
    labels +
    gap * Math.max(items.length - 1, 0) +
    px(rootStyle.paddingLeft) +
    px(rootStyle.paddingRight) +
    px(rootStyle.borderLeftWidth) +
    px(rootStyle.borderRightWidth)
  );
}

/**
 * Whether a `fit` control uses two columns: measured before paint (no flash of the wrong layout)
 * and again whenever the control's width or a label's size changes (a count, a font, a locale).
 */
function useFitColumns(layout: SegmentedControlLayout) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [columns, setColumns] = useState(false);
  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }

    // Sub-pixel rounding must not flip the result at the threshold.
    setColumns(oneRowWidth(root) > root.clientWidth + 0.5);
  }, []);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (layout !== 'fit' || !root) {
      return;
    }

    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(measure);
    observer.observe(root);
    root
      .querySelectorAll('[data-segmented-control-label]')
      .forEach((label) => observer.observe(label));

    return () => observer.disconnect();
  });

  return { rootRef, columns: layout === 'fit' && columns };
}

const segmentedControlItemVariants = tv({
  base: 'inline-flex min-w-0 flex-1 cursor-pointer items-center justify-center rounded-control px-control-padding-default py-2 text-center outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-50',
  variants: {
    selection: {
      default:
        'bg-transparent text-content-secondary hover:bg-surface-hover hover:text-content-primary',
      selected: 'bg-surface-selected text-content-primary shadow-sm',
    },
  },
  defaultVariants: {
    selection: 'default',
  },
});

function useSegmentedControlContext(part: string) {
  const context = useContext(SegmentedControlContext);
  if (!context) {
    throw new Error(`${part} must be rendered inside SegmentedControl.`);
  }

  return context;
}

export interface SegmentedControlItemProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'value'
> {
  value: string;
}

const SegmentedControlRoot = forwardRef<HTMLDivElement, SegmentedControlProps>(
  function SegmentedControlRoot(
    {
      'aria-label': ariaLabel,
      'aria-labelledby': ariaLabelledBy,
      children,
      className,
      defaultValue,
      onValueChange,
      value: controlledValue,
      layout = 'row',
      ...props
    },
    ref,
  ) {
    const { rootRef, columns } = useFitColumns(layout);
    const setRef = useCallback(
      (node: HTMLDivElement | null) => {
        rootRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      },
      [ref, rootRef],
    );
    const { selectedValue, select } = useControllableSelection({
      controlledValue,
      defaultValue,
      onValueChange,
    });
    const enabledValues = collectEnabledItemValues(children);
    const tabStopValue = resolveRovingTabStop(selectedValue, enabledValues);
    const context = useMemo(() => ({ selectedValue, select }), [selectedValue, select]);
    const capture = useDesignMetadata('SegmentedControl');

    return (
      <SegmentedControlContext.Provider value={context}>
        <SegmentedControlTabStopContext.Provider value={tabStopValue}>
          <SegmentedControlFitContext.Provider value={layout === 'fit'}>
            <div
              {...props}
              {...capture}
              ref={setRef}
              aria-label={ariaLabel}
              aria-labelledby={ariaLabelledBy}
              // Two columns read in rows; the arrow keys keep the one linear order either way.
              aria-orientation={columns ? undefined : 'horizontal'}
              className={cn(
                'inline-flex min-w-0 items-center gap-1 rounded-composite bg-surface-control p-1',
                layout === 'fit' && 'flex w-full',
                columns && 'grid grid-cols-2',
                className,
              )}
              data-segmented-control-layout={
                layout === 'fit' ? (columns ? 'columns' : 'row') : undefined
              }
              role="radiogroup"
            >
              {children}
            </div>
          </SegmentedControlFitContext.Provider>
        </SegmentedControlTabStopContext.Provider>
      </SegmentedControlContext.Provider>
    );
  },
);

export const SegmentedControlItem = forwardRef<HTMLButtonElement, SegmentedControlItemProps>(
  function SegmentedControlItem(
    {
      autoFocus,
      children,
      className,
      disabled = false,
      onClick,
      onKeyDown,
      type = 'button',
      value,
      ...props
    },
    ref,
  ) {
    const control = useSegmentedControlContext('SegmentedControl.Item');
    const tabStopValue = useContext(SegmentedControlTabStopContext);
    const fit = useContext(SegmentedControlFitContext);
    const selected = control.selectedValue === value;
    const tabbable = !disabled && (tabStopValue === undefined ? selected : tabStopValue === value);
    const selection = selected ? 'selected' : 'default';

    const capture = useDesignMetadata(
      'SegmentedControlItem',
      {
        selection,
        state: disabled ? 'disabled' : autoFocus ? 'focus' : 'default',
      },
      { key: value },
    );

    const handleClick: SegmentedControlItemProps['onClick'] = (event) => {
      onClick?.(event);
      if (!event.defaultPrevented && !disabled) {
        control.select(value);
      }
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
      onKeyDown?.(event);
      if (event.defaultPrevented) {
        return;
      }

      const enabledItems = findEnabledItems(
        event.currentTarget,
        '[role="radiogroup"]',
        '[role="radio"][data-segmented-control-value]',
      );
      const currentIndex = enabledItems.indexOf(event.currentTarget);
      const nextIndex = resolveRovingIndex(event.key, currentIndex, enabledItems.length, true);
      if (nextIndex === null) {
        return;
      }

      const nextItem = enabledItems[nextIndex];
      if (!nextItem) {
        return;
      }

      const nextValue = nextItem.dataset.segmentedControlValue;
      if (!nextValue) {
        return;
      }

      event.preventDefault();
      nextItem.focus();
      control.select(nextValue);
    };

    return (
      <button
        {...props}
        {...capture}
        ref={ref}
        aria-checked={selected}
        autoFocus={autoFocus}
        className={cn(
          segmentedControlItemVariants({ selection }),
          fastColorTransitionClassName,
          className,
        )}
        data-segmented-control-value={value}
        disabled={disabled}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        role="radio"
        tabIndex={tabbable ? 0 : -1}
        type={type}
      >
        <Typography
          {...designSlot('SegmentedControlItem', 'label')}
          variant="label-sm"
          className={fit ? 'whitespace-nowrap' : undefined}
          data-segmented-control-label=""
        >
          {children}
        </Typography>
      </button>
    );
  },
);

export const SegmentedControl = Object.assign(SegmentedControlRoot, {
  Item: SegmentedControlItem,
});
