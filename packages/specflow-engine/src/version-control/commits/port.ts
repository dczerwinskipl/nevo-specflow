/**
 * INTERNAL Engine port for Engine-owned scoped commits. Never exported from the package entrypoint.
 * Callers never stage or commit themselves: every Engine commit goes through this port, so the
 * protected-branch guard cannot be forgotten at a call site.
 */
import type {
  DocumentPathExpectation,
  DocumentPathFacts,
  DocumentPathInspection,
} from './document-change';

export type EngineCommitKind =
  | 'specification-create'
  | 'definitions-install'
  | 'document-change'
  /** A person-requested commit of the paths the uncommitted-changes ledger holds (ADR 0018). */
  | 'manual-commit'
  /** The merge commit that concludes a branch update (#264): parents HEAD and the merged commit. */
  | 'branch-update'
  /**
   * The bridge commit of a branch update from the start point (#264): a commit object only, the
   * integration tree with the parents (integration tip, start commit); no ref moves.
   */
  | 'branch-update-bridge';

/** Default budget of one commit. */
export const COMMIT_DEADLINE_MS = 150_000;

export interface EngineCommitRequest {
  /** Verified physical checkout root. */
  readonly root: string;
  /** Short branch name pinned by the caller; HEAD must be attached to exactly this branch. */
  readonly expectedBranch: string;
  /** Repo-relative literal file paths (no globs); only these ever enter the commit. */
  readonly paths: readonly string[];
  /**
   * What each of `paths` must hold: the sha256 of the file its caller checked, `null` for a deletion.
   * The commit is made of exactly these contents; a file that holds anything else when the port reads
   * it is refused as `COMMIT_BLOCKED` / `content-changed`.
   */
  readonly contents: ReadonlyMap<string, string | null>;
  /**
   * Records the ID of the commit in the operation's journal, before the branch can move. After a stop
   * `landedCommit` tells from this ID whether the commit exists.
   */
  readonly onPrepared?: (sha: string) => Promise<void>;
  /** UUID of the Engine operation; recorded as the `Nevo-Operation` trailer for idempotent replay. */
  readonly operationId: string;
  readonly kind: EngineCommitKind;
  /** Single line; control characters are stripped. */
  readonly subject: string;
  /**
   * Optional description. A single line (e.g. the Specification title) for every kind but
   * `manual-commit`, whose body is the person's text, and `document-change`, whose body lists the
   * changes: several lines, at most 2000 characters, cleaned and with every line that looks like an
   * Engine trailer quoted (see `commit-message.ts`).
   */
  readonly body?: string;
  /** Additional `Nevo-*` trailers (`Nevo-Operation` and `Nevo-Kind` are added by the port). */
  readonly trailers?: Readonly<Record<string, string>>;
  /**
   * Paths of the operation that were dropped from the effective set (their working state equals
   * HEAD). They are not committed; the port only clears stale intent-to-add entries of
   * those that are absent on disk and untracked.
   */
  readonly droppedPaths?: readonly string[];
  /** Budget of the whole call, every Git step of it included. Default `COMMIT_DEADLINE_MS`. */
  readonly deadlineMs?: number;
}

/** What the admission check needs: the contents are not read. */
export type CommitAdmissionRequest = Omit<EngineCommitRequest, 'contents' | 'onPrepared'>;

/**
 * The conclusion of a merge Git left in progress (`MERGE_HEAD`), as the branch update (#264) makes
 * it: the index as it is now becomes the merge commit. Everything named is a pinned expectation the
 * port verifies before and after `git commit`.
 */
export interface ConcludeMergeRequest {
  readonly root: string;
  readonly expectedBranch: string;
  readonly operationId: string;
  readonly kind: 'branch-update';
  readonly subject: string;
  /** Several lines (the Engine's own text), cleaned like a document-change body. */
  readonly body?: string;
  /**
   * Additional trailer lines (`Nevo-Key: value`), in order; keys may repeat (`Nevo-Operation` and
   * `Nevo-Kind` are added by the port, first).
   */
  readonly trailerLines: readonly string[];
  /** HEAD the merge started on: the first parent. */
  readonly parentHead: string;
  /** `MERGE_HEAD`: the second parent. */
  readonly mergeHead: string;
  /** `git write-tree` of the index the owner's Continue judged: the commit's tree. */
  readonly tree: string;
}

/** The commit of {@link ConcludeMergeRequest} for a merge that no checkout made. */
export type MergeCommitRequest = Omit<ConcludeMergeRequest, 'expectedBranch'>;

/** A commit object the Engine writes without moving any ref (the bridge of a branch update). */
export interface CommitObjectRequest {
  readonly root: string;
  readonly operationId: string;
  readonly kind: 'branch-update-bridge';
  readonly subject: string;
  readonly tree: string;
  readonly parents: readonly string[];
  readonly trailers?: Readonly<Record<string, string>>;
}

export interface EngineCommitResult {
  readonly sha: string;
  /** HEAD immediately before this operation's commit (the commit's first parent). */
  readonly parentHead: string;
}

export type FoundCommit =
  | { readonly status: 'found'; readonly sha: string; readonly paths: readonly string[] }
  | { readonly status: 'absent' }
  /** `sinceHead` is no longer an ancestor of HEAD: history was rewritten. */
  | { readonly status: 'history-changed' };

export type PathsState =
  | { readonly state: 'uncommitted' }
  | { readonly state: 'committed'; readonly sha: string }
  | { readonly state: 'mixed' };

export interface CommitPort {
  /**
   * Read-only admission check: policy protection, HEAD attached to `expectedBranch`, no merge/rebase/
   * cherry-pick in progress, no unmerged paths, a resolvable HEAD, the paths not ignored and no held
   * index lock. Throws `BRANCH_PROTECTED` or `COMMIT_BLOCKED`.
   */
  preflight(request: CommitAdmissionRequest): Promise<void>;
  /**
   * Runs `preflight` again, then commits exactly `contents` on top of HEAD (`exact-commit.ts`) with
   * the user's Git identity as author (Engine identity when unconfigured), the Engine as committer,
   * hooks and signing off. The working files are only read.
   *
   * `COMMIT_BLOCKED` and `COMMIT_FAILED` prove that no commit landed; the index entries of this call
   * are taken back. Among them: `effective-set-changed` (a path equals HEAD, see `effectivePaths`),
   * `content-changed`, `head-changed` (another commit was made meanwhile), `commit-timed-out` and
   * `deadline-exceeded`. After `GIT_OPERATION_UNCERTAIN` the commit may exist (`landedCommit`).
   */
  commit(request: EngineCommitRequest): Promise<EngineCommitResult>;
  /**
   * The paths the commit `sha` changed when it is in the history of `branch`, whatever HEAD is
   * attached to; `undefined` when it never landed there (or history left it behind).
   */
  landedCommit(root: string, branch: string, sha: string): Promise<readonly string[] | undefined>;
  /**
   * The commit created by `operationId` on top of `sinceHead`, found by its `Nevo-Operation` trailer or by
   * an id listed whole in `Nevo-Coalesced`. An id that was cut off that trailer (the `,+N` form) is NOT
   * findable here: a caller that gets `absent` for an operation that was coalesced must fall back to
   * `inspectDocumentPaths` against the operation's recorded `{ pre, post }`.
   */
  findByOperation(root: string, operationId: string, sinceHead: string): Promise<FoundCommit>;
  /** Current HEAD of the checkout, or undefined for an unborn branch. */
  head(root: string): Promise<string | undefined>;
  /** Short name of the attached branch; `COMMIT_BLOCKED` (`detached`) when HEAD is detached. */
  currentBranch(root: string): Promise<string>;
  /**
   * Where `paths` stand: `uncommitted` (none is in HEAD; untracked or intent-to-add), `committed`
   * (all in HEAD and identical to the working tree; `sha` is the last commit touching them) or
   * `mixed` (anything else).
   */
  inspectPaths(root: string, paths: readonly string[]): Promise<PathsState>;
  /**
   * The effective path set of a document batch: the paths whose working-tree state differs from HEAD
   * (attribute-aware blob id of the file against the HEAD blob; a deleted file equals an absent blob).
   * Read-only; nothing is mutated. `effective` is what the commit request, the exact-set check and the
   * `Nevo-Documents` trailer use; when it is empty there is nothing to commit and no Git mutation runs.
   */
  effectivePaths(root: string, paths: readonly string[]): Promise<EffectivePaths>;
  /**
   * What each path holds in the working tree and in `at` (default HEAD; a commit id to verify a
   * commit). Deletions are read from `ls-tree <at>` not listing the path, never from `hash-object`. A directory or submodule where a document is expected (in `at` or on disk) is a `non-blob:` state, never an absent path.
   */
  pathFacts(root: string, paths: readonly string[], at?: string): Promise<DocumentPathFacts[]>;
  /**
   * Classifies each path against its recorded `{ pre, post }` (see `classifyDocumentPath`), in the
   * order of `expectations`; `at` as in `pathFacts`.
   */
  inspectDocumentPaths(
    root: string,
    expectations: readonly DocumentPathExpectation[],
    at?: string,
  ): Promise<DocumentPathInspection[]>;
  /** True when `ancestor` is `descendant` or one of its ancestors. */
  isAncestor(root: string, ancestor: string, descendant: string): Promise<boolean>;
  /**
   * Concludes the merge in progress as an Engine commit: the same guards as `commit` (protected
   * branch, HEAD attached to `expectedBranch`, no index lock), plus HEAD = `parentHead`,
   * `MERGE_HEAD` = `mergeHead`, no unmerged entry and the index tree = `tree`. The commit is made of
   * `tree` and both parents, with the owner as author and the Engine as committer; the branch moves
   * to it only from `parentHead`, and the merge then ends (`endMerge`). The index is never written.
   * `COMMIT_BLOCKED` and `COMMIT_FAILED` prove that the branch did not move;
   * `GIT_OPERATION_UNCERTAIN` when the outcome is not provable.
   */
  concludeMerge(request: ConcludeMergeRequest): Promise<EngineCommitResult>;
  /**
   * Ends the merge of `mergeHead` whose commit the branch already holds (`git merge --quit`); the
   * index and the files stay. Nothing to do when Git shows no such merge.
   */
  endMerge(root: string, mergeHead: string): Promise<void>;
  /**
   * Writes a commit object (owner as author, Engine as committer, the trailers of the operation) and
   * returns its id. No ref, index or file changes.
   */
  writeCommitObject(request: CommitObjectRequest): Promise<string>;
  /**
   * Writes the merge commit that `concludeMerge` would make and returns its id. No ref, index or file
   * changes: the caller has read the policy of the branch, and moves it from `parentHead` only.
   */
  writeMergeCommit(request: MergeCommitRequest): Promise<string>;
}

export interface EffectivePaths {
  /** Paths the commit would change, in the order given. */
  readonly effective: string[];
  /** Paths whose working state equals HEAD (nothing to commit for them). */
  readonly dropped: string[];
  readonly facts: DocumentPathFacts[];
}
