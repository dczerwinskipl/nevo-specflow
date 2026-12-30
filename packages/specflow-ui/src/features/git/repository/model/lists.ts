import type { ListName } from '../address';

/** The first rows of a list too long for the page. */
export const SHOWN = 5;
/** "Show all" never stands for one or two rows. */
const HIDES_AT_LEAST = 3;

export const isFolded = (total: number): boolean => total >= SHOWN + HIDES_AT_LEAST;

/** Lists of the files of a comparison: their first entry is all of them together. */
export const isCompared = (list: ListName | undefined): list is 'branch' | 'pull' =>
  list === 'branch' || list === 'pull';

export const isCommitList = (
  list: ListName | undefined,
): list is 'unpushed' | 'origin' | 'incoming' | 'history' =>
  list === 'unpushed' || list === 'origin' || list === 'incoming' || list === 'history';
