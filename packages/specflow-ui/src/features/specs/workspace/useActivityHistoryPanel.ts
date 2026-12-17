import { useState } from 'react';
import { useSecondaryNavigation } from '@nevo/ui';
import { useHistoryPanelChoice } from '../SpecificationStateProvider';

/**
 * A history as the declarative Secondary of a Specification screen on split layouts: the
 * Overview's Activity history, the Repository's commit history.
 *
 * Once the user shows or hides it, that explicit choice (`choice`, a visit store entry) wins for
 * this Specification for the rest of the visit (in memory only): leaving the screen and coming back
 * keeps it, and no data update opens or closes it, so a history the user opened stays open while it
 * is empty.
 *
 * Without an explicit choice the panel is open by default only when the history has entries: an
 * empty history does not reserve the Secondary, so the Primary uses the space. That default is
 * taken once, when the screen first knows whether there are entries (`undefined` until then, for a
 * history read after the screen mounts), so a refresh or a first event never moves the panel.
 *
 * `toggle` is the one owner of the Primary header's history control. A contextual flow (a Task or
 * document preview) covers the history while it is shown, so the control then brings the history
 * forward instead of closing it.
 */
export function useHistoryPanel(
  [choice, setOpen]: readonly [boolean | undefined, (open: boolean) => void],
  hasEntries: boolean | undefined,
) {
  const { isOpen: flowVisible, close } = useSecondaryNavigation();
  const [defaultOpen, setDefaultOpen] = useState(hasEntries);
  if (defaultOpen === undefined && hasEntries !== undefined) {
    setDefaultOpen(hasEntries);
  }

  const open = choice ?? defaultOpen ?? false;
  const visible = open && !flowVisible;

  const toggle = async () => {
    if (visible) {
      setOpen(false);

      return;
    }

    if (flowVisible && !(await close())) {
      return; // the flow's leave guard kept it
    }

    setOpen(true);
  };

  return { open, setOpen, visible, toggle };
}

/** Activity history as the declarative Secondary of Specification Overview ({@link useHistoryPanel}). */
export function useActivityHistoryPanel(specId: string, hasEntries: boolean) {
  return useHistoryPanel(useHistoryPanelChoice(specId), hasEntries);
}
