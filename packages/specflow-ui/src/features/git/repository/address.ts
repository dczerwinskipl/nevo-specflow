/** What the page shows beside its sections, as its address names it. */
export const SHOWS = [
  'uncommitted',
  'commit',
  'unpushed',
  'origin',
  'incoming',
  'conflict',
  'outside',
  'pull',
  'branch',
  'history',
] as const;
export type Show = (typeof SHOWS)[number];

/** The lists the page can show in full, each with a search. */
export const LISTS = [
  'uncommitted',
  'unpushed',
  'origin',
  'incoming',
  'conflict',
  'outside',
  'history',
] as const;
export type ListName = (typeof LISTS)[number];

export interface Selection {
  readonly show?: Show | undefined;
  /** The file's path, the commit's id, or the pull request's number. */
  readonly item?: string | undefined;
  /** A file of the commit or of the comparison. */
  readonly file?: string | undefined;
  readonly list?: ListName | undefined;
}

/** {@link Selection} as the router keeps it: it reads a number in an address as a number. */
export interface SelectionSearch {
  readonly show?: Show | undefined;
  readonly item?: string | number | undefined;
  readonly file?: string | undefined;
  readonly list?: ListName | undefined;
}

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== ''
    ? value
    : typeof value === 'number'
      ? String(value)
      : undefined;

/** `item` of {@link SHOWS} `branch`: the merged work that the integration branch no longer has. */
export const TAKEN_BACK = 'taken-back';

const COMPARED = ['pull', 'branch'] as const;

/** A value the page does not know is left out: the page then opens as without it. */
export function parseSelection(search: {
  readonly [name in keyof SelectionSearch]?: unknown;
}): Selection {
  // The files of a comparison had lists of their own once: such an address names its changes.
  const asked = search.show ?? COMPARED.find((one) => one === search.list);
  const show = SHOWS.find((one) => one === asked);
  const list = LISTS.find((one) => one === search.list);
  const named = show && textOf(search.item);
  // A pull request has a number, and nothing else names it.
  const item = show === 'pull' && !/^\d+$/.test(named ?? '') ? undefined : named;
  const file = show && textOf(search.file);

  return {
    ...(show ? { show } : {}),
    ...(item ? { item } : {}),
    ...(file ? { file } : {}),
    ...(list ? { list } : {}),
  };
}

/** The search of an address that leads to `selection`; every value it does not name is cleared. */
export function selectionSearch({ show, item, file, list }: Selection): SelectionSearch {
  return {
    show,
    // `item=80`, not `item="80"`.
    item: show === 'pull' && item !== undefined ? Number(item) : item,
    file,
    list,
  };
}

export const isSameSelection = (one: Selection, other: Selection): boolean =>
  one.show === other.show && one.item === other.item && one.file === other.file;
