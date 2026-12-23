/** Create is a sequence of independent sections. Only each section owns its local split. */
export const createFormWidth = 'w-full max-w-288';
/** A section sequence, never a global pair of columns. */
export const createFormColumns = 'grid min-w-0 gap-8 sm:gap-10';
export const createFormColumn = '@container grid min-w-0 content-start gap-8 sm:gap-10';
/**
 * A section's local split: the decision on the left, what it causes on the right. Below the width
 * where both keep a readable measure it is one sequence.
 */
export const createSectionSplit =
  'grid min-w-0 items-start gap-6 @min-[56rem]:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]';
/**
 * Fields keep a readable measure where the form is clearly wider; otherwise they end on its edge,
 * never a few pixels before it.
 */
export const createControlWidth = 'w-full @min-[66rem]:max-w-240';
/**
 * A quiet (ghost) action at the form's edge: its padding and border hang outside, so its label, not
 * its invisible box, ends on the edge the fields and headings use.
 */
export const quietActionAtStart = '-ml-[calc(var(--spacing-control-padding-compact)+1px)]';
export const quietActionAtEnd = '-mr-[calc(var(--spacing-control-padding-compact)+1px)]';
