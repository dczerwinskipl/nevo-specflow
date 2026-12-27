import type {
  ChangeRequest,
  ChangeRequestCheck,
  HostingFailure,
  HostingProvider,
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
  readonly headCommit: string;
  readonly baseCommit: string;
}

export interface HostedCheck extends ChangeRequestCheck {
  /**
   * The file of the repository that defines the check, `.github/workflows/ci.yml`. It is read in the
   * checkout, so the provider gives only a path that cannot lead anywhere else.
   */
  readonly definition?: string;
}

/** Never a text of the host or of an error: either could repeat the token. */
export interface HostingReadFailure {
  readonly kind: HostingFailure['kind'];
  /** Only with `rate-limited`: nothing may be sent before it (milliseconds since the epoch). */
  readonly retryAt?: number;
}

export type HostingResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: HostingReadFailure };

export interface HostingRequest {
  readonly repository: HostedRepository;
  /** For exactly `repository.host`. */
  readonly token: string;
}

export interface HostedDetails {
  readonly change: HostedChangeRequest;
  /** Absent: the token may not read checks. */
  readonly checks?: readonly HostedCheck[];
}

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
 * One provider of change requests and checks, read only (ADR 0046). GitLab fits it with merge
 * requests, stages as groups and `manual` jobs as `waiting`.
 */
export interface GitHostingProvider extends RecognisedHost {
  readonly program: HostingProgram;
  /**
   * The change requests of each branch, newest first; a branch without one has an empty list. One
   * that the host could not read is left out, so it takes nothing away from the others.
   */
  list(
    request: HostingRequest,
    branches: readonly string[],
    limit: number,
  ): Promise<HostingResult<ReadonlyMap<string, readonly HostedChangeRequest[]>>>;
  /** One change request with its checks; `undefined` when there is none or a fork brings it. */
  read(request: HostingRequest, number: number): Promise<HostingResult<HostedDetails | undefined>>;
}
