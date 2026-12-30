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
import { readNewChangeRequest, type NewChangeRequest } from '../../change-requests';
import { notIntegrated } from '../admission/refusals';
import { closedFolderName } from '../cleanup/plan';
import {
  CloseOperationError,
  explainedRefusal,
  type CloseArchiveRequest,
  type GitClosePlan,
  type NotIntegrated,
} from '../model';
import { readArchiveOnMain, recordArchive, type RecordedArchive } from './archive-tree';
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

  const main = await requireIntegrated(engine, plan);
  const { root, head } = plan.source;
  const { archiveTree, activeFiles } = await recordUnchanged(root, plan);
  if (
    (await readArchiveOnMain(root, { slug: plan.slug, archiveTree }, { main, head })) !==
    'to-archive'
  ) {
    throw notIntegrated({ reason: 'specification-changed-in-main', branch: plan.targetBranch! });
  }

  return {
    startedAt: new Date().toISOString(),
    startedBy,
    since: main,
    archiveTree,
    activeFiles,
    branch: archiveBranch(await closedFolderName(plan), plan.operationId),
  };
}

/** The branch is where the proof saw it; a commit made since is not in the integration branch. */
export async function requireSourceUnchanged({ source }: GitClosePlan): Promise<void> {
  const [branch, head] = await Promise.all([
    attachedBranch(source.root),
    resolveCommit(source.root, 'HEAD'),
  ]);
  if (branch !== source.branch || head !== source.head) {
    throw new CloseOperationError('CLOSE_CONFLICT', 'The branch changed meanwhile. Check again.');
  }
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

/**
 * The commit of the integration branch of the remote that has everything of the branch, fetched now.
 * Refused with one `NotIntegratedReason` when that is not proved: what cannot be told is not
 * integrated.
 */
export async function requireIntegrated(
  engine: SpecFlowEngine,
  { source, specId, targetBranch }: GitClosePlan,
): Promise<string> {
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

  const main = await resolveCommit(source.root, remoteBranchRef(fetched.remote.name, branch));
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

  const integration = compared?.integration.state ?? 'unknown';
  if (integration === 'integrated') {
    return main;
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
    reason: answer.reason === 'signed-out' ? 'signed-out' : 'host-silent',
    branch,
    ...(answer.retryAt !== undefined ? { retryAt: answer.retryAt } : {}),
  });
}

async function openRequest(
  host: ClosingHost,
  branch: string,
  base: string,
): Promise<ClosingRequest | undefined> {
  return answered(await host.requests(branch), base).find(
    (request) => request.state === 'open' && request.base === base,
  );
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
  readonly integration: 'changes' | 'unknown';
  /** The open change request of the branch into `branch`. */
  readonly open: Pick<ClosingRequest, 'number' | 'url'> | undefined;
  readonly published: BranchRemoteState;
  readonly next: NewChangeRequest | undefined;
  readonly canCreate: boolean;
}): NotIntegrated {
  const own = published.remote === null ? undefined : published.branch;
  const isBehind = own?.state === 'to-pull' || own?.state === 'diverged';
  // Newer records of SpecFlow alone go with the archive.
  const isToPush = own !== undefined && own.outgoing.code > 0;
  if (open !== undefined) {
    return {
      branch,
      reason: isBehind ? 'pull-first' : isToPush ? 'push-first' : 'request-open',
      changeRequest: { number: open.number, url: open.url },
    };
  }

  if (integration === 'unknown') {
    return { branch, reason: 'unknown' };
  }

  switch (next) {
    case 'available':
      return {
        branch,
        reason: canCreate ? 'request-missing' : isToPush ? 'push-first' : 'merge-by-hand',
      };
    case 'agent-working':
    case 'pull-first':
    case 'update-first':
      return { branch, reason: next };
    case 'nothing-new':
      return { branch, reason: 'taken-back' };
    case undefined:
      // It cannot be pushed or proposed now, and nothing here says why.
      return { branch, reason: isToPush ? 'push-first' : 'unknown' };
  }
}
