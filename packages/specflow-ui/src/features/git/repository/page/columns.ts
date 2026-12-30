/** The page's column with all of its rows readable, and more where the changes have room enough. */
const COLUMN = 384;
const COLUMNS = [
  { from: 2032, width: 520 },
  { from: 1532, width: 460 },
] as const;
/** From here a list in full stands between the page and the changes, as wide as the page. */
const THREE_FROM = 2732;

/** How the page shares the width the workspace has for all of it, in px. */
export function columnsFor(availableWidth = 0): {
  readonly pageWidth: number;
  readonly hasRoomForList: boolean;
} {
  return {
    pageWidth: COLUMNS.find(({ from }) => availableWidth >= from)?.width ?? COLUMN,
    hasRoomForList: availableWidth >= THREE_FROM,
  };
}
