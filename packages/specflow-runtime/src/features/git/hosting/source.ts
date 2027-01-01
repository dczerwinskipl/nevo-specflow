import type { ChangeRequestReference, HostingProvider } from '@nevo/specflow-contracts/specs';
import {
  assertBranchWritable,
  assertNoSpecificationHere,
  BranchRemoteError,
  closeInProgress,
  fetchMergedHeads,
  fetchProjectRemote,
  listChangeRequestBranches,
  NewChangeRequestError,
  publishChangeRequestBranch,
  pushBranch,
  readChangeRequestBranch,
  readChangeRequestDraft,
  readClosingsOf,
  readCommitsBehind,
  readNewChangeRequest,
  readProjectHosting,
  readProposedRanges,
  readProposedWork,
  whileNoSpecificationHere,
  type BranchPushRequest,
  type BranchPushResult,
  type BranchRef,
  type BranchRemoteErrorDetails,
  type ChangeRequestDraft,
  type ChangeRequestPublication,
  type CommitRange,
  type IntegratedWork,
  type MergedChange,
  type MergedFacts,
  type NewChangeRequest,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import type { RuntimeEnvironment } from '../../../config/local-environment';
import type {
  HostCapabilities,
  HostedChangeRequest,
  HostedClosing,
  HostedDetails,
  HostedMerge,
  HostedMerges,
  HostedProject,
  HostedRepository,
  HostedSquashMessage,
  HostWrite,
  MergeInput,
  NewChangeRequestInput,
} from './port';
import {
  createHostingReads,
  type HostAnswer,
  type HostedBranch,
  type HostingRead,
  type LastRead,
} from './reads';
import { chooseHosting, type HostingChoice } from './registry';

/** The project's repository on its Git host. */
export interface ChangeRequestHost {
  readonly status: 'ready';
  readonly provider: HostingProvider;
  readonly capabilities: HostCapabilities;
  readonly repository: HostedRepository;
  /** See `HostingReads`. */
  ofBranch(
    branch: string,
    options?: { readonly fresh?: boolean },
  ): Promise<HostingRead<HostedBranch>>;
  lastOfBranch(branch: string): LastRead<HostedBranch> | undefined;
  /** `readAt` without a `value`: the branch has none with this number. */
  details(
    number: number,
    branch: string,
    options?: { readonly fresh?: boolean },
  ): Promise<HostingRead<HostedDetails | undefined>>;
  squashMessage(
    number: number,
    branch: string,
  ): Promise<HostingRead<HostedSquashMessage | undefined>>;
  /** The one each branch is about: the open one, else the newest; none for a branch without any. */
  current(
    branches: readonly string[],
  ): Promise<HostingRead<ReadonlyMap<string, HostedChangeRequest>>>;
  /** All open change requests, and CI of the branch `integration` of a project that has one. */
  project(integration: string | undefined): Promise<HostingRead<HostedProject>>;
  /** What was merged from each of `branches`. */
  merged(branches: readonly string[]): Promise<HostingRead<HostedMerges>>;
  /** `readAt` without a `value`: the repository has no template. */
  template(): Promise<HostingRead<string | undefined>>;
  /** See `GitHostingProvider`; each is sent once. */
  create(
    input: NewChangeRequestInput,
  ): Promise<HostAnswer<HostWrite<ChangeRequestReference | 'exists'>>>;
  markReady(number: number, branch: string): Promise<HostAnswer<HostWrite<'ready'> | undefined>>;
  merge(input: MergeInput): Promise<HostAnswer<HostWrite<HostedMerge>>>;
  mergeResult(number: number, id: string): Promise<HostAnswer<HostWrite<HostedMerge>>>;
  close(
    number: number,
    headCommit: string,
  ): Promise<HostAnswer<HostWrite<HostedClosing> | undefined>>;
  /** What was read before is old: every next read is sent. */
  expire(): void;
}

/** A branch of the repository by its name. */
export type NamedBranch = Exclude<BranchRef, string>;

/** The branch of a Specification and the one it is merged into. */
export interface ChangeRequestBranch {
  readonly branch: string;
  readonly integration?: string;
}

/** The host of the project and what a read about a branch on it needs, whoever made the branch. */
export interface BranchesOnHost<Ref> {
  host(): Promise<ChangeRequestHost | Exclude<HostingChoice, { readonly status: 'ready' }>>;
  /** `branch` absent: it is on none of its own. `root` is its checkout. Rejects without one. */
  branchOf(ref: Ref): Promise<Partial<ChangeRequestBranch> & { readonly root?: string }>;
  /** Commits of the integration branch that its branch does not have, as of the last fetch. */
  behind(ref: Ref): Promise<number | undefined>;
  /**
   * What each one brings, in their order; `undefined` when it cannot be read in this repository. The
   * link to it on the host stays, so a failure is no error.
   */
  ranges(
    ref: Ref,
    changes: readonly Pick<HostedChangeRequest, 'baseCommit' | 'headCommit'>[],
  ): Promise<readonly (CommitRange | undefined)[]>;
  /** Brings the commits merged from the branch that no branch of the remote has. A failure is no error. */
  fetchHeads(ref: Ref, merged: readonly MergedChange[]): Promise<void>;
}

/** What a push and a new change request of a branch need, whoever made it. */
export interface BranchWrites<Ref> extends BranchesOnHost<Ref> {
  /** Whether a new one of its branch makes sense; whether one is open is for the caller to know. */
  creatable(ref: Ref, merged: readonly MergedChange[]): Promise<NewChangeRequest | undefined>;
  /** As `creatable`, with what the form of one starts from when it is available. */
  draft(
    ref: Ref,
    merged: readonly MergedChange[],
  ): Promise<ChangeRequestDraft | Exclude<NewChangeRequest, 'available'> | undefined>;
  /**
   * Pushes the branch: every push of the Runtime goes through here or `publish`. What the host said
   * before is old after either one, unless surely nothing was sent.
   */
  push(request: BranchPushRequest): Promise<BranchPushResult>;
  /**
   * Pushes the branch when the new one needs it, and calls `onPush` before that. Rejects when it is not
   * the one the user saw.
   */
  publish(
    publication: ChangeRequestPublication,
    onPush?: () => void,
  ): Promise<{ readonly pushed: boolean }>;
  /** Fetches the project's remote. A failure is recorded and is the answer, not thrown. */
  fetch(): Promise<BranchRemoteErrorDetails['failure']>;
}

/** The same for a branch by its name, which can be one that SpecFlow does not write to. */
export interface NamedBranchWrites extends BranchWrites<NamedBranch> {
  /**
   * Rejects with `BRANCH_BLOCKED` for the integration branch, a protected one, one of a Specification
   * and one with a name that SpecFlow does not take.
   */
  assertWritable(ref: NamedBranch): Promise<void>;
  /**
   * For what only the host does, a merge and the end of a draft: rejects with `BRANCH_BLOCKED` when the
   * page of a Specification can do that, or while a Close of one has still something to do.
   */
  assertNoSpecificationHere(ref: NamedBranch): Promise<void>;
  /** `action` under the control lock, after the same check there. */
  whileNoSpecificationHere<T>(ref: NamedBranch, action: () => Promise<T>): Promise<T>;
  /** Whether the integration branch has the work of an open change request, as of the last fetch. */
  proposedWork(
    ref: NamedBranch,
    change: Pick<HostedChangeRequest, 'base' | 'baseCommit' | 'headCommit'>,
    merged: MergedFacts,
  ): Promise<IntegratedWork>;
}

/** What the change request routes ask, of a Specification's branch by its id. */
export interface ChangeRequestSource extends BranchWrites<string> {
  /** The same for a branch by its name. Absent: the routes by name answer 503. */
  readonly named?: NamedBranchWrites;
  /** The branch a Specification that is closed now was made on; `undefined`: `branchOf` tells it. */
  closedBranchOf(specId: string): Promise<ChangeRequestBranch | undefined>;
  /**
   * From the start of a Close until it is cancelled or over. SpecFlow alone settles the change requests
   * of the branch then. `false` also when that cannot be read: a damaged journal, which can be of any
   * Specification, must not keep somebody from a merge that a Close only makes needless.
   */
  isBeingClosed(specId: string): Promise<boolean>;
  /** Of every active Specification `visible` lets through. */
  branches(visible: (specId: string) => boolean): Promise<ReadonlyMap<string, ChangeRequestBranch>>;
}

/** The remote has nothing new. After `PUSH_FAILED` that is not known. */
const isRefusal = (error: unknown): boolean =>
  error instanceof NewChangeRequestError ||
  (error instanceof BranchRemoteError && error.code !== 'PUSH_FAILED');

/** The production source: the project's remote and checkouts, and the host over the network. */
export function createEngineChangeRequestSource(
  engine: SpecFlowEngine,
  environment?: RuntimeEnvironment,
): ChangeRequestSource {
  const reads = createHostingReads(environment ? { environment } : {});
  let integrationCommit: string | undefined;

  async function expiringAfter<T extends { readonly pushed: boolean }>(push: Promise<T>) {
    let mayHaveArrived = true;
    try {
      const result = await push;
      mayHaveArrived = result.pushed;

      return result;
    } catch (error) {
      mayHaveArrived = !isRefusal(error);

      throw error;
    } finally {
      if (mayHaveArrived) {
        try {
          reads.expire();
        } catch {
          // The push is what counts, and the answers get old by themselves.
        }
      }
    }
  }

  const writes: BranchWrites<BranchRef> = {
    async host() {
      const hosting = await readProjectHosting(engine);
      const choice = chooseHosting(hosting);
      if (choice.status !== 'ready') {
        return choice;
      }

      // A fetch, by whomever, brought new commits: the host may have merged one of the branches.
      if (hosting.integrationCommit !== integrationCommit) {
        integrationCommit = hosting.integrationCommit;
        reads.expire();
      }

      const { provider, repository } = choice;
      const target = { provider, repository, settings: hosting.settings };

      return {
        status: 'ready',
        provider: provider.identity,
        capabilities: choice.capabilities,
        repository,
        ofBranch: (branch, options) => reads.ofBranch(target, branch, options),
        lastOfBranch: (branch) => reads.lastOfBranch(target, branch),
        details: (number, branch, options) => reads.details(target, number, branch, options),
        squashMessage: (number, branch) => reads.squashMessage(target, number, branch),
        current: (branches) => reads.current(target, branches),
        project: (integration) => reads.project(target, integration),
        merged: (branches) => reads.merged(target, branches),
        template: () => reads.template(target),
        create: (input) =>
          reads.write(target, (provider, request) => provider.create(request, input)),
        markReady: (number, branch) =>
          reads.write(target, (provider, request) => provider.markReady(request, number, branch)),
        merge: (input) =>
          reads.write(target, (provider, request) => provider.merge(request, input)),
        mergeResult: (number, id) =>
          reads.ask(target, (provider, request) => provider.mergeResult(request, number, id)),
        close: (number, headCommit) =>
          reads.write(target, (provider, request) => provider.close(request, number, headCommit)),
        expire: () => {
          reads.expire();
        },
      };
    },
    branchOf: (ref) => readChangeRequestBranch(engine, ref),
    behind: (ref) => readCommitsBehind(engine, ref),
    ranges: (ref, changes) =>
      readProposedRanges(
        engine,
        ref,
        changes.map(({ baseCommit: base, headCommit: head }) => ({ base, head })),
      ).catch(() => []),
    fetchHeads: (ref, merged) => fetchMergedHeads(engine, ref, merged),
    creatable: (ref, merged) => readNewChangeRequest(engine, ref, merged),
    draft: (ref, merged) => readChangeRequestDraft(engine, ref, merged),
    push: (request) => expiringAfter(pushBranch(engine, request)),
    publish: (publication, onPush) =>
      expiringAfter(publishChangeRequestBranch(engine, publication, onPush)),
    fetch: async () => {
      const state = await fetchProjectRemote(engine, { fresh: true });

      return state.remote === null ? undefined : state.fetch?.failure;
    },
  };

  return {
    ...writes,
    named: {
      ...writes,
      assertWritable: (ref) => assertBranchWritable(engine, ref),
      assertNoSpecificationHere: (ref) => assertNoSpecificationHere(engine, ref),
      whileNoSpecificationHere: (ref, action) => whileNoSpecificationHere(engine, ref, action),
      proposedWork: (ref, { base, baseCommit, headCommit }, merged) =>
        readProposedWork(engine, ref, { base, baseCommit, headCommit }, merged),
    },
    async closedBranchOf(specId) {
      const { closed: { branch, integration } = {} } = await readClosingsOf(engine, specId);

      return branch === undefined
        ? undefined
        : { branch, ...(integration !== undefined ? { integration } : {}) };
    },
    isBeingClosed: (specId) => closeInProgress(engine, specId).catch(() => false),
    branches: (visible) => listChangeRequestBranches(engine, visible),
  };
}
