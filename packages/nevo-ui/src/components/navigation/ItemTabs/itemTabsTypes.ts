import type { IconGlyph } from '../../foundations/Icon';

export interface ItemTab {
  /** Stable identity, unique within the strip. */
  id: string;
  /** Visible name. Middle-truncated when the tab is narrower than the name. */
  label: string;
  /** Full description (for example a path): tooltip and Opened menu rows. */
  description?: string;
  /** Leading glyph. Replaced by a spinner while loading and by a warning when missing. */
  icon?: IconGlyph;
  /** Shows the attention badge on the icon (left, always visible). */
  dirty?: boolean;
  state?: 'ready' | 'loading' | 'missing';
  /**
   * Whether this item offers a close affordance. Defaults to `true` when omitted. A `false` item
   * renders no close `x`, no Delete-key close, no middle-click close, and no "Close <label>" row
   * in the Opened menu; it otherwise looks and behaves exactly like a closable item.
   */
  closable?: boolean;
}

export interface ItemTabsLabels {
  /** Accessible name of the tablist. */
  tablist: string;
  /** Accessible name of the overflow trigger. */
  openedMenu: (count: number) => string;
  /** Heading of the Opened menu (the switcher's list of every item). */
  openedHeading: string;
  /** Accessible name of the strip's overflow trigger; `count` is the number of hidden tabs. */
  moreMenu: (count: number) => string;
  /** Heading of the overflow menu, which lists only the tabs the strip could not show. */
  moreHeading: string;
  /** Accessible name of one tab's close button. */
  close: (label: string) => string;
  /** Last line of every tab tooltip. */
  closeHint: string;
  /** Pointer-only close affordance title inside Opened menu rows. */
  menuClose: string;
  /**
   * Second line of an Opened menu row whose description is just its label (an item at the root,
   * for example `overview.md`), instead of repeating the name.
   */
  rootLocation: string;
  /** Visually hidden suffixes announced after the item name. */
  status: { loading: string; missing: string; dirty: string; current: string };
  /** Accessible name of the switcher button. */
  switcher: (info: { label: string; count: number; dirty: boolean }) => string;
  /** Switcher text when no item is active. */
  noItem: string;
  /** Heading of the bulk tab-management section in the Opened/More menu. */
  manageTabs: string;
  /** Context/menu action: close all other closable tabs. */
  closeOthers: string;
  /** Context menu action: close closable tabs to the left of the target tab. */
  closeLeft: string;
  /** Context menu action: close closable tabs to the right of the target tab. */
  closeRight: string;
  /** Context/menu action: close all saved (non-dirty) closable tabs. */
  closeSaved: string;
  /** Context/menu action: close all closable tabs. */
  closeAll: string;
  /** Accessible name of a tab's context menu. */
  tabActions: (label: string) => string;
}

export const defaultItemTabsLabels: ItemTabsLabels = {
  tablist: 'Opened items',
  openedMenu: (count) => `Opened items (${count})`,
  openedHeading: 'Opened items',
  moreMenu: (count) => `More opened items (${count})`,
  moreHeading: 'More opened items',
  close: (label) => `Close ${label}`,
  closeHint: 'Close: Delete or middle-click',
  menuClose: 'Close',
  rootLocation: 'Root folder',
  status: {
    loading: 'loading',
    missing: 'not found',
    dirty: 'unsaved changes',
    current: 'current',
  },
  switcher: ({ label, count, dirty }) =>
    `${label}${dirty ? ', unsaved changes' : ''}, ${count} opened`,
  noItem: 'No item',
  manageTabs: 'Manage tabs',
  closeOthers: 'Close Others',
  closeLeft: 'Close to the Left',
  closeRight: 'Close to the Right',
  closeSaved: 'Close Saved',
  closeAll: 'Close All',
  tabActions: (label) => `Actions for ${label}`,
};

type LabelOverrides = Partial<Omit<ItemTabsLabels, 'status'>> & {
  status?: Partial<ItemTabsLabels['status']>;
};

export function resolveLabels(overrides: LabelOverrides | undefined): ItemTabsLabels {
  return {
    ...defaultItemTabsLabels,
    ...overrides,
    status: { ...defaultItemTabsLabels.status, ...overrides?.status },
  };
}

/** Every applicable status, so a missing item with unsaved changes announces both. */
export function statusText(item: ItemTab, labels: ItemTabsLabels) {
  return [
    item.state === 'loading' ? labels.status.loading : null,
    item.state === 'missing' ? labels.status.missing : null,
    item.dirty ? labels.status.dirty : null,
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * Qualifying closable tab ids (in full strip order, including overflowed tabs) for bulk close
 * operations targeting `targetId`. Permanent tabs (`closable === false`) are always excluded.
 */
export function itemTabBulkCloseIds(items: readonly ItemTab[], targetId: string | null) {
  const index = targetId === null ? -1 : items.findIndex((item) => item.id === targetId);
  const closable = (item: ItemTab) => item.closable !== false;

  return {
    others:
      index >= 0
        ? items.filter((item) => item.id !== targetId && closable(item)).map((item) => item.id)
        : [],
    left:
      index > 0
        ? items
            .slice(0, index)
            .filter(closable)
            .map((item) => item.id)
        : [],
    right:
      index >= 0
        ? items
            .slice(index + 1)
            .filter(closable)
            .map((item) => item.id)
        : [],
    saved: items.filter((item) => closable(item) && !item.dirty).map((item) => item.id),
    all: items.filter(closable).map((item) => item.id),
  };
}
