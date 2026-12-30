import type { ListName, Selection } from '../address';
import type { PageFile } from '../model/model';
import type { Shown } from '../model/selection';
import type { PageNavigation } from '../sections/navigation';

/** A list in full, in the place of the sections or between them and the changes. */
export interface OpenList {
  readonly name: ListName;
  readonly isBeside: boolean;
  readonly item: string | undefined;
  readonly compared: readonly PageFile[] | undefined;
  readonly onShow: (next: Selection) => void;
  readonly onBack: () => void;
}

export interface RepositorySelection {
  readonly navigation: PageNavigation;
  readonly shown: Shown;
  readonly openKey: object;
  readonly list: OpenList | undefined;
  /** The list that was left by its way back: the reader stands again where it was opened. */
  readonly returnedFrom: ListName | undefined;
  /** The changes stand beside the page; otherwise they open over it. */
  readonly isSplit: boolean;
  readonly pageWidth: number;
}
