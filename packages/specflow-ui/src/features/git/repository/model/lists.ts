import type { ListName } from '../address';

/** The first rows of a list too long for the page. */
const SHOWN = 5;
/** With more than one such list, so that the sections after them stay near. */
const SHOWN_OF_MANY = 3;
/** "Show all" never stands for one or two rows. */
const HIDES_AT_LEAST = 3;

export const isFolded = (total: number): boolean => total >= SHOWN + HIDES_AT_LEAST;

/** How many rows of a folded list the page shows. */
export const shownRows = (totals: readonly number[]): number =>
  totals.filter(isFolded).length > 1 ? SHOWN_OF_MANY : SHOWN;

/** Lists of the files of a comparison: their first entry is all of them together. */
export const isCompared = (list: ListName | undefined): list is 'branch' | 'pull' =>
  list === 'branch' || list === 'pull';

export const isCommitList = (
  list: ListName | undefined,
): list is 'unpushed' | 'origin' | 'incoming' =>
  list === 'unpushed' || list === 'origin' || list === 'incoming';
