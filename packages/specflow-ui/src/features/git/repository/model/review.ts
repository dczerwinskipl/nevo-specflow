import { message, type Message } from '../../../../i18n/message';
import type { MergeView } from '../../branch-update/statusView';
import { compareListOrder } from '../../changes/list/listModel';
import type { OpenMerge, PageFile } from './model';

/** A file of an open merge, as the page's address names it. */
export interface MergeFile {
  readonly show: 'conflict' | 'outside';
  readonly item: string;
}

/**
 * Where a file stands on its way into the merge commit. `open`: conflict markers are left. `choice`,
 * `left`: the owner keeps it as it is, or takes it in, or not yet. `staged`: only Git takes it out.
 * `ready`: it can be read as it will be committed. `reviewed`: it was.
 */
export type ReviewState = 'open' | 'choice' | 'left' | 'staged' | 'ready' | 'reviewed';

export interface ReviewFile extends MergeFile {
  readonly state: ReviewState;
}

type Merge = Pick<OpenMerge, 'conflicts' | 'outside'>;
type Answers = Pick<MergeView, 'accepted' | 'included' | 'reviewed'>;

/** Every file of the merge, in the order of its lists. */
export function reviewFiles(
  { conflicts, outside }: Merge,
  { accepted, included, reviewed }: Answers,
): readonly ReviewFile[] {
  const read = (path: string): ReviewState => (reviewed.has(path) ? 'reviewed' : 'ready');

  return [
    ...conflicts.map(({ path, state }): ReviewFile => ({
      show: 'conflict',
      item: path,
      state:
        state === 'open'
          ? 'open'
          : state === 'choice-required' && !accepted.has(path)
            ? 'choice'
            : read(path),
    })),
    ...outside.map(({ path, change }): ReviewFile => ({
      show: 'outside',
      item: path,
      state: change === 'staged' ? 'staged' : included.has(path) ? read(path) : 'left',
    })),
  ];
}

/** How the state of a file is shown. `waits`: for somebody; `done`: resolved or chosen, and not read yet. */
export interface FileMark {
  readonly icon: 'waits' | 'done' | 'reviewed';
  readonly label: Message;
}

/** `isResolved`: in its text, not by choosing one of the versions. */
export function markOf(state: ReviewState, isResolved: boolean): FileMark {
  switch (state) {
    case 'open':
      return { icon: 'waits', label: message('git.page.merge.state.open') };
    case 'choice':
    case 'left':
      return { icon: 'waits', label: message('git.page.merge.state.choice') };
    case 'staged':
      return { icon: 'waits', label: message('git.page.merge.state.staged') };
    case 'reviewed':
      // Green is only what the owner has seen.
      return { icon: 'reviewed', label: message('git.page.merge.state.reviewed') };
    case 'ready':
      return {
        icon: 'done',
        label: message(
          isResolved ? 'git.page.merge.state.resolved' : 'git.page.merge.state.chosen',
        ),
      };
  }
}

/** Of the files that the merge commit takes, how many were read. */
export function reviewProgress(files: readonly ReviewFile[]): {
  readonly done: number;
  readonly all: number;
} {
  return {
    done: files.filter(({ state }) => state === 'reviewed').length,
    all: files.filter(({ show, state }) => show === 'conflict' || state !== 'left').length,
  };
}

/**
 * The same of one of the lists of the merge, for the changes that show it: every file there is counted,
 * also one that is not taken in yet, so that the count is of the files on the screen.
 */
export function listProgress(
  files: readonly ReviewFile[],
  list: ReviewFile['show'],
): { readonly done: number; readonly all: number } {
  const inList = files.filter(({ show }) => show === list);

  return {
    done: inList.filter(({ state }) => state === 'reviewed').length,
    all: inList.length,
  };
}

export const isSameFile = (one: MergeFile | undefined, other: MergeFile | undefined): boolean =>
  one !== undefined && one.show === other?.show && one.item === other.item;

const WAITS: readonly ReviewState[] = ['ready', 'choice', 'left'];

/** What the changes know a file as: the records of SpecFlow stand after the others there. */
export type KindOf = (path: string) => PageFile['kind'];

/** As the changes show them, whatever order the page has: each list of the merge from top to bottom. */
function asShown(files: readonly ReviewFile[], kindOf: KindOf): readonly ReviewFile[] {
  const ordered = files
    .map((file) => ({ file, path: file.item, kind: kindOf(file.item) }))
    .sort(compareListOrder)
    .map(({ file }) => file);

  return (['conflict', 'outside'] as const).flatMap((show) =>
    ordered.filter((file) => file.show === show),
  );
}

/**
 * Where the button of the merge leads: to what its line asks for. A version is chosen first, then what
 * is outside the conflict is taken in, then the rest is read.
 */
export function firstToAnswer(
  answered: readonly ReviewFile[],
  kindOf: KindOf,
): MergeFile | undefined {
  const files = asShown(answered, kindOf);
  const first = (['choice', 'left', 'ready'] as const)
    .map((state) => files.find((file) => file.state === state))
    .find((file) => file !== undefined);

  return first && { show: first.show, item: first.item };
}

/** The next file down that waits for an answer: to the end, then from the beginning. */
export function nextToReview(
  answered: readonly ReviewFile[],
  kindOf: KindOf,
  after: MergeFile,
): MergeFile | undefined {
  const files = asShown(answered, kindOf);
  const at = files.findIndex((file) => isSameFile(file, after));
  const next = [...files.slice(at + 1), ...files.slice(0, at + 1)].find(
    (file) => WAITS.includes(file.state) && !isSameFile(file, after),
  );

  return next && { show: next.show, item: next.item };
}

/** What an open merge begins with: to resolve, to choose, then to read. */
export function firstOfMerge(files: readonly ReviewFile[]): MergeFile | undefined {
  const [first] = files;
  const next =
    (['open', 'choice', 'ready'] as const)
      .map((state) => files.find((file) => file.show === 'conflict' && file.state === state))
      .find((file) => file !== undefined) ??
    files.find(({ state }) => state === 'left' || state === 'ready') ??
    first;

  return next && { show: next.show, item: next.item };
}

/** In a list that is cut, what is still to be read stands before what was. */
export const unreadFirst = <File extends { readonly path: string }>(
  files: readonly File[],
  reviewed: ReadonlySet<string>,
): readonly File[] => [
  ...files.filter(({ path }) => !reviewed.has(path)),
  ...files.filter(({ path }) => reviewed.has(path)),
];
