/** A row's one link, stretched over the whole row. */
export const rowLinkClassName =
  'text-left outline-none after:absolute after:inset-0 after:rounded-control focus-visible:after:outline-2 focus-visible:after:outline-focus-ring';

/** The hover surface reaches past the row, its divider does not. */
export const rowHoverClassName =
  'before:absolute before:-inset-x-2 before:inset-y-0 before:-z-1 before:rounded-control hover:before:bg-surface-hover isolate';
