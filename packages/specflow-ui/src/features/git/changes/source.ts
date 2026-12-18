/**
 * What a Changes viewer shows. Only a single commit exists today; the union leaves room for the
 * later sources (a range, the working tree, a Session's commits) without changing the viewer, the
 * loading or the renderer, which depend on the source only through its key and its API reads.
 */
export type ChangesSource = CommitChangesSource;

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

/** The source's stable identity: the viewer's tab instance id (`commit:<sha>`). */
export function sourceKey(source: ChangesSource): string {
  return `commit:${source.sha}`;
}
