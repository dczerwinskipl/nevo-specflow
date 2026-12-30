import { UNCOMMITTED } from '../read-model';
/**
 * What a Changes viewer shows: one commit, a range of the branch (#428 B4), the uncommitted files or
 * the conflict a merge would leave. The viewer, the loading and the renderer depend on the source
 * only through its key and its API reads.
 */
export type ChangesSource =
  CommitChangesSource | RangeChangesSource | WorktreeChangesSource | ConflictChangesSource;

interface FilteredSource {
  /**
   * Only these files of the source, by their repository-relative path: one file of a list, or the
   * files a host picks from a range. The source is read as without it. Absent: every file.
   */
  readonly paths?: readonly string[];
}

/**
 * One commit of a Specification, compared with its first parent: an agent attempt commit of it, or
 * a commit of its branch for a reader the Runtime lets read the branch (`repository.view`).
 */
export interface CommitChangesSource extends FilteredSource {
  readonly kind: 'commit';
  readonly specId: string;
  /** The full commit id (40 or 64 hex characters). */
  readonly sha: string;
}

/**
 * A range of a Specification's branch against its integration branch: the tree of `head` compared
 * with the tree of `base` (their merge base). Both are pinned when the owner chooses the
 * comparison and sent with every read, so a branch that moves on never changes what is shown.
 */
export interface RangeChangesSource extends FilteredSource {
  readonly kind: 'range';
  readonly specId: string;
  /** The full commit id of the base (the merge base). */
  readonly base: string;
  /** The full commit id of the head (the branch's or the integration branch's, when chosen). */
  readonly head: string;
}

/**
 * The uncommitted files of a Specification's checkout against its last commit. The only live source:
 * its files can change while it is shown, so each patch is read for the content the list was read
 * with, and the viewer says when that was and offers to read it again.
 */
export interface WorktreeChangesSource extends FilteredSource {
  readonly kind: 'worktree';
  readonly specId: string;
  /**
   * Names `paths` where they are the host's own list, which changes while it is read (the files of a
   * merge): the source stays the same one, and the reader's place with it. All of them are shown,
   * also the ones that are the same as in the last commit: the host asks about each.
   */
  readonly pathsOf?: string;
}

/** The files of a merge that waits: each is shown and answered for, changed or not. */
export const isOfMerge = (
  source: ChangesSource,
): source is WorktreeChangesSource & Required<Pick<WorktreeChangesSource, 'paths' | 'pathsOf'>> =>
  source.kind === 'worktree' && source.pathsOf !== undefined && source.paths !== undefined;

/**
 * The conflict that merging `tip` into `head` would leave, before anything is merged: each file of
 * `head` against the file with its conflict markers. The commits and `paths` are the ones of the
 * branch comparison, which knows the files without their line counts.
 */
export interface ConflictChangesSource {
  readonly kind: 'conflict';
  readonly specId: string;
  /** The full commit id of the branch. */
  readonly head: string;
  /** The full commit id of the integration branch. */
  readonly tip: string;
  readonly paths: readonly string[];
}

/**
 * What a source reads, as one string: the commit's sha, `<base>..<head>`, `<head>..<tip>` or
 * `current` for the uncommitted files. Part of every cache identity of the source's reads.
 */
export function sourceRevision(source: ChangesSource): string {
  switch (source.kind) {
    case 'commit':
      return source.sha;
    case 'range':
      return `${source.base}..${source.head}`;
    case 'worktree':
      return UNCOMMITTED;
    case 'conflict':
      return `${source.head}..${source.tip}`;
  }
}

/** The source without its limit to some files. What is a Specification's own names it. */
function wholeSourceKey(source: ChangesSource): string {
  switch (source.kind) {
    case 'commit':
    case 'range':
      return `${source.kind}:${sourceRevision(source)}`;
    case 'worktree':
      return `worktree:${source.specId}`;
    case 'conflict':
      return `conflict:${source.specId}:${sourceRevision(source)}`;
  }
}

/**
 * The source's stable identity in the application: the viewer's tab instance id (`commit:<sha>`,
 * `range:<base>..<head>`, `worktree:<specId>`) and the key of what the owner toggled in it, with
 * the file or the files it is limited to.
 */
export function sourceKey(source: ChangesSource): string {
  const key = wholeSourceKey(source);
  const { paths } = source;
  if (!paths) {
    return key;
  }

  if (source.kind === 'worktree' && source.pathsOf) {
    return `${key}:${source.pathsOf}`;
  }

  return `${key}:${paths.length === 1 ? paths[0] : `${String(paths.length)}-${digest(paths)}`}`;
}

/** Tells two lists of paths apart in a key (32-bit FNV-1a); never a security check. */
function digest(paths: readonly string[]): string {
  let hash = 0x811c9dc5;
  for (const char of paths.join('\n')) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193);
  }

  return (hash >>> 0).toString(16);
}
