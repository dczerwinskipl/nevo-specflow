import type {
  ChangeRequest,
  ChangeRequestCheck,
  ChangeRequestReference,
  CiSummary,
  HostingFailure,
  HostingProvider,
  HostRefusal,
  MergeMethod,
  SquashMessage,
} from '@nevo/specflow-contracts/specs';

/** A repository on a Git host. `path` is one text: GitLab allows any number of groups. */
export interface HostedRepository {
  /** The web and API host, `github.com` or `git.example.com:8443`. */
  readonly host: string;
  readonly path: string;
}

/** A change request with what SpecFlow uses and does not show. */
export interface HostedChangeRequest extends ChangeRequest {
  /** The branch it brings, in the same repository: a fork's are never returned. */
  readonly branch: string;
  /** The last one, also after its branch was deleted. */
  readonly headCommit: string;
  /**
   * The ref that has it at the host also after its branch was deleted: `refs/pull/82/head`, or
   * `refs/merge-requests/82/head` on GitLab. Absent: the host has none.
   */
  readonly headRef?: string;
  readonly baseCommit: string;
  /** With `merged`: the commit on the base branch that brought it, the last one of a rebase. */
  readonly mergeCommit?: string;
  /** Some of its checks has {@link HostedCheck.moreMayCome}. No reason against a merge by a person. */
  readonly moreChecksMayCome?: boolean;
  /**
   * It has no check at all, and the host surely requires none and allows the merge as it is. Read only
   * for the archive of a closing: a person who merges is told that CI has not started.
   */
  readonly needsNoChecks?: boolean;
}

export interface HostedCheck extends ChangeRequestCheck {
  /**
   * The file of the repository that defines the check, `.github/workflows/ci.yml`. It is read in the
   * checkout, so the provider gives only a path that cannot lead anywhere else.
   */
  readonly definition?: string;
  /**
   * What it is a part of has not ended, so the host may still add checks: a job that `needs` another
   * is reported only when that one has ended.
   */
  readonly moreMayCome?: boolean;
}

/** Never a text of the host or of an error: either could repeat the token. */
export interface HostingReadFailure {
  readonly kind: HostingFailure['kind'];
  /** Only with `rate-limited`: nothing may be sent before it (milliseconds since the epoch). */
  readonly retryAt?: number;
}

export type HostingResult<T> =
  /** `retryAt`: it answered, but said to send nothing more before that (as in `HostingReadFailure`). */
  | { readonly ok: true; readonly value: T; readonly retryAt?: number }
  | { readonly ok: false; readonly failure: HostingReadFailure };

export interface HostingRequest {
  readonly repository: HostedRepository;
  /** For exactly `repository.host`. */
  readonly token: string;
}

/** The change requests of some branches of a repository. */
export interface HostedList {
  /** The repository is a fork: a change request from it would go to the original one. */
  readonly fork: boolean;
  /**
   * Of each branch, newest first; a branch without one has an empty list. One that the host could
   * not read is left out, so it takes nothing away from the others.
   */
  readonly branches: ReadonlyMap<string, readonly HostedChangeRequest[]>;
  /** The newest commit the host has of each branch; one it does not have or show is left out. */
  readonly heads: ReadonlyMap<string, string>;
  /** The repository has another address now, and the host takes no write at this one. */
  readonly moved: boolean;
}

/**
 * One of all open change requests of the repository, with what a line about it says. The checks, the
 * rules and the reasons are for the read of one. `branch` and `base` are the names as the host has
 * them, to compare with others: whoever shows one cleans it (`plainLine`).
 */
export interface HostedOpenChange extends ChangeRequestReference {
  readonly draft: boolean;
  /** With `fork` it is a branch of another repository, also when this one has the same name. */
  readonly branch: string;
  readonly fork: boolean;
  /** The branch it is merged into. */
  readonly base: string;
  readonly headCommit: string;
  /** The login at the host; absent when the account was deleted. */
  readonly author?: string;
  readonly openedAt: string;
  /** Absent: its checks, or which of them are required, could not be read whole. */
  readonly ci?: CiSummary;
  /** With a `ci` that is passed by the required checks: another one failed or has not ended. */
  readonly othersCi?: 'failed' | 'unfinished';
  /** The host's own answer to "can it be merged now?"; `unknown`: it still works it out. */
  readonly merge: 'allowed' | 'conflict' | 'refused' | 'unknown';
}

/** What the host knows of the whole project. */
export interface HostedProject {
  /** The open change requests, newest first. */
  readonly changes: readonly HostedOpenChange[];
  /** There are others: past the limit, or one that the host could not read. */
  readonly more: boolean;
  /** See `HostedList`: the change requests of its branches are in the original repository. */
  readonly fork: boolean;
  /** Absent: the host has or shows no such branch. */
  readonly integration?: {
    readonly headCommit: string;
    /**
     * Of its newest commit, by every check: the required ones are about a merge into it, and some of
     * them never run after one. Absent: the checks could not be read whole.
     */
    readonly ci?: CiSummary;
  };
}

/**
 * A change request that was merged. That says nothing about commits made after it: the work of a branch
 * is merged only when `headCommit` contains the commit the branch is at, and then into `base`, which is
 * the name as the host has it: whoever shows it cleans it (`plainLine`).
 */
export type HostedMergedChange = ChangeRequestReference &
  Pick<HostedChangeRequest, 'base' | 'headCommit' | 'headRef' | 'mergeCommit'>;

export interface HostedBranchMerges {
  /** The newest ones, the newest first, and none of a fork. */
  readonly changes: readonly HostedMergedChange[];
  /** The host has older ones that were not read, so not finding one says nothing. */
  readonly more: boolean;
}

/** A branch of which the host could not say it is left out: nothing is known of it then. */
export type HostedMerges = ReadonlyMap<string, HostedBranchMerges>;

export interface HostedDetails {
  readonly change: HostedChangeRequest;
  /** Absent: the token may not read checks. */
  readonly checks?: readonly HostedCheck[];
}

/** What a new change request says and brings. */
export interface NewChangeRequestInput {
  readonly branch: string;
  readonly base: string;
  readonly title: string;
  readonly description: string;
  readonly draft: boolean;
}

/**
 * What a write came to. `unknown`: it was sent and has no answer, so it may have happened. A failure
 * of the `HostingResult` around it is certain: nothing happened.
 */
export type HostWrite<T> =
  | { readonly outcome: 'done'; readonly value: T }
  | { readonly outcome: 'refused'; readonly reason: Exclude<HostRefusal, 'host-failure'> }
  | { readonly outcome: 'unknown' };

/** The merge the user confirmed. The host must refuse it when `headCommit` is not the newest one. */
export interface MergeInput {
  readonly number: number;
  readonly headCommit: string;
  readonly via: 'merge' | 'queue';
  /** With `via: merge`. */
  readonly method?: MergeMethod;
  /** With `squash`: the first line of the commit and, after an empty line, the rest; `''` for none. */
  readonly commitTitle?: string;
  readonly commitBody?: string;
}

/** Commits that could not be read only leave names out (`authorsIncomplete`); they are no failure. */
export type HostedSquashMessage = NonNullable<
  Extract<SquashMessage, { readonly status: 'available' }>['message']
>;

/** How far a merge is that the host took on. */
export type HostedMerge =
  | { readonly state: 'merged' | 'queued' }
  /** It runs at the host; `id` asks for its result. */
  | { readonly state: 'running'; readonly id: string }
  /** The host runs one with another commit or method and did not take this one. */
  | { readonly state: 'other'; readonly method?: MergeMethod };

/** What came of closing a change request without a merge. */
export type HostedClosing =
  /** Now, or it already was. */
  | 'closed'
  /** Somebody had merged it already. */
  | 'merged'
  /** It is open with another newest commit than the caller knows, and was left open. */
  | 'other-commit';

/** The provider's own program, whose login SpecFlow uses. */
export interface HostingProgram {
  readonly command: string;
  /** `GitHub CLI`. */
  readonly name: string;
  /** Prints the token of its login for `host`. */
  tokenArguments(host: string): readonly string[];
  /** The command that signs in, as the user types it. */
  signInCommand(host: string): string;
  /** Variables it would answer from whatever the host is; it runs without them. */
  readonly tokenVariables: readonly string[];
}

/**
 * What the project's host can do for SpecFlow. A process asks this and never which provider it is. A
 * missing sign-in takes nothing away: it is a read that fails.
 */
export interface HostCapabilities {
  /** Read, create and close change requests, with their checks and rules. */
  readonly changeRequests: boolean;
  /** Merge only while the commit that was named is the newest one, under the host's own rules. */
  readonly boundMerge: boolean;
  /** It keeps a ref with the commits of a merged one (`HostedChangeRequest.headRef`). */
  readonly mergedHeads: boolean;
}

/** What is known of a provider without asking it. */
export interface RecognisedHost {
  readonly identity: HostingProvider;
  /**
   * The web and API host when `host` is a public one of this provider: `ssh.github.com` is
   * `github.com`. Any other host is never asked what it is.
   */
  recognises(host: string): string | undefined;
}

/**
 * One provider of change requests and checks (ADR 0046). It writes only what the user asked for and
 * never sends a write a second time (ADR 0048). GitLab fits it with merge
 * requests, stages as groups and `manual` jobs as `waiting`.
 */
export interface GitHostingProvider extends RecognisedHost {
  readonly capabilities: HostCapabilities;
  readonly program: HostingProgram;
  list(
    request: HostingRequest,
    branches: readonly string[],
    limit: number,
  ): Promise<HostingResult<HostedList>>;
  /**
   * All open change requests, at most `limit`, and CI of the branch `integration` when there is one. With
   * forks. A light read: nothing in it is enough to decide a merge.
   */
  project(
    request: HostingRequest,
    input: { readonly integration: string | undefined; readonly limit: number },
  ): Promise<HostingResult<HostedProject>>;
  /** What was merged from each of `branches`, at most `limit` of each one, forks included. */
  merged(
    request: HostingRequest,
    branches: readonly string[],
    limit: number,
  ): Promise<HostingResult<HostedMerges>>;
  /** One change request with its checks; `undefined` when `branch` of this repository brings none. */
  read(
    request: HostingRequest,
    number: number,
    branch: string,
  ): Promise<HostingResult<HostedDetails | undefined>>;
  /** The text of the commit a squash of one makes now; `undefined` as with `read`. */
  squashMessage(
    request: HostingRequest,
    number: number,
    branch: string,
  ): Promise<HostingResult<HostedSquashMessage | undefined>>;
  /** The text the repository starts a description with; `undefined`: it has none. */
  template(request: HostingRequest): Promise<HostingResult<string | undefined>>;
  /** `exists`: the host has an open one of the branch into `base` and makes no second one. */
  create(
    request: HostingRequest,
    input: NewChangeRequestInput,
  ): Promise<HostingResult<HostWrite<ChangeRequestReference | 'exists'>>>;
  /** Ends the draft; `undefined` as with `read`. Done also when it was none. */
  markReady(
    request: HostingRequest,
    number: number,
    branch: string,
  ): Promise<HostingResult<HostWrite<'ready'> | undefined>>;
  /** Asks for the merge, once. It never asks the host to bypass a rule. */
  merge(request: HostingRequest, input: MergeInput): Promise<HostingResult<HostWrite<HostedMerge>>>;
  /** What became of a `running` one. A failure says only that it could not be asked. */
  mergeResult(
    request: HostingRequest,
    number: number,
    id: string,
  ): Promise<HostingResult<HostWrite<HostedMerge>>>;
  /**
   * Closes one without a merge when `headCommit` is its newest commit; `undefined`: there is none
   * with this number. It does not stop a merge that was asked for: the host can say `closed` first and
   * merge it after that.
   */
  close(
    request: HostingRequest,
    number: number,
    headCommit: string,
  ): Promise<HostingResult<HostWrite<HostedClosing> | undefined>>;
}
