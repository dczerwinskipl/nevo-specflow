import type { MergedChange } from '../../branch-update/merged-change';
import type {
  ArchiveMergeInput,
  ArchiveRequestInput,
  Closing,
  ClosingHost,
  ClosingPort,
  ClosingRequest,
  Creation,
  HostAnswer,
  Merging,
} from './host';

type Write = 'create' | 'merge' | 'close';

export interface FakeRequest extends ClosingRequest {
  readonly branch: string;
}

export interface FakeHostGit {
  /** The newest commit of the branch on the remote. */
  headOf(branch: string): string | undefined;
  /** Merges it into `base` and returns the commit that brought it. */
  merge(request: FakeRequest): string;
}

/**
 * A Git host in memory that keeps the rules a closing relies on: one open change request for a branch
 * and base, and a merge or a close only of the newest commit. What the branch holds is for `git`.
 */
export class FakeHost implements ClosingHost, ClosingPort {
  capabilities = { changeRequests: true, boundMerge: true, mergedHeads: true };
  readonly requestsMade: FakeRequest[] = [];
  readonly calls: string[] = [];
  /** Whom {@link mayClose} lets close; everybody when absent. */
  allowed: readonly string[] | undefined;
  /** The host does not answer anything. */
  silence: Extract<HostAnswer<never>, { readonly ok: false }> | undefined;
  /** Writes the host does, and whose answer is lost. */
  readonly lost = new Set<Write>();
  /** Writes the host refuses. */
  readonly refuses = new Set<Write>();
  /** What a new change request says of its checks and its merge. */
  opened: Pick<ClosingRequest, 'ci' | 'merge'> = {
    ci: 'passed',
    merge: { state: 'ready', blockers: [] },
  };

  private readonly git: FakeHostGit;

  constructor(git: FakeHostGit) {
    this.git = git;
  }

  host = (): Promise<ClosingHost> => Promise.resolve(this);

  mayClose = (person: string): Promise<boolean> =>
    Promise.resolve(this.allowed?.includes(person) ?? true);

  requests = (branch: string): Promise<HostAnswer<readonly ClosingRequest[]>> =>
    this.answer('requests', () =>
      this.requestsMade.filter((request) => request.branch === branch).map(this.now),
    );

  merged = (branches: readonly string[]): Promise<HostAnswer<readonly MergedChange[]>> =>
    this.answer('merged', () =>
      this.requestsMade.flatMap(({ state, mergeCommit, branch, number, headCommit, base }) =>
        state === 'merged' && mergeCommit !== undefined && branches.includes(branch)
          ? [{ reference: `#${String(number)}`, headCommit, mergeCommit, base }]
          : [],
      ),
    );

  create = (input: ArchiveRequestInput): Promise<HostAnswer<Creation>> =>
    this.write<Creation>(
      'create',
      { outcome: 'refused', reason: 'refused' },
      { outcome: 'unknown' },
      () => {
        if (this.openOf(input.branch, input.base)) {
          return { outcome: 'exists' };
        }

        const { number, url } = this.open(input);

        return { outcome: 'created', number, url };
      },
    );

  merge = (input: ArchiveMergeInput): Promise<HostAnswer<Merging>> =>
    this.write<Merging>(
      'merge',
      { outcome: 'refused', reason: 'refused' },
      { outcome: 'unknown' },
      () => {
        const request = this.find(input.number);
        if (request?.state !== 'merged') {
          if (request?.state !== 'open') {
            return { outcome: 'refused', reason: 'not-open' };
          }

          if (request.headCommit !== input.headCommit) {
            return { outcome: 'refused', reason: 'new-commits' };
          }

          const isUnchecked = request.ci === 'not-started' && request.merge?.state === 'unchecked';
          if (isUnchecked !== (input.withoutChecks === true)) {
            return isUnchecked ? { outcome: 'refused', reason: 'blocked' } : { outcome: 'stale' };
          }

          this.mergeNow(input.number);
        }

        return { outcome: 'merged' };
      },
    );

  close = (input: { readonly number: number; readonly headCommit: string }) =>
    this.write<Closing>('close', 'other-commit', 'unknown', () => {
      const request = this.find(input.number);
      if (request === undefined) {
        return 'gone';
      }

      if (request.state === 'merged') {
        return 'merged';
      }

      if (request.state === 'open' && request.headCommit !== input.headCommit) {
        return 'other-commit';
      }

      this.change(input.number, { state: 'closed' });

      return 'closed';
    });

  /** Somebody opens one there. */
  open(input: { readonly branch: string; readonly base: string }): FakeRequest {
    const number = 80 + this.requestsMade.length;
    const request: FakeRequest = {
      number,
      url: `https://host.example/shop/pull/${String(number)}`,
      state: 'open',
      branch: input.branch,
      base: input.base,
      headCommit: this.git.headOf(input.branch)!,
      ...this.opened,
    };
    this.requestsMade.unshift(request);

    return request;
  }

  /** The host merges it, whoever asked. */
  mergeNow(number: number): string {
    const mergeCommit = this.git.merge(this.find(number)!);
    this.change(number, { state: 'merged', mergeCommit, merge: undefined });

    return mergeCommit;
  }

  change(number: number, change: { [Key in keyof FakeRequest]?: FakeRequest[Key] | undefined }) {
    const at = this.requestsMade.findIndex((request) => request.number === number);
    this.requestsMade[at] = { ...this.now(this.requestsMade[at]!), ...change };
  }

  find(number: number): FakeRequest | undefined {
    const request = this.requestsMade.find((candidate) => candidate.number === number);

    return request && this.now(request);
  }

  /** An open one follows its branch. */
  private readonly now = (request: FakeRequest): FakeRequest =>
    request.state === 'open'
      ? { ...request, headCommit: this.git.headOf(request.branch) ?? request.headCommit }
      : request;

  private openOf(branch: string, base: string): FakeRequest | undefined {
    return this.requestsMade.find(
      (request) => request.branch === branch && request.base === base && request.state === 'open',
    );
  }

  private answer<T>(call: string, value: () => T): Promise<HostAnswer<T>> {
    this.calls.push(call);

    return Promise.resolve(this.silence ?? { ok: true, value: value() });
  }

  private write<T>(
    call: Write,
    refused: NoInfer<T>,
    unknown: NoInfer<T>,
    effect: () => T,
  ): Promise<HostAnswer<T>> {
    return this.answer(call, () => {
      if (this.refuses.has(call)) {
        return refused;
      }

      const value = effect();

      return this.lost.has(call) ? unknown : value;
    });
  }
}
