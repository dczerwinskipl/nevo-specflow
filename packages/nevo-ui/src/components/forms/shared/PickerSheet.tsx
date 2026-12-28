import { useEffect, useState, type ReactNode } from 'react';
import {
  Drawer,
  DrawerBody,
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
  children: ReactNode;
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
  children,
}: PickerSheetProps) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        side="bottom"
        size={size}
        closeLabel={closeLabel}
        onOpenAutoFocus={(event) => {
          // Never auto-focus the search input on open so the on-screen keyboard stays closed.
          event.preventDefault();
        }}
      >
        <DrawerHeader className={search ? 'grid gap-3' : undefined}>
          <DrawerTitle>{title}</DrawerTitle>
          {search ? (
            <div className="relative flex items-center">
              <Icon
                name="search"
                size="sm"
                aria-hidden="true"
                className="pointer-events-none absolute left-3 text-content-muted"
              />
              <TextInput
                value={search.value}
                onChange={(event) => search.onChange(event.target.value)}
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
            role={listRole}
            aria-label={title}
            aria-multiselectable={multiselectable ?? undefined}
            className="grid gap-0.5"
          >
            {children}
          </div>
        </DrawerBody>
        {footer ? <DrawerFooter>{footer}</DrawerFooter> : null}
      </DrawerContent>
    </Drawer>
  );
}
