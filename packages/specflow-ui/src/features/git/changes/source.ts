/**
 * What a Changes viewer shows: one commit, or a range of the branch (#428 B4). The union leaves
 * room for later sources (the working tree, a Session's commits) without changing the viewer, the
 * loading or the renderer, which depend on the source only through its key and its API reads.
 */
export type ChangesSource = CommitChangesSource | RangeChangesSource;

/**
 * One commit of a Specification, compared with its first parent: an agent attempt commit of it, or
 * a commit of its branch for a reader the Runtime lets read the branch (`repository.view`).
 */
export interface CommitChangesSource {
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
export interface RangeChangesSource {
  readonly kind: 'range';
  readonly specId: string;
  /** The full commit id of the base (the merge base). */
  readonly base: string;
  /** The full commit id of the head (the branch's or the integration branch's, when chosen). */
  readonly head: string;
}

/**
 * The commits a source reads, as one string: the commit's sha, or `<base>..<head>`. Part of every
 * cache identity of the source's reads.
 */
export function sourceRevision(source: ChangesSource): string {
  return source.kind === 'commit' ? source.sha : `${source.base}..${source.head}`;
}

/** The source's stable identity: the viewer's tab instance id (`commit:<sha>`, `range:<base>..<head>`). */
export function sourceKey(source: ChangesSource): string {
  return `${source.kind}:${sourceRevision(source)}`;
}
