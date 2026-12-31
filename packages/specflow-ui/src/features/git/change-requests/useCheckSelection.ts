import { useEffect, useEffectEvent, useState } from 'react';
import { useSecondaryNavigation, useWorkspaceCapabilities } from '@nevo/ui';
import type { CheckChoice } from './CheckList';
import { checkStack } from './checkStack';

/** Something over the page takes Escape for itself. */
const isCovered = () =>
  document.querySelector('[role="dialog"], [role="listbox"], [role="menu"]') !== null;

/**
 * The check whose details are open. Beside the page the address says it, so a link or a reload opens
 * the same; on a phone a row or an address opens a screen over the page, whose Back returns to it.
 */
export function useCheckSelection(
  of: { readonly specId: string; readonly number: number | undefined },
  inAddress: string | undefined,
  onSelect: (key: string | undefined) => void,
): { readonly choice: CheckChoice; readonly isSplit: boolean; readonly close: () => void } {
  const { supportsSplit: isSplit, measured } = useWorkspaceCapabilities();
  const stack = useSecondaryNavigation();
  const [answered, setAnswered] = useState<string>();
  const [above, setAbove] = useState<string>();
  const { specId, number } = of;

  const openAbove = (checkKey: string) => {
    if (number !== undefined) {
      setAbove(checkKey);
      void stack.open(checkStack, { specId, number, checkKey });
    }
  };

  const isToOpen =
    measured &&
    !isSplit &&
    number !== undefined &&
    inAddress !== undefined &&
    answered !== inAddress;
  const openAsked = useEffectEvent(() => {
    if (isToOpen) {
      setAnswered(inAddress);
      openAbove(inAddress);
    }
  });
  useEffect(() => openAsked(), [isToOpen]);

  // The workspace became wide enough for both: the page has its own pane.
  const moveBeside = useEffectEvent(() => {
    if (isSplit && above !== undefined && stack.isOpen) {
      void stack.close();
      onSelect(above);
    }

    setAbove(undefined);
  });
  useEffect(() => moveBeside(), [isSplit]);

  const close = () => {
    if (inAddress !== undefined) {
      // The row can be gone after a push: then the heading of the result.
      (
        document.querySelector<HTMLElement>('[data-check-key][aria-current]') ??
        document.querySelector<HTMLElement>('[data-repository-section="merge"] h2')
      )?.focus();
    }

    onSelect(undefined);
  };

  const isBeside = isSplit && inAddress !== undefined;
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !isCovered()) {
      close();
    }
  });
  useEffect(() => {
    if (!isBeside) {
      return undefined;
    }

    const listener = (event: KeyboardEvent) => onEscape(event);
    document.addEventListener('keydown', listener);

    return () => document.removeEventListener('keydown', listener);
  }, [isBeside]);

  return {
    isSplit,
    close,
    choice: {
      selected: isSplit ? inAddress : undefined,
      onPress: (key) => {
        if (!isSplit) {
          openAbove(key);
        } else if (key === inAddress) {
          close();
        } else {
          onSelect(key);
        }
      },
    },
  };
}
