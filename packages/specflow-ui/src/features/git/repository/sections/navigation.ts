import type { ListName, Selection } from '../address';
import type { RowEntry } from './Row';

/** How the rows of the page lead to what they stand for. */
export interface PageNavigation {
  /** Marked in the page; absent where a row opens a screen of its own. */
  readonly selected: Selection | undefined;
  /** The list that stands in full next to the page. */
  readonly beside: ListName | undefined;
  readonly onShow: (next: Selection) => void;
  /** Changes may be opened; otherwise a row says what there is, and only the history opens. */
  readonly canView: boolean;
}

export const entryOf = (
  { selected, onShow, canView }: PageNavigation,
  to: Selection,
): RowEntry => ({
  selected: selected?.show === to.show && selected?.item === to.item,
  onOpen: canView || to.show === 'history' ? () => onShow(to) : undefined,
});
