import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import type { ChangesStackParams } from '../../changes/changesStack';
import type { ChangesIdentity, ConflictChangesIdentity } from '../../changes/identity/identity';
import type { ChangesSource } from '../../changes/source';
import type { BranchCommit } from '../../branch-update/api';
import type { ConflictFile } from '../../branch-update/statusView';
import { TAKEN_BACK, type ListName, type Selection } from '../address';
import { branchState } from './integration';
import { isCommitList, isFolded } from './lists';
import {
  canOpen,
  isUntouched,
  currentPullOf,
  isWhole,
  openPullOf,
  type Commits,
  type PageFile,
  type RepositoryModel,
} from './model';
import { whatHappened } from './merge';
import { isOfOtherCommit } from './pulls';
import type { MergeFile } from './review';
import { baseOfCommits } from './ranges';

/** Titles the viewer has no identity of its own for, in the reader's language. */
export interface SelectionTexts {
  readonly unpushed: string;
  readonly origin: string;
  /** A commit's author and time, as its row says them. */
  readonly commitDetail: (commit: BranchCommit) => string;
}

export type ReadApart = 'reading' | 'missing' | 'failed';

/** What is read apart from the page's model, only when a selection asks for it. */
export interface SelectionReads {
  /** The first reads of the page that are not there yet. */
  readonly unread: ReadonlySet<'files' | 'branch' | 'pulls' | 'comparison'>;
  /** The chosen commit when no list of the page has it: `missing` when the branch does not either. */
  readonly commit?: BranchCommit | ReadApart | undefined;
  /** Where a list longer than its first commits begins. */
  readonly base?: { readonly sha: string } | ReadApart | undefined;
  readonly texts: SelectionTexts;
}

/** What stands beside the page. */
export type Shown =
  | { readonly kind: 'loading' }
  /** Nothing was changed yet. */
  | { readonly kind: 'nothing' }
  | { readonly kind: 'history' }
  /**
   * The commits of a pull request are not in this repository. `allIn`: the integration branch that has
   * all of the work already, so the pull request brings nothing.
   */
  | { readonly kind: 'pull-unreadable'; readonly url: string; readonly allIn?: string }
  /** Changes that this person may not see; `worktree`: only those of uncommitted files. */
  | { readonly kind: 'no-right'; readonly what: 'repository' | 'worktree' }
  /** What the address asks for is not there any more; `conflict`, `outside`: a file of a merge. */
  | {
      readonly kind: 'gone';
      readonly what: 'commit' | 'file' | 'files' | 'conflict' | 'outside' | 'pull' | 'changes';
    }
  /** It could not be read: it can be there. */
  | { readonly kind: 'unread'; readonly what: 'commit' | 'files' | 'pull' | 'changes' }
  | { readonly kind: 'changes'; readonly params: ChangesStackParams };

const LOADING: Shown = { kind: 'loading' };
const gone = (what: Extract<Shown, { kind: 'gone' }>['what']): Shown => ({ kind: 'gone', what });

const unreadable = (what: Extract<Shown, { kind: 'unread' }>['what']): Shown => ({
  kind: 'unread',
  what,
});

const lists = (model: RepositoryModel) => [
  model.unpushed,
  model.origin,
  model.incoming,
  model.history,
];

export const knownCommit = (
  model: RepositoryModel,
  sha: string | undefined,
): BranchCommit | undefined =>
  lists(model)
    .flatMap(({ first }) => first)
    .find((commit) => commit.sha === sha);

type OnDisk = Pick<RepositoryModel, 'files' | 'held'>;

/** Everything on the disk that no commit has, also while a merge waits. */
export const uncommitted = ({ files, held }: OnDisk): readonly PageFile[] =>
  held.length > 0 ? held : files;

/** What happened to a file on the disk, by its path. */
export function statusOf(model: OnDisk): (path: string) => PageFile['status'] {
  const known = new Map(uncommitted(model).map(({ path, status }) => [path, status]));

  return (path) => known.get(path) ?? 'M';
}

/** The files of a list of files that the page itself knows; a pull request's are read with its range. */
export function knownPaths(model: RepositoryModel, list: ListName): readonly string[] {
  switch (list) {
    case 'uncommitted':
      return uncommitted(model).map(({ path }) => path);
    case 'conflict':
      return model.merge?.conflicts.map(({ path }) => path) ?? model.willConflict;
    case 'outside':
      return model.merge?.outside.map(({ path }) => path) ?? [];
    default:
      return [];
  }
}

export const commitsOf = (model: RepositoryModel, list: ListName): Commits | undefined =>
  isCommitList(list) ? model[list] : undefined;

/** What stands beside a list that was just opened: its first entry. */
export function firstOfList(model: RepositoryModel, list: ListName): Selection {
  // Its first entry is all changes of the branch together, while there are any.
  if (list === 'history') {
    const state = branchState(model, { isRead: true });

    return !model.canView || (state && !state.changes && !state.whole)
      ? { show: 'history' }
      : { show: 'branch' };
  }

  const item = isCommitList(list) ? model[list].first[0]?.sha : knownPaths(model, list)[0];

  return {
    show: isCommitList(list) ? 'commit' : list,
    ...(item === undefined ? {} : { item }),
  };
}

/**
 * An open merge first, then the open pull request: it is what the page is about, and nothing is shown
 * until it is known whether there is one. Without it, what waits on the branch, or the branch. New
 * commits of the integration branch are not on the page until somebody takes them, so they open only
 * when asked for.
 */
export function firstSelection(
  model: RepositoryModel,
  unread: SelectionReads['unread'],
  /** The file of an open merge that needs somebody first, by the owner's answers. */
  ofMerge?: MergeFile,
): Selection | 'loading' {
  const { merge, files, held, origin, unpushed, willConflict } = model;
  if (unread.has('files') || unread.has('branch')) {
    return 'loading';
  }

  if (!model.canView) {
    return isUntouched(model) ? { show: 'branch' } : { show: 'history' };
  }

  // The files on the disk can be closed to somebody who may read the commits.
  if (merge && model.canViewWorktree) {
    const [next] = merge.conflicts;

    // Without one, Git solved them all from what it remembers: the merged files are what to read.
    return ofMerge ?? (next ? { show: 'conflict', item: next.path } : { show: 'uncommitted' });
  }

  // Of an update that SpecFlow lost sight of, what it left on the disk is the thing to read.
  if (held.length > 0 && model.canViewWorktree) {
    return { show: 'uncommitted' };
  }

  if (unread.has('pulls')) {
    return 'loading';
  }

  // One whose commits are not in this repository has nothing to read.
  const open = openPullOf(model);
  if (open?.range) {
    return { show: 'pull', item: String(open.number) };
  }

  if (files[0] && model.canViewWorktree) {
    return { show: 'uncommitted', item: files[0].path };
  }

  // Without the right to see commits only their number is known.
  if (origin.first.length > 0) {
    return { show: 'origin' };
  }

  if (unpushed.first.length > 0) {
    const only = unpushed.total === 1 ? unpushed.first[0] : undefined;

    return only ? { show: 'commit', item: only.sha } : { show: 'unpushed' };
  }

  // The comparison of a large branch takes long: what is known already is not held up by it.
  if (willConflict[0]) {
    return { show: 'conflict', item: willConflict[0] };
  }

  // Whether the branch has a difference of its own is known only from the comparison.
  if (unread.has('comparison')) {
    return 'loading';
  }

  const state = branchState(model, { isRead: true });
  if (!state || state.changes || state.whole) {
    return { show: 'branch' };
  }

  // Everything was merged: what the last pull request brought, else the commits.
  const merged = model.pulls[0];

  return merged ? { show: 'pull', item: String(merged.number) } : { show: 'history' };
}

/** What the page stands on: the address, else what needs a decision first. */
export function selectionOf(
  asked: Selection,
  model: RepositoryModel,
  unread: SelectionReads['unread'],
  ofMerge?: MergeFile,
): Selection | 'loading' {
  if (!asked.show && asked.list && !model.canView) {
    return { show: 'history', list: asked.list };
  }

  if (!asked.show) {
    const first = asked.list
      ? firstOfList(model, asked.list)
      : firstSelection(model, unread, ofMerge);

    return first === 'loading' ? first : { ...first, ...(asked.list ? { list: asked.list } : {}) };
  }

  const pull = asked.show === 'pull' && !asked.item ? currentPullOf(model) : undefined;

  return pull ? { ...asked, item: String(pull.number) } : asked;
}

/**
 * The Changes viewer has all files of a set, with its own picker and search, so a list of files opens
 * as their changes. A list stays one of commits, of the files of an open merge, each of which is
 * answered for, and of the names somebody may see without the changes.
 */
export function withoutFileList({ list, ...asked }: Selection, model: RepositoryModel): Selection {
  if (!list) {
    return asked;
  }

  const isAnswered = model.merge !== undefined && (list === 'conflict' || list === 'outside');
  if (isCommitList(list) || isAnswered || !canOpen(model, { show: list })) {
    return { ...asked, list };
  }

  return asked.show ? asked : { ...asked, show: list };
}

/** The long list that holds a selection of which the page shows only the beginning. */
export function longListOf(
  model: RepositoryModel,
  { show, item }: Selection,
): ListName | undefined {
  if (show === 'commit') {
    return (['unpushed', 'origin', 'incoming'] as const).find(
      (list) => isFolded(model[list].total) && model[list].first.some(({ sha }) => sha === item),
    );
  }

  return model.merge && (show === 'conflict' || show === 'outside')
    ? isFolded(knownPaths(model, show).length)
      ? show
      : undefined
    : undefined;
}

const changes = (
  source: ChangesSource,
  identity: ChangesIdentity,
  initialPath?: string,
): Shown => ({
  kind: 'changes',
  params: { source, identity, ...(initialPath === undefined ? {} : { initialPath }) },
});

/** All commits of a list together: from where it begins to its newest one. */
function together(
  model: RepositoryModel,
  commits: Commits,
  readBase: SelectionReads['base'],
  identity: ChangesIdentity,
  file: string | undefined,
): Shown {
  const head = commits.first[0]?.sha;
  if (commits.total === 0 || head === undefined) {
    return gone('changes');
  }

  if (!isWhole(commits) && typeof readBase !== 'object') {
    return readBase === 'missing'
      ? gone('changes')
      : readBase === 'failed'
        ? unreadable('changes')
        : LOADING;
  }

  const base =
    typeof readBase === 'object' && !isWhole(commits) ? readBase.sha : baseOfCommits(commits.first);

  return base === undefined ? gone('changes') : range(model.specId, base, head, identity, file);
}

const range = (
  specId: string,
  base: string,
  head: string,
  identity: ChangesIdentity,
  file: string | undefined,
  paths?: readonly string[],
): Shown =>
  changes({ kind: 'range', specId, base, head, ...(paths ? { paths } : {}) }, identity, file);

/**
 * The changes a selection stands for, from what is read: always all files of a set, at the chosen one.
 * Only the files of an open merge stand alone, because each of them is reviewed.
 */
export function shownFor(
  selection: Selection | 'loading',
  model: RepositoryModel,
  { unread, commit: readCommit, base, texts }: SelectionReads,
): Shown {
  if (selection === 'loading') {
    return LOADING;
  }

  const { show, item, file } = selection;
  const { specId, target = '', head } = model;
  const headRef = model.branch ?? '';
  // Whether the files on the disk may be read is known with them.
  if (model.merge && (show === 'conflict' || show === 'outside') && unread.has('files')) {
    return LOADING;
  }

  if (!canOpen(model, selection)) {
    return isUntouched(model)
      ? { kind: 'nothing' }
      : { kind: 'no-right', what: model.canView ? 'worktree' : 'repository' };
  }

  switch (show) {
    case 'history':
      return { kind: 'history' };

    case 'uncommitted': {
      if (unread.has('files')) {
        return LOADING;
      }

      const isListed =
        item === undefined
          ? uncommitted(model).length > 0
          : uncommitted(model).some(({ path }) => path === item);
      if (!isListed) {
        return !model.areFilesKnown
          ? unreadable('files')
          : gone(uncommitted(model).length === 0 ? 'files' : 'file');
      }

      const identity = { kind: 'worktree', view: 'uncommitted' } as const;

      return changes({ kind: 'worktree', specId }, identity, item);
    }

    case 'outside': {
      const outside = knownPaths(model, 'outside');
      const paths = item === undefined ? outside : outside.filter((path) => path === item);

      return unread.has('branch')
        ? LOADING
        : paths.length === 0
          ? gone('outside')
          : changes(
              { kind: 'worktree', specId, paths },
              { kind: 'worktree', view: 'outside-conflict' },
            );
    }

    case 'conflict':
      return conflict(model, item, unread);

    case 'commit': {
      if (item === undefined) {
        return gone('commit');
      }

      const commit = knownCommit(model, item) ?? readCommit;

      return commit === 'missing'
        ? gone('commit')
        : commit === 'failed'
          ? unreadable('commit')
          : commit === undefined || commit === 'reading'
            ? LOADING
            : changes(
                { kind: 'commit', specId, sha: commit.sha },
                { kind: 'commit', title: commit.subject, detail: texts.commitDetail(commit) },
                file,
              );
    }

    case 'unpushed':
    case 'origin':
      return unread.has('branch')
        ? LOADING
        : together(model, model[show], base, { kind: 'commit', title: texts[show] }, file);

    case 'incoming':
      return unread.has('branch') ? LOADING : incomingChanges(model, base, file);

    case 'pull': {
      const pull = model.pulls.find(({ number }) => String(number) === item);
      if (!pull) {
        return unread.has('pulls')
          ? LOADING
          : model.arePullsRead
            ? gone('pull')
            : unreadable('pull');
      }

      if (pull.range) {
        return range(
          specId,
          pull.range.base,
          pull.range.head,
          { kind: 'pull-request', reference: pull.reference },
          file,
        );
      }

      // Only the comparison tells one that brings nothing from one whose commits are not here.
      return pull.state === 'open' && unread.has('comparison')
        ? LOADING
        : {
            kind: 'pull-unreadable',
            url: pull.url,
            ...(bringsNothing(model, pull) ? { allIn: target } : {}),
          };
    }

    case 'branch':
    case undefined: {
      const state = branchState(model, { isRead: !unread.has('comparison') });
      if (unread.has('branch') || unread.has('comparison')) {
        return LOADING;
      }

      const files = item === TAKEN_BACK ? state?.takenBack : (state?.changes ?? state?.whole);
      const identity = {
        kind: 'range',
        direction: state?.whole ? 'branch' : 'against',
        headRef,
        integration: target,
      } as const;
      if (!files || head === undefined) {
        return state === undefined && !model.merge ? { kind: 'nothing' } : gone('changes');
      }

      return range(specId, files.base, head, identity, file, files.paths);
    }
  }
}

/** An open one into the integration branch, which has all of its commits already. */
const bringsNothing = (model: RepositoryModel, pull: ChangeRequest) =>
  pull.state === 'open' &&
  pull.base === model.target &&
  model.comparison?.integration.state === 'integrated' &&
  model.origin.total === 0 &&
  !isOfOtherCommit(model, pull);

/** What the target has new: from the merge base, which nobody names while its merge waits. */
function incomingChanges(
  model: RepositoryModel,
  base: SelectionReads['base'],
  file: string | undefined,
): Shown {
  const { specId, incoming, mergeBase, merge, tip, target = '' } = model;
  const identity = {
    kind: 'range',
    direction: 'incoming',
    headRef: model.targetRef ?? target,
    integration: target,
  } as const;

  return merge
    ? together(model, incoming, base, identity, file)
    : incoming.total === 0 || !mergeBase || !tip
      ? gone('changes')
      : range(specId, mergeBase, tip, identity, file);
}

/** Of a file of a merge, how the viewer reads it. */
const CONFLICT_STATES = {
  open: 'markers',
  'choice-required': 'choice',
  accepted: 'choice',
  resolved: 'resolved',
} as const satisfies Record<ConflictFile['state'], ConflictChangesIdentity['state']>;

function conflict(
  model: RepositoryModel,
  item: string | undefined,
  unread: SelectionReads['unread'],
): Shown {
  const { specId, merge, willConflict, head, tip } = model;
  if (merge) {
    const file = item === undefined ? undefined : merge.conflicts.find(({ path }) => path === item);

    return file
      ? changes(
          { kind: 'worktree', specId, paths: [file.path] },
          {
            kind: 'conflict',
            target: merge.target,
            state: CONFLICT_STATES[file.state],
            note: whatHappened(file),
          },
        )
      : item === undefined && merge.conflicts.length > 0
        ? conflict(model, merge.conflicts[0]!.path, unread)
        : gone('conflict');
  }

  if (unread.has('branch') || unread.has('comparison')) {
    return LOADING;
  }

  const isThere = item === undefined ? willConflict.length > 0 : willConflict.includes(item);

  return !isThere || !head || !tip
    ? gone('conflict')
    : changes(
        { kind: 'conflict', specId, head, tip, paths: willConflict },
        { kind: 'conflict', target: model.target ?? '', state: 'markers' },
        item,
      );
}
