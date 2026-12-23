import type { ReactNode, Ref } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  Button,
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  cn,
  type IconGlyph,
} from '@nevo/ui';

/**
 * A setting's line on a card: the menus and the facts beside them share one height and start edge.
 * Stacked, they are closer to each other than to the facts above, so they read as one block; the
 * button's own hit area reaches the touch target.
 */
const cardLineClassName =
  'min-h-7 px-1.5 py-0 group-data-[stacked=true]/settings:min-h-6 pointer-coarse:group-data-[stacked=true]/settings:min-h-8';

/** One value of an agent setting: a model, an effort or a work mode. */
export interface AgentSettingOption {
  readonly id: string;
  readonly title: string;
  /** A second line: what tells two equal titles apart, a warning, or why it cannot be chosen. */
  readonly description?: string | undefined;
  readonly disabled?: boolean | undefined;
}

export interface AgentSettingMenuProps {
  /** What the setting is called ("Model"): the menu's heading and, on a card, the trigger's label. */
  readonly label: string;
  /** The value the closed trigger shows. */
  readonly value: string;
  /** The trigger's accessible name: what it sets and the value. */
  readonly name: string;
  readonly options: readonly AgentSettingOption[];
  readonly selectedId: string;
  readonly onSelect: (id: string) => void;
  readonly disabled?: boolean;
  /**
   * `labelled`: on an agent card, "Model: Opus 5.5", wrapping when it must. `toolbar`: the
   * Composer's one-line toolbar, the value alone, cut at `maxWidth` (the full value in `title`).
   */
  readonly appearance?: 'labelled' | 'toolbar';
  readonly maxWidth?: string;
  /** `toolbar` on a phone: less padding beside the value, so three settings stay readable. */
  readonly dense?: boolean;
  /** `toolbar`: a short value (an effort) that the settings beside it give way to. */
  readonly keepWidth?: boolean;
  readonly align?: 'start' | 'end';
  readonly leadingIcon?: IconGlyph | undefined;
  readonly id?: string;
  readonly describedBy?: string | undefined;
  readonly triggerRef?: Ref<HTMLButtonElement> | undefined;
}

/**
 * The one control of an agent setting (Model, Effort, Work mode), wherever an agent is configured:
 * on the selected card of a start (`AgentSettings`) and in the Composer's toolbar. A quiet trigger
 * that shows the value, and a menu of its values without a search field; a long list scrolls inside
 * the menu. Which values exist, and what else a choice changes, stays with the caller.
 *
 * The trigger is not also wrapped in a `Tooltip`: two nested Radix `asChild` triggers swallow the
 * tap that opens the menu on touch devices.
 */
export function AgentSettingMenu({
  label,
  value,
  name,
  options,
  selectedId,
  onSelect,
  disabled = false,
  appearance = 'labelled',
  maxWidth,
  dense = false,
  keepWidth = false,
  align = 'start',
  leadingIcon,
  id,
  describedBy,
  triggerRef,
}: AgentSettingMenuProps) {
  const toolbar = appearance === 'toolbar';

  return (
    <Menu>
      <MenuTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          id={id}
          variant="ghost"
          size="sm"
          disabled={disabled}
          leadingIcon={leadingIcon}
          trailingIcon={ChevronDown}
          labelOverflow={toolbar ? 'truncate' : 'wrap'}
          className={toolbar ? undefined : cn('max-w-full', cardLineClassName)}
          // Inline, not a `max-w-*` class: `truncate` brings its own `max-w-full`, and `cn` does not
          // decide which of the two wins.
          style={{
            maxWidth,
            paddingInline: dense ? '0.25rem' : toolbar ? undefined : '0.375rem',
            ...(keepWidth ? { flexShrink: 0 } : {}),
          }}
          aria-label={name}
          aria-describedby={describedBy}
          title={value}
        >
          {toolbar ? value : <SettingText label={label} value={value} quiet={disabled} />}
        </Button>
      </MenuTrigger>
      <MenuContent align={align} aria-label={label} className="w-64">
        <MenuLabel>{label}</MenuLabel>
        <div className="max-h-[min(16rem,35dvh)] overflow-y-auto overscroll-contain">
          <MenuRadioGroup value={selectedId}>
            {options.map((option) => (
              <MenuRadioItem
                key={option.id}
                value={option.id}
                disabled={option.disabled}
                textValue={`${option.title} ${option.id}`}
                className="pointer-coarse:min-h-11"
                description={option.description}
                onSelect={() => onSelect(option.id)}
              >
                <span className="whitespace-normal wrap-anywhere">{option.title}</span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </div>
      </MenuContent>
    </Menu>
  );
}

/**
 * A setting nobody can change here (the Runtime decides it): the same words without a control, in
 * plain secondary text, so it does not read as one more menu.
 */
export function AgentSettingFact({
  label,
  value,
}: {
  readonly label: string;
  readonly value: ReactNode;
}) {
  return (
    <span
      data-agent-setting-fact=""
      // The menus beside it are bordered buttons: the same border keeps one start edge.
      className={cn(
        'inline-flex max-w-full items-center border border-transparent text-body-sm wrap-anywhere',
        cardLineClassName,
      )}
    >
      <SettingText label={label} value={value} quiet />
    </span>
  );
}

function SettingText({
  label,
  value,
  quiet = false,
}: {
  label: string;
  value: ReactNode;
  quiet?: boolean;
}) {
  return (
    <span
      data-agent-setting-text=""
      className="text-left group-data-[stacked=true]/settings:flex group-data-[stacked=true]/settings:gap-3"
    >
      <span
        data-agent-setting-label=""
        className="font-normal text-content-secondary group-data-[stacked=true]/settings:w-[var(--agent-setting-label-width)] group-data-[stacked=true]/settings:shrink-0"
      >
        {label}:
      </span>{' '}
      <span
        data-agent-setting-value=""
        className={cn('min-w-0', quiet ? 'text-content-secondary' : 'text-content-primary')}
      >
        {value}
      </span>
    </span>
  );
}
