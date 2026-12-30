import type { CommitChangeStatus } from '@nevo/specflow-contracts/documents';
import type { ChangedFile } from '../api';
import { isLargeFile } from '../loading/patchNeed';
import { isNestedRepository } from './pathShortening';

/** Every card starts expanded up to this many non-record files (changes-viewer.md, "The list of file diffs")… */
export const INITIAL_EXPANDED_FILES = 50;
/** …and up to this many changed lines in them, large files left out. */
export const INITIAL_EXPANDED_LINES = 3000;

/** A changed file as a row says it, from any source: the counts where they were read. */
export interface RowFile {
  readonly path: string;
  /** `U`: a file of a merge that waits. */
  readonly status: CommitChangeStatus | 'U';
  readonly additions?: number;
  readonly deletions?: number;
  readonly uncounted?: boolean;
}

/** The viewer's list of a commit: its cards, then the SpecFlow records group. */
export interface ChangesListModel {
  /** Every non-record file, in tree order: one card each. */
  readonly code: readonly ChangedFile[];
  /** The SpecFlow records, in tree order: the group's cards. */
  readonly records: readonly ChangedFile[];
  /** The commit changed SpecFlow records only: the group starts open. */
  readonly onlyRecords: boolean;
}

const segmentsOf = (path: string) =>
  (isNestedRepository(path) ? path.slice(0, -1) : path).split('/');

/**
 * Tree order of two paths, as the picker groups them: depth first, the folders of a level before
 * its files, each by name.
 */
export function compareTreeOrder(left: string, right: string): number {
  const a = segmentsOf(left);
  const b = segmentsOf(right);
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const x = a[index] ?? '';
    const y = b[index] ?? '';
    if (x === y) {
      continue;
    }

    const xFolder = index < a.length - 1;
    const yFolder = index < b.length - 1;
    if (xFolder !== yFolder) {
      return xFolder ? -1 : 1;
    }

    return x.localeCompare(y);
  }

  return a.length - b.length;
}

interface ListedFile {
  readonly path: string;
  readonly kind?: string | undefined;
}

const isRecord = ({ kind }: ListedFile) => kind === 'specflow-record';

/** The order of the list from top to bottom: tree order, the SpecFlow records after everything else. */
export const compareListOrder = (left: ListedFile, right: ListedFile): number =>
  Number(isRecord(left)) - Number(isRecord(right)) || compareTreeOrder(left.path, right.path);

export function changesListModel(files: readonly ChangedFile[]): ChangesListModel {
  const ordered = [...files].sort(compareListOrder);
  const code = ordered.filter((file) => !isRecord(file));
  const records = ordered.filter(isRecord);

  return { code, records, onlyRecords: code.length === 0 && records.length > 0 };
}

/**
 * How the cards of a list start: all of them expanded, or only one, by its path. The SpecFlow
 * records start collapsed either way.
 */
export type CardsStart = 'expanded' | { readonly only: string };

/**
 * Decided for the first list that is shown: expanded up to {@link INITIAL_EXPANDED_FILES} files and
 * {@link INITIAL_EXPANDED_LINES} changed lines (large files, which show Load diff, do not count),
 * else its first file alone. A list read again keeps what was decided (`kept`), whatever its length
 * is now: the file being read must not collapse. The one file that started expanded passes that on
 * to the first file only when it left the list. `undefined`: a list without files.
 */
export function cardsStart(model: ChangesListModel, kept?: CardsStart): CardsStart | undefined {
  const [first] = model.code;
  if (!first) {
    return kept;
  }

  if (kept) {
    return kept === 'expanded' || model.code.some((file) => file.path === kept.only)
      ? kept
      : { only: first.path };
  }

  const lines = model.code
    .filter((file) => !isLargeFile(file))
    .reduce((sum, file) => sum + file.additions + file.deletions, 0);

  return model.code.length <= INITIAL_EXPANDED_FILES && lines <= INITIAL_EXPANDED_LINES
    ? 'expanded'
    : { only: first.path };
}

/** The expanded cards: what the owner chose for a card, else how the list started. */
export function expandedCards(
  model: ChangesListModel,
  start: CardsStart | undefined,
  toggles: ReadonlyMap<string, boolean>,
): ReadonlySet<string> {
  const expanded = new Set(
    start === 'expanded' ? model.code.map((file) => file.path) : start ? [start.only] : [],
  );
  for (const [path, on] of toggles) {
    if (on) {
      expanded.add(path);
    } else {
      expanded.delete(path);
    }
  }

  return expanded;
}
