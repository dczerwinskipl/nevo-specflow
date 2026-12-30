import type { ChangedFile } from '../api';
import { isLargeFile } from '../loading/patchNeed';
import { isNestedRepository } from './pathShortening';

/** Every card starts expanded up to this many non-record files (changes-viewer.md, "The list of file diffs")… */
export const INITIAL_EXPANDED_FILES = 50;
/** …and up to this many changed lines in them, large files left out. */
export const INITIAL_EXPANDED_LINES = 3000;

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

export function changesListModel(files: readonly ChangedFile[]): ChangesListModel {
  const ordered = [...files].sort((left, right) => compareTreeOrder(left.path, right.path));
  const code = ordered.filter((file) => file.kind !== 'specflow-record');
  const records = ordered.filter((file) => file.kind === 'specflow-record');

  return { code, records, onlyRecords: code.length === 0 && records.length > 0 };
}

/**
 * The cards that start expanded: every non-record card while the commit has at
 * most 50 of them and 3 000 changed lines (a large file shows Load diff, not its lines, so it does
 * not count); above either only the first. The records' cards start collapsed.
 */
export function initialExpanded(model: ChangesListModel): ReadonlySet<string> {
  const lines = model.code
    .filter((file) => !isLargeFile(file))
    .reduce((sum, file) => sum + file.additions + file.deletions, 0);
  if (model.code.length <= INITIAL_EXPANDED_FILES && lines <= INITIAL_EXPANDED_LINES) {
    return new Set(model.code.map((file) => file.path));
  }

  return new Set(model.code.slice(0, 1).map((file) => file.path));
}

/**
 * The expanded cards: what the owner chose for a card, else how it starts. Only the choices are
 * kept, so a file that is new after a refresh starts as any other.
 */
export function expandedCards(
  model: ChangesListModel,
  toggles: ReadonlyMap<string, boolean>,
): ReadonlySet<string> {
  const expanded = new Set(initialExpanded(model));
  for (const [path, on] of toggles) {
    if (on) {
      expanded.add(path);
    } else {
      expanded.delete(path);
    }
  }

  return expanded;
}
