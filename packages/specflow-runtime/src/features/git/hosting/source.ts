import type { ChangeRequestReference, HostingProvider } from '@nevo/specflow-contracts/specs';
import {
  fetchMergedHeads,
  fetchProjectRemote,
  listChangeRequestBranches,
  publishChangeRequestBranch,
  readChangeRequestBranch,
  readChangeRequestDraft,
  readCommitsBehind,
  readNewChangeRequest,
  readProjectHosting,
  type BranchRemoteErrorDetails,
  type ChangeRequestDraft,
  type ChangeRequestPublication,
  type MergedChange,
  type NewChangeRequest,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import type { RuntimeEnvironment } from '../../../config/local-environment';
import type {
  HostedChangeRequest,
  HostedDetails,
  HostedMerge,
  HostedRepository,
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
  /** The one each branch is about: the open one, else the newest; none for a branch without any. */
  current(
    branches: readonly string[],
  ): Promise<HostingRead<ReadonlyMap<string, HostedChangeRequest>>>;
  /** `readAt` without a `value`: the repository has no template. */
  template(): Promise<HostingRead<string | undefined>>;
  /** See `GitHostingProvider`; each is sent once. */
  create(
    input: NewChangeRequestInput,
  ): Promise<HostAnswer<HostWrite<ChangeRequestReference | 'exists'>>>;
  markReady(number: number, branch: string): Promise<HostAnswer<HostWrite<'ready'> | undefined>>;
  merge(input: MergeInput): Promise<HostAnswer<HostWrite<HostedMerge>>>;
  mergeResult(number: number, id: string): Promise<HostAnswer<HostWrite<HostedMerge>>>;
  /** What was read before is old: every next read is sent. */
  expire(): void;
}

/** The branch of a Specification and the one it is merged into. */
export interface ChangeRequestBranch {
  readonly branch: string;
  readonly integration?: string;
}

/** What the change request routes ask: the host of the project and the branches on it. */
export interface ChangeRequestSource {
  host(): Promise<ChangeRequestHost | Exclude<HostingChoice, { readonly status: 'ready' }>>;
  /** `branch` absent: it is on none of its own. `root` is its checkout. Rejects without one. */
  branchOf(specId: string): Promise<Partial<ChangeRequestBranch> & { readonly root?: string }>;
  /** Commits of the integration branch that its branch does not have, as of the last fetch. */
  behind(specId: string): Promise<number | undefined>;
  /** Whether a new one of its branch makes sense; whether one is open is for the caller to know. */
  creatable(specId: string, merged: readonly MergedChange[]): Promise<NewChangeRequest | undefined>;
  /** As `creatable`, with what the form of one starts from when it is available. */
  draft(
    specId: string,
    merged: readonly MergedChange[],
  ): Promise<ChangeRequestDraft | Exclude<NewChangeRequest, 'available'> | undefined>;
  /** Pushes the branch when the new one needs it. Rejects when it is not the one the user saw. */
  publish(publication: ChangeRequestPublication): Promise<{ readonly pushed: boolean }>;
  /** Fetches the project's remote. A failure is recorded and is the answer, not thrown. */
  fetch(): Promise<BranchRemoteErrorDetails['failure']>;
  /** Brings the commits merged from the branch that no branch of the remote has. A failure is no error. */
  fetchHeads(specId: string, merged: readonly MergedChange[]): Promise<void>;
  /** Of every active Specification `visible` lets through. */
  branches(visible: (specId: string) => boolean): Promise<ReadonlyMap<string, ChangeRequestBranch>>;
}

/** The production source: the project's remote and checkouts, and the host over the network. */
export function createEngineChangeRequestSource(
  engine: SpecFlowEngine,
  environment?: RuntimeEnvironment,
): ChangeRequestSource {
  const reads = createHostingReads(environment ? { environment } : {});
  let integrationCommit: string | undefined;

  return {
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
        repository,
        ofBranch: (branch, options) => reads.ofBranch(target, branch, options),
        lastOfBranch: (branch) => reads.lastOfBranch(target, branch),
        details: (number, branch, options) => reads.details(target, number, branch, options),
        current: (branches) => reads.current(target, branches),
        template: () => reads.template(target),
        create: (input) =>
          reads.write(target, (provider, request) => provider.create(request, input)),
        markReady: (number, branch) =>
          reads.write(target, (provider, request) => provider.markReady(request, number, branch)),
        merge: (input) =>
          reads.write(target, (provider, request) => provider.merge(request, input)),
        mergeResult: (number, id) =>
          reads.ask(target, (provider, request) => provider.mergeResult(request, number, id)),
        expire: () => {
          reads.expire();
        },
      };
    },
    branchOf: (specId) => readChangeRequestBranch(engine, specId),
    behind: (specId) => readCommitsBehind(engine, specId),
    creatable: (specId, merged) => readNewChangeRequest(engine, specId, merged),
    draft: (specId, merged) => readChangeRequestDraft(engine, specId, merged),
    publish: (publication) => publishChangeRequestBranch(engine, publication),
    fetch: async () => {
      const state = await fetchProjectRemote(engine, { fresh: true });

      return state.remote === null ? undefined : state.fetch?.failure;
    },
    fetchHeads: (specId, merged) => fetchMergedHeads(engine, specId, merged),
    branches: (visible) => listChangeRequestBranches(engine, visible),
  };
}
