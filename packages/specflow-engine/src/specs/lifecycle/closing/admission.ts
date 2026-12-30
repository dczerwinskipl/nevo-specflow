import { isDeepStrictEqual } from 'node:util';

import type { SpecFlowEngine } from '../../../application';
import { GitCapabilityError } from '../../../git/errors';
import { remoteBranchRef } from '../../../version-control/git/refs';
import {
  fetchMergedHeads,
  fetchProjectRemote,
  readBranchRemoteState,
  type BranchRemoteState,
} from '../../branch-remote';
import {
  attachedBranch,
  BranchUpdateError,
  resolveCommit,
  type MergedFacts,
} from '../../branch-update';
import { readBranchComparison } from '../../branch-update/comparison';
import type { BranchIntegration } from '../../branch-update/comparison-model';
import { mergeBase } from '../../branch-update/git';
import {
  hasCodeElsewhere,
  readNewChangeRequest,
  type NewChangeRequest,
} from '../../change-requests';
import { notIntegrated } from '../admission/refusals';
import { planArchiveMove } from '../archive-effects';
import { closedFolderName } from '../cleanup/plan';
import {
  CloseOperationError,
  explainedRefusal,
  REPOSITORY_PATHS_NAMED,
  type CloseArchiveInventory,
  type CloseArchiveRequest,
  type CloseBranchRequest,
  type GitClosePlan,
  type NotIntegrated,
} from '../model';
import {
  findArchiveOnMain,
  readArchiveOnMain,
  recordArchive,
  type RecordedArchive,
  type SpecificationArchive,
} from './archive-tree';
import type { ClosingHost, ClosingPort, ClosingRequest, HostAnswer } from './host';

/** The Engine with the host's side of a Close through a change request. */
export const withClosing = (engine: SpecFlowEngine, closing: ClosingPort): SpecFlowEngine => ({
  ...engine,
  closing,
});

/**
 * What an admitted Close through a change request starts with: the proof that everything of the branch
 * is in the integration branch of the remote, as of a fetch and a host read made now, and the recorded
 * archive. Uses the network, so never under the control lock; changes nothing but Git objects.
 */
export async function startArchiveRequest(
  engine: SpecFlowEngine,
  plan: GitClosePlan,
  startedBy: string | undefined,
): Promise<CloseArchiveRequest> {
  if (startedBy === undefined || startedBy === '') {
    throw new CloseOperationError('CLOSE_INVALID', 'Nobody is named as the one who closes.');
  }

  const { main, branchRequest } = await requireIntegrated(engine, plan);
  const { root, head } = plan.source;
  const { archiveTree, activeFiles } = await recordUnchanged(root, plan);
  const since = await startOf(plan, { slug: plan.slug, archiveTree }, { main, head });

  return {
    startedAt: new Date().toISOString(),
    startedBy,
    since,
    archiveTree,
    activeFiles,
    branch: archiveBranch(await closedFolderName(plan), plan.operationId),
    ...(branchRequest !== undefined ? { branchRequest } : {}),
  };
}

/**
 * The commit after which the integration branch gets the archive. That is `main`, unless it has exactly
 * this archive already: a merge that came after its closing was cancelled. Then the closing starts
 * before that merge, finds it, and has nothing left to propose.
 */
async function startOf(
  { source, targetBranch }: GitClosePlan,
  archive: SpecificationArchive,
  { main, head }: { readonly main: string; readonly head: string },
): Promise<string> {
  const branch = targetBranch!;
  switch (await readArchiveOnMain(source.root, archive, { main, head })) {
    case 'to-archive':
      return main;
    case 'active-changed':
      throw notIntegrated({ reason: 'specification-changed-in-main', branch });
    case 'archived': {
      const since = await mergeBase(source.root, main, head);
      if (
        since !== undefined &&
        (await findArchiveOnMain(source.root, archive, { main, since })) !== undefined
      ) {
        return since;
      }

      break;
    }

    case 'other-archive':
      break;
  }

  throw notIntegrated({ reason: 'other-archive-in-main', branch });
}

/** The proof and the recorded archive are of the checkout as it is now, also under the control lock. */
export async function requireSourceUnchanged(
  plan: GitClosePlan,
  activeFiles: readonly CloseArchiveInventory[],
): Promise<void> {
  if (!(await isSourceUnchanged(plan, activeFiles))) {
    throw new CloseOperationError('CLOSE_CONFLICT', 'The branch changed meanwhile. Check again.');
  }
}

/**
 * Whether the checkout is on the commit the closing started with and has the files of the Specification
 * that went into the archive. Files that cannot be read are changed ones.
 */
export async function isSourceUnchanged(
  plan: GitClosePlan,
  activeFiles: readonly CloseArchiveInventory[],
): Promise<boolean> {
  const { root, branch, head } = plan.source;
  const [branchNow, headNow, files] = await Promise.all([
    attachedBranch(root),
    resolveCommit(root, 'HEAD'),
    planArchiveMove(root, plan).then(
      ({ move }) => move.files,
      () => undefined,
    ),
  ]);

  return branchNow === branch && headNow === head && isDeepStrictEqual(files, activeFiles);
}

/** Of nobody else: it ends with the operation, so no other Close pushes to it. */
export const archiveBranch = (name: string, operationId: string): string =>
  `specflow/archive-${name.toLowerCase().slice(0, 100)}-${operationId.slice(0, 8)}`;

async function recordUnchanged(root: string, plan: GitClosePlan): Promise<RecordedArchive> {
  try {
    return await recordArchive(root, { ...plan, head: plan.source.head });
  } catch (error) {
    // Somebody saved a file while it was stored.
    if (error instanceof GitCapabilityError && error.code === 'COMMIT_BLOCKED') {
      throw new CloseOperationError(
        'CLOSE_CONFLICT',
        'The files of the Specification changed meanwhile. Check again.',
      );
    }

    throw error;
  }
}

interface Integrated {
  /** The commit of the integration branch of the remote that has everything of the branch. */
  readonly main: string;
  readonly branchRequest?: CloseBranchRequest;
}

/**
 * The proof that everything of the branch is in the integration branch of the remote, fetched now.
 * Refused with one `NotIntegratedReason` when that is not proved: what cannot be told is not
 * integrated.
 */
export async function requireIntegrated(
  engine: SpecFlowEngine,
  { source, specId, targetBranch }: GitClosePlan,
): Promise<Integrated> {
  const branch = targetBranch!;
  if (engine.closing === undefined) {
    throw explainedRefusal(
      'CLOSE_UNAVAILABLE',
      'This program cannot ask the Git host. Close the Specification from the SpecFlow UI.',
    );
  }

  const fetched = await fetchProjectRemote(engine, { fresh: true });
  if (fetched.remote === null) {
    throw notIntegrated({ reason: 'no-remote', branch });
  }

  const failure = fetched.fetch?.failure;
  if (failure !== undefined) {
    throw notIntegrated({ reason: 'not-fetched', branch, failure: failure.kind });
  }

  const refOf = (name: string) => remoteBranchRef(fetched.remote.name, name);
  const main = await resolveCommit(source.root, refOf(branch));
  if (main === undefined) {
    throw notIntegrated({ reason: 'no-integration-branch', branch });
  }

  const host = await engine.closing.host();
  const { changeRequests } = host.capabilities;
  // Nobody can say what was merged at a host SpecFlow cannot read.
  const merged: MergedFacts = changeRequests
    ? answered(await host.merged([source.branch]), branch)
    : 'unknown';
  const known = merged === 'unknown' ? [] : merged;
  await fetchMergedHeads(engine, specId, known, { retryAfterMs: 0 });
  const compared = await compare(engine, specId, merged);
  if (compared !== undefined && (compared.head !== source.head || compared.tip !== main)) {
    throw new CloseOperationError('CLOSE_CONFLICT', 'The branch changed meanwhile. Check again.');
  }

  const integration = compared?.integration ?? { state: 'unknown' };
  if (integration.state === 'integrated') {
    const theirs = await resolveCommit(source.root, refOf(source.branch));
    if (
      theirs !== undefined &&
      (await hasCodeElsewhere(source.root, theirs, {
        head: source.head,
        integration: branch,
        baseCommit: main,
        merged: known,
      }))
    ) {
      throw notIntegrated({ reason: 'pull-first', branch });
    }

    const request =
      theirs !== undefined && changeRequests
        ? await stillOpen(host, { branch: source.branch, base: branch, headCommit: theirs })
        : undefined;

    return { main, ...(request !== undefined ? { branchRequest: request } : {}) };
  }

  const open = changeRequests ? await openRequest(host, source.branch, branch) : undefined;
  const [published, next] = await Promise.all([
    readBranchRemoteState(engine, specId, { commits: false, merged: known }),
    readNewChangeRequest(engine, specId, known),
  ]);

  throw notIntegrated(
    whyNotIntegrated({ branch, integration, open, published, next, canCreate: changeRequests }),
  );
}

/** `undefined`: the branches cannot be compared. */
async function compare(engine: SpecFlowEngine, specId: string, merged: MergedFacts) {
  try {
    return await readBranchComparison(engine, specId, merged);
  } catch (error) {
    if (error instanceof BranchUpdateError) {
      return undefined;
    }

    throw error;
  }
}

function answered<T>(answer: HostAnswer<T>, branch: string): T {
  if (answer.ok) {
    return answer.value;
  }

  throw notIntegrated({
    reason: answer.reason === 'silent' ? 'host-silent' : answer.reason,
    branch,
    ...(answer.retryAt !== undefined ? { retryAt: answer.retryAt } : {}),
  });
}

async function openRequest(
  host: ClosingHost,
  branch: string,
  base: string,
): Promise<ClosingRequest | undefined> {
  return openInto(answered(await host.requests(branch), base), base);
}

const openInto = (requests: readonly ClosingRequest[], base: string): ClosingRequest | undefined =>
  requests.find((request) => request.state === 'open' && request.base === base);

/**
 * The open change request the closing closes later, with the commit that was compared. Everything of it
 * is integrated, so a host that does not answer about it is no reason against the Close.
 */
async function stillOpen(
  host: ClosingHost,
  {
    branch,
    base,
    headCommit,
  }: { readonly branch: string; readonly base: string; readonly headCommit: string },
): Promise<CloseBranchRequest | undefined> {
  const read = await host.requests(branch);
  const open = read.ok ? openInto(read.value, base) : undefined;

  return open && { number: open.number, url: open.url, headCommit };
}

interface Unknown {
  readonly state: 'unknown';
}

/** The one thing to do first, in the order of the rule that names the next action. */
export function whyNotIntegrated({
  branch,
  integration,
  open,
  published,
  next,
  canCreate,
}: {
  readonly branch: string;
  readonly integration: Extract<BranchIntegration, { readonly state: 'changes' }> | Unknown;
  /** The open change request of the branch into `branch`. */
  readonly open: Pick<ClosingRequest, 'number' | 'url'> | undefined;
  readonly published: BranchRemoteState;
  readonly next: NewChangeRequest | undefined;
  readonly canCreate: boolean;
}): NotIntegrated {
  const { branch: own, blockers } =
    published.remote === null ? { branch: undefined, blockers: [] } : published;
  const isBehind = own?.state === 'to-pull' || own?.state === 'diverged';
  // Also what another branch of the remote has: a merge of this one leaves it out all the same.
  const leftOut = own?.missing ?? own?.outgoing ?? { code: 0, records: 0 };
  // Newer records of SpecFlow alone go with the archive.
  const isToPush = leftOut.code > 0;
  if (open !== undefined) {
    return {
      branch,
      // What only the remote has is in the change request already.
      reason: isToPush ? (isBehind ? 'pull-first' : 'push-first') : 'request-open',
      changeRequest: { number: open.number, url: open.url },
    };
  }

  const isThere = own !== undefined && own.state !== 'unpublished';
  const toMerge = isToPush || !isThere ? 'push-first' : 'merge-by-hand';
  if (integration.state === 'unknown') {
    // Nobody says what was merged at such a host, but a branch that is there can still be merged.
    return { branch, reason: canCreate || !isThere ? 'unknown' : toMerge };
  }

  switch (next) {
    case 'available':
      return { branch, reason: canCreate ? 'request-missing' : toMerge };
    case 'agent-working':
    case 'pull-first':
    case 'update-first':
      return { branch, reason: next };
    case 'nothing-new': {
      if (integration.takenBack !== undefined) {
        return { branch, reason: 'taken-back' };
      }

      const { paths, total } = integration;

      return leftOut.records > 0
        ? { branch, reason: 'push-first' }
        : {
            branch,
            reason: 'records-missing',
            paths: paths.slice(0, REPOSITORY_PATHS_NAMED),
            count: total,
          };
    }

    case undefined: {
      // It cannot be pushed or proposed now.
      const [blocker] = blockers;
      if (blocker !== undefined) {
        const { kind, summary, remedy } = blocker;

        return { branch, reason: 'push-blocked', blocker: { kind, summary, remedy } };
      }

      return { branch, reason: isToPush ? 'push-first' : 'unknown' };
    }
  }
}
