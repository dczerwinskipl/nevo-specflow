import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  type DrawerSize,
} from '../../overlays/Drawer';
import { Icon } from '../../foundations/Icon';
import { IconButton } from '../../actions/IconButton';
import { TextInput } from '../TextInput';

/** Resolves a human-readable title for the mobile picker sheet from ARIA / placeholder context. */
export function useResolvedPickerTitle({
  title,
  ariaLabel,
  ariaLabelledBy,
  placeholder,
  fallback = 'Select',
}: {
  title?: string | undefined;
  ariaLabel?: string | undefined;
  ariaLabelledBy?: string | undefined;
  placeholder?: string | undefined;
  fallback?: string;
}): string {
  const [labelledByText, setLabelledByText] = useState<string>('');

  useEffect(() => {
    if (title || ariaLabel || !ariaLabelledBy || typeof document === 'undefined') {
      return;
    }

    const ids = ariaLabelledBy.split(/\s+/).filter(Boolean);
    const text = ids
      .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
      .filter(Boolean)
      .join(' ');
    setLabelledByText(text);
  }, [ariaLabel, ariaLabelledBy, title]);

  return (
    [title, ariaLabel, labelledByText, placeholder].find(
      (value): value is string => typeof value === 'string' && value.trim().length > 0,
    ) ?? fallback
  );
}

export interface PickerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  closeLabel?: string;
  size?: DrawerSize;
  /** Optional search box rendered in the header (never auto-focused on open). */
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string | undefined;
    clearLabel?: string;
  };
  /** Optional footer (e.g. Done button for MultiSelect). */
  footer?: ReactNode;
  /** Optional accessible role on the list container. */
  listRole?: 'listbox';
  multiselectable?: boolean;
  /** Focus the first/selected option when opened via keyboard (never opens on-screen keyboard). */
  focusOptionOnOpen?: boolean;
  children: ReactNode;
}

function getFocusableOptions(container: HTMLElement | null): HTMLElement[] {
  if (!container) {
    return [];
  }

  const enabled = Array.from(
    container.querySelectorAll<HTMLElement>(
      '[role="option"]:not(:disabled):not([aria-disabled="true"])',
    ),
  );
  if (enabled.length > 0) {
    return enabled;
  }

  return Array.from(container.querySelectorAll<HTMLElement>('[role="option"]'));
}

/**
 * Shared mobile Bottom Sheet (`Drawer side="bottom"`) for `Select`, `Combobox`, `OptionPicker`,
 * and `MultiSelect`. Content-sized up to `65dvh` (compact) or `calc(100dvh - 3rem)` (default),
 * lifted above the on-screen keyboard by `DrawerContent`'s `useKeyboardAvoidance`.
 */
export function PickerSheet({
  open,
  onOpenChange,
  title,
  closeLabel = 'Close',
  size = 'default',
  search,
  footer,
  listRole = 'listbox',
  multiselectable,
  focusOptionOnOpen = false,
  children,
}: PickerSheetProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !focusOptionOnOpen) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      const options = getFocusableOptions(listRef.current);
      if (options.length === 0) {
        return;
      }

      const target = options.find((el) => el.hasAttribute('data-selected')) ?? options[0];
      target?.focus();
    });

    return () => cancelAnimationFrame(frame);
  }, [focusOptionOnOpen, open]);

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const options = getFocusableOptions(listRef.current);
    if (options.length === 0) {
      return;
    }

    const currentIndex = options.indexOf(document.activeElement as HTMLElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % options.length;
      options[nextIndex]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (currentIndex <= 0 && searchInputRef.current) {
        searchInputRef.current.focus();

        return;
      }

      const prevIndex = currentIndex <= 0 ? options.length - 1 : currentIndex - 1;
      options[prevIndex]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      options[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      options[options.length - 1]?.focus();
    }
  };

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        side="bottom"
        size={size}
        showClose={false}
        onOpenAutoFocus={(event) => {
          // Never auto-focus the search input on open so the on-screen keyboard stays closed.
          event.preventDefault();
        }}
      >
        <DrawerHeader className="flex flex-col items-stretch justify-start gap-2.5 px-5 py-3">
          <div className="flex items-center justify-between gap-3">
            <DrawerTitle className="min-w-0 flex-1">{title}</DrawerTitle>
            <DrawerClose asChild>
              <IconButton
                icon="close"
                size="sm"
                variant="ghost"
                aria-label={closeLabel}
                className="-mr-1.5 shrink-0"
              />
            </DrawerClose>
          </div>
          {search ? (
            <div className="relative flex w-full items-center">
              <Icon
                name="search"
                size="sm"
                aria-hidden="true"
                className="pointer-events-none absolute left-3 text-content-muted"
              />
              <TextInput
                ref={searchInputRef}
                value={search.value}
                onChange={(event) => search.onChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    const options = getFocusableOptions(listRef.current);
                    if (options.length > 0) {
                      event.preventDefault();
                      options[0]?.focus();
                    }
                  } else if (event.key === 'ArrowUp') {
                    const options = getFocusableOptions(listRef.current);
                    if (options.length > 0) {
                      event.preventDefault();
                      options[options.length - 1]?.focus();
                    }
                  }
                }}
                placeholder={search.placeholder}
                aria-label={search.placeholder ?? title}
                className={search.value ? 'pl-9 pr-9' : 'pl-9'}
              />
              {search.value ? (
                <IconButton
                  icon="close"
                  size="sm"
                  variant="ghost"
                  aria-label={search.clearLabel ?? 'Clear'}
                  className="absolute right-1"
                  onClick={() => search.onChange('')}
                />
              ) : null}
            </div>
          ) : null}
        </DrawerHeader>
        <DrawerBody className="px-2 py-2">
          <div
            ref={listRef}
            role={listRole}
            aria-label={title}
            aria-multiselectable={multiselectable ?? undefined}
            className="grid gap-0.5"
            onKeyDown={handleListKeyDown}
          >
            {children}
          </div>
        </DrawerBody>
        {footer ? <DrawerFooter>{footer}</DrawerFooter> : null}
      </DrawerContent>
    </Drawer>
  );
}
