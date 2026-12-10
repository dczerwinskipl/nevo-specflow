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
 * `row` (default): one row sized by its content, as always. `fit`: the full available width, in
 * segments of equal width: one row while the widest label fits its segment at its natural size,
 * otherwise two columns (2×2 for four items), otherwise one column. A label wider than the whole
 * control wraps inside its segment (one column only); labels are never truncated.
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
/**
 * How a `fit` control's labels behave: `nowrap` keeps each at its natural width (one row, two
 * columns); `wrap` lets a label wider than its one-column segment wrap inside it. `null`: `row`.
 */
type FitLabels = 'nowrap' | 'wrap' | null;
const SegmentedControlFitContext = createContext<FitLabels>(null);

/** The arrangements of a `fit` control, from the widest segments' need to the narrowest. */
type FitArrangement = 'row' | 'columns' | 'stack';

const px = (value: string) => Number.parseFloat(value) || 0;

/**
 * The natural width of a label: its text on one line, whatever the arrangement in use lets it do
 * (a `stack` label may be wrapped). Read with wrapping held off for the reading only, so the value
 * never depends on the arrangement it was measured in.
 */
function naturalLabelWidth(label: HTMLElement) {
  const previous = label.style.whiteSpace;
  label.style.whiteSpace = 'nowrap';
  const width = label.getBoundingClientRect().width;
  label.style.whiteSpace = previous;

  return width;
}

/**
 * The arrangement a `fit` control takes. Its segments have equal widths (`flex-1` in a row, equal
 * grid tracks in columns), so `k` segments side by side fit when the widest item (its label at its
 * natural width plus the item's padding and border) fits one of them:
 * `widest × k + gap × (k − 1) ≤ the control's content width`. The widest item depends only on the
 * labels and the tokens, never on the arrangement in use, so measuring in any arrangement gives the
 * same answer and the control never oscillates.
 */
function fitArrangement(root: HTMLElement): FitArrangement {
  const items = [...root.querySelectorAll<HTMLElement>('[data-segmented-control-value]')];
  const rootStyle = getComputedStyle(root);
  const gap = px(rootStyle.columnGap);
  const content = root.clientWidth - px(rootStyle.paddingLeft) - px(rootStyle.paddingRight);
  const widest = items.reduce((max, item) => {
    const style = getComputedStyle(item);
    const label = item.querySelector<HTMLElement>('[data-segmented-control-label]');
    const width =
      (label ? naturalLabelWidth(label) : 0) +
      px(style.paddingLeft) +
      px(style.paddingRight) +
      px(style.borderLeftWidth) +
      px(style.borderRightWidth);

    return Math.max(max, width);
  }, 0);
  // Sub-pixel rounding must not flip the result at a threshold.
  const fits = (segments: number) => widest * segments + gap * (segments - 1) <= content + 0.5;

  if (fits(Math.max(items.length, 1))) {
    return 'row';
  }

  return items.length > 2 && fits(2) ? 'columns' : 'stack';
}

/**
 * The arrangement of a `fit` control: measured before paint (no flash of the wrong one) and again
 * whenever the control's width or a label's size changes (a count, a font, a locale).
 */
function useFitArrangement(layout: SegmentedControlLayout) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [arrangement, setArrangement] = useState<FitArrangement>('row');
  const measure = useCallback(() => {
    const root = rootRef.current;
    if (root) {
      setArrangement(fitArrangement(root));
    }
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

  return { rootRef, arrangement: layout === 'fit' ? arrangement : undefined };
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
    const { rootRef, arrangement } = useFitArrangement(layout);
    const linear = arrangement === undefined || arrangement === 'row';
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
          <SegmentedControlFitContext.Provider
            value={arrangement === undefined ? null : arrangement === 'stack' ? 'wrap' : 'nowrap'}
          >
            <div
              {...props}
              {...capture}
              ref={setRef}
              aria-label={ariaLabel}
              aria-labelledby={ariaLabelledBy}
              // Columns read in rows; the arrow keys keep the one linear order in every arrangement.
              aria-orientation={linear ? 'horizontal' : undefined}
              className={cn(
                'inline-flex min-w-0 items-center gap-1 rounded-composite bg-surface-control p-1',
                layout === 'fit' && 'flex w-full',
                arrangement === 'columns' && 'grid grid-cols-2',
                arrangement === 'stack' && 'grid grid-cols-1',
                className,
              )}
              data-segmented-control-layout={arrangement}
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
          className={
            fit === 'nowrap' ? 'whitespace-nowrap' : fit === 'wrap' ? 'wrap-anywhere' : undefined
          }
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
