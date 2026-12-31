import type { ListName, Selection } from '../address';
import type { RowEntry } from './Row';

/** How the rows of the page lead to what they stand for. */
export interface PageNavigation {
  /** The changes stand beside the page; without it the page is one column, and they open over it. */
  readonly isSplit: boolean;
  /** Marked in the page; absent where a row opens a screen of its own. */
  readonly selected: Selection | undefined;
  /** The list that stands in full next to the page. */
  readonly beside: ListName | undefined;
  /** The full list that the selected entry was chosen in, as far as the page knows. */
  readonly from: ListName | undefined;
  readonly onShow: (next: Selection) => void;
  /** Otherwise a row says what there is, and does not open. */
  readonly canOpen: (to: Selection) => boolean;
}

/** What opens a list in full from a dialog; `undefined`: this person may not see it. */
export const openerOf = ({ canOpen, onShow }: PageNavigation) =>
  canOpen({}) ? (list: ListName) => onShow({ list }) : undefined;

export const entryOf = (
  { selected, onShow, canOpen }: PageNavigation,
  to: Selection,
): RowEntry => ({
  selected: selected?.show === to.show && selected?.item === to.item,
  onOpen: canOpen(to) ? () => onShow(to) : undefined,
});
