// The types of the removal that the lifecycle model and the public operations use.

/**
 * Why a file is asked about. `hidden-change`: Git tracks the file and is told not to compare it
 * (`skip-worktree`, `assume-unchanged`), so a local change of it does not show in `git status`.
 */
export type AskedFileKind = 'untracked' | 'ignored' | 'hidden-change' | 'local-config' | 'link';

export interface AskedFile {
  /** Relative to the worktree; a folder ends with `/`. */
  readonly path: string;
  readonly kind: AskedFileKind;
}

/** Why the worktree can only be left where it is. */
export type KeepOnlyReason = 'too-many-files' | 'too-large' | 'nested-repository' | 'locked';

export interface FolderSize {
  files: number;
  bytes: number;
}

/** `partial`: counting stopped at the budget, so the numbers are at least. */
export interface MeasuredSize extends FolderSize {
  readonly partial?: true;
}

export interface RemovedPath {
  /** Relative to the worktree; a folder ends with `/`. */
  readonly path: string;
  /**
   * Only this build output below `path` is deleted, `count` files and folders; the rest is copied.
   * `names` are the patterns of `git.worktrees.buildOutput` they match.
   */
  readonly buildOutput?: { readonly names: readonly string[]; readonly count: number };
}

/** The files of a worktree a Close removes, as a person decides about them. No absolute path. */
export interface WorktreeFiles {
  /**
   * Deleted with the worktree. Without sizes: counting them means reading `node_modules` and every
   * `bin` file by file.
   */
  readonly remove: { readonly entries: readonly RemovedPath[]; readonly count: number };
  /** Copied to `destination`, relative to the project folder. */
  readonly copy: {
    readonly entries: readonly (MeasuredSize & { readonly path: string })[];
    readonly count: number;
    readonly destination: string;
  };
  /** Copied below `files/` of the same destination unless the owner deselects them. */
  readonly ask: {
    readonly entries: readonly (MeasuredSize & AskedFile)[];
    readonly count: number;
    readonly seen: string;
  };
  /** The worktree cannot be removed by a Close, only left where it is. */
  readonly keepOnly?: KeepOnlyReason;
  /** With `too-many-files`: the folder that has the most of them, relative to the worktree. */
  readonly mostFilesIn?: string;
}

/**
 * The owner's decision about the files of a worktree a Close removes. `seen` is the digest of the
 * list that was shown; every file of it that `delete` does not name is copied.
 */
export type CloseFilesChoice =
  | { readonly worktree: 'keep' }
  | { readonly worktree: 'remove'; readonly delete: readonly string[]; readonly seen: string };

/**
 * Why the worktree of a finished Close is still there. `files-in-use`: a program holds a file, or an
 * agent works there; `files-need-decision`: it has files the owner did not decide about;
 * `worktree-changed`: a tracked file, the branch or the worktree itself is not what was integrated;
 * `interrupted`: anything else, also a process that ended.
 */
export type CloseCleanupReason =
  'files-in-use' | 'files-need-decision' | 'worktree-changed' | 'interrupted';

/** The state of the removal of a worktree, from the reservation of the Close to its end. */
export interface CloseCleanup {
  /** The folder of `.nevo/local/closed/` in the Project Home that receives the copies. */
  readonly folder: string;
  readonly files?: CloseFilesChoice;
  /** The call that removes the worktree now; another call takes over by replacing it. */
  readonly attempt?: string;
  /** Checked again after its folder was renamed, with every kept file copied: it may be deleted. */
  readonly settled?: true;
  /** Why the last call stopped, with the code of its error when there is one. */
  readonly pending?: { readonly reason: CloseCleanupReason; readonly code?: string };
}
