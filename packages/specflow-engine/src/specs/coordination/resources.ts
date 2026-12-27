import type { ResolvedProjectHome } from '../../project/home/home';
import { listCreateJournals, type CreateJournal } from '../create/journal';
// Journal-only dependency: importing execution operations here would create an admission cycle.
import { listExecutionJournals } from '../../execution/journal';
import {
  readWorkspaceRegistry,
  resolveSpecWorkspaceId,
} from '../../project/workspace/registry/registry';
import type { WorkspaceExecutionJournal } from '../../execution/model';
import {
  SharedResourceError,
  assertClaimsAvailable,
  claimCheckOf,
  overlaps,
  ownsExecutionClaim,
  sortedResources,
  type ClaimHolder,
  type ClaimSelf,
  type ClaimSource,
  type OwnedExecutionClaim,
  type MutationResource,
} from '../durable';
import { documentChangeClaims } from '../documents/write/claim-source';
import { manualCommitClaims } from '../manual-commit/claims';
import { branchUpdateClaims } from '../branch-update/claims';
import { closeClaims } from '../lifecycle/claim-source';

// The resource algebra and the claim check live in the generic durable core; these re-exports keep
// the existing import path of Create and Close.
export { SharedResourceError, overlaps, sortedResources, type MutationResource };

/**
 * A Create in an existing checkout writes only its own Spec directory and
 * registry binding: independent Creates are compatible. A Close owns the
 * ENTIRE checkout/index and therefore excludes all such scoped Creates.
 *
 * Distinct managed worktree additions reserve independent refs and paths,
 * but a Close disposing worktree metadata excludes all in-flight additions.
 */
export function resourcesForCreate(record: CreateJournal): readonly MutationResource[] {
  const identity = ['spec:' + record.specId];
  if (record.target.kind === 'existing') {
    return sortedResources([...identity, 'checkout-scoped:' + record.target.workspaceId]);
  }

  return sortedResources([
    ...identity,
    'ref:refs/heads/' + record.target.branch.toLowerCase(),
    'worktree-path:' + record.target.workspaceRoot.toLowerCase(),
    ...(record.target.integrationDestination
      ? [
          'checkout:' + record.target.integrationDestination.workspaceId,
          'ref:refs/heads/' + record.target.integrationDestination.branch.toLowerCase(),
        ]
      : []),
    'git-worktree-admin-scoped:' + record.projectId,
  ]);
}

const createClaims: ClaimSource<CreateJournal> = {
  list: listCreateJournals,
  assertAvailable(records, requested, self) {
    for (const record of records) {
      if (self?.kind === 'create' && self.operationId === record.operationId) {
        continue;
      }

      if (record.stage === 'completed') {
        continue;
      }

      if (overlaps(requested, resourcesForCreate(record))) {
        throw new SharedResourceError(
          'RESOURCE_CONFLICT',
          'Unfinished Create reserves a conflicting checkout/ref; inspect or recover it.',
          { kind: 'create', operationId: record.operationId },
        );
      }
    }
  },
};

/**
 * The refusal of a write while an agent Session Turn holds the write claim of the checkout the write
 * goes to (`checkout:`, see the workspace execution claims): what holds it and what to do. The
 * Session is named only in the refusal's details (`ownerId`), never by its id in the words. A
 * running Turn (`admitted`, `dispatched`) refuses until it ends, its own Engine commands included. A
 * claim in `unknown` belongs to a Turn that has already ended without a verified outcome: waiting
 * does not release it, only resolving the Session does (Check outcome, or its recovery).
 */
export function agentTurnClaimMessage(phase: 'admitted' | 'dispatched' | 'unknown'): string {
  if (phase === 'unknown') {
    return (
      'An agent Session Turn ended without a verified outcome, so its ' +
      'write claim on this checkout is still held and no other Engine write to this checkout is ' +
      'admitted. Waiting does not release it: open the Session and use Check outcome, or recover ' +
      'the Session, then retry.'
    );
  }

  return (
    'An agent Session Turn holds the write claim of this checkout: no other ' +
    'Engine write to this checkout is admitted until that Turn ends, including the Task and ' +
    'document commands run inside the Turn. Retry once the Turn has ended, or stop it.'
  );
}

/**
 * The resources a write of the Specification's own state takes, as the execution claims see it: the
 * checkout the Specification is bound to (else the primary checkout), shared with other such writes
 * but excluded by an agent execution in that checkout (`checkout:`). Reads the registry (no Git).
 */
export async function specificationWriteScope(
  context: ResolvedProjectHome,
  specId: string,
): Promise<readonly MutationResource[]> {
  const registry = await readWorkspaceRegistry(context);

  return ['checkout-scoped:' + resolveSpecWorkspaceId(registry, specId)];
}

/**
 * Who asks, as the execution claims see it: a {@link ClaimSelf}, or a writer with no journal of its
 * own (a workflow kernel operation) that may only name the execution it acts for.
 */
export type ExecutionClaimSelf =
  ClaimSelf | { readonly kind?: undefined; readonly ownedExecution?: OwnedExecutionClaim };

/**
 * The unsettled execution claim that refuses `self`, if any: every unsettled claim whose resources
 * overlap `requested` (all of them when `requested` is absent: a project-wide write) except the
 * caller's own execution (`external` admission of the same operation) and the claim
 * `self.ownedExecution` names in a phase its form admits (`ownsExecutionClaim`). Pure: the order of
 * `journals` decides which conflict is reported.
 */
export function foreignExecutionClaim(
  journals: Iterable<WorkspaceExecutionJournal>,
  self: ExecutionClaimSelf | undefined,
  requested?: readonly MutationResource[],
): Extract<ClaimHolder, { kind: 'external' }> | undefined {
  for (const execution of journals) {
    const { operationId, ownerId } = execution.intent;
    if (
      execution.phase === 'settled' ||
      (requested !== undefined && !overlaps(execution.resources, requested)) ||
      (self?.kind === 'external' && self.operationId === operationId) ||
      ownsExecutionClaim(self, operationId, execution.phase)
    ) {
      continue;
    }

    return { kind: 'external', operationId, ownerId, phase: execution.phase };
  }

  return undefined;
}

/** Whether the claim an owned execution names has an unsettled journal. Pure. */
export function ownedClaimUnsettled(
  journals: Iterable<WorkspaceExecutionJournal>,
  owned: OwnedExecutionClaim,
): boolean {
  for (const execution of journals) {
    if (execution.intent.operationId === owned.operationId && execution.phase !== 'settled') {
      return true;
    }
  }

  return false;
}

/**
 * Refuses (`RESOURCE_CONFLICT`, naming the Session) while an execution claim other than the caller's
 * own is unsettled on a resource that overlaps `requested` (any claim at all when `requested` is
 * absent: a project-wide write such as the definitions install); the execution half of
 * {@link assertSharedResourcesAvailable}, independent of Git. `requested` may be a lookup (the
 * Specification's checkout, {@link specificationWriteScope}): it is only run when some other claim
 * is unsettled. Caller holds the project control lock.
 */
export async function assertNoForeignExecutionClaim(
  context: ResolvedProjectHome,
  self: ExecutionClaimSelf | undefined,
  requested?: readonly MutationResource[] | (() => Promise<readonly MutationResource[]>),
): Promise<void> {
  const journals: WorkspaceExecutionJournal[] = [];
  for await (const execution of listExecutionJournals(context, true)) {
    journals.push(execution);
  }

  // An owned write whose claim is gone is refused, never admitted as an unclaimed one. A claim that
  // is unsettled but in a phase its form does not admit is reported below as the holder.
  const owned = self?.ownedExecution;
  if (owned !== undefined && !ownedClaimUnsettled(journals, owned)) {
    throw new SharedResourceError(
      'OWNED_CLAIM_NOT_HELD',
      'The agent Turn this write belongs to is not running (its claim has ended or never started); the write is refused.',
    );
  }

  if (foreignExecutionClaim(journals, self) === undefined) {
    return;
  }

  const resources = typeof requested === 'function' ? await requested() : requested;
  const holder = foreignExecutionClaim(journals, self, resources);
  if (holder !== undefined) {
    throw new SharedResourceError('RESOURCE_CONFLICT', agentTurnClaimMessage(holder.phase), holder);
  }
}

/**
 * The unsettled execution claim on one of `requested`, for a read that does not take the project control
 * lock: a claim that settles meanwhile is skipped.
 */
export async function readExecutionClaimOn(
  context: ResolvedProjectHome,
  requested: readonly MutationResource[],
): Promise<Extract<ClaimHolder, { kind: 'external' }> | undefined> {
  const journals: WorkspaceExecutionJournal[] = [];
  for await (const execution of listExecutionJournals(context)) {
    journals.push(execution);
  }

  return foreignExecutionClaim(journals, undefined, requested);
}

/**
 * Refuses while an agent, a Close or a branch update holds one of `requested`. Narrower than
 * {@link assertSharedResourcesAvailable}: for work on a commit that already exists, which a document
 * save or a manual commit beside it does not disturb.
 */
export async function assertCheckoutNotHeld(
  context: ResolvedProjectHome,
  requested: readonly MutationResource[],
): Promise<void> {
  await assertNoForeignExecutionClaim(context, undefined, requested);
  await assertNoCloseOrUpdate(context, requested);
}

const assertNoCloseOrUpdate = (
  context: ResolvedProjectHome,
  requested: readonly MutationResource[],
): Promise<void> =>
  assertClaimsAvailable(
    context,
    [claimCheckOf(closeClaims), claimCheckOf(branchUpdateClaims)],
    requested,
    undefined,
  );

/**
 * What {@link assertCheckoutNotHeld} refuses for, for a read that does not take the project control
 * lock. Claims that cannot be read count as an operation: nothing is admitted then either.
 */
export async function readCheckoutHolder(
  context: ResolvedProjectHome,
  requested: readonly MutationResource[],
): Promise<'agent' | 'operation' | undefined> {
  try {
    if ((await readExecutionClaimOn(context, requested)) !== undefined) {
      return 'agent';
    }

    await assertNoCloseOrUpdate(context, requested);

    return undefined;
  } catch {
    return 'operation';
  }
}

/**
 * Cross-slice durable admission, invoked only while holding the short Project
 * Home control lock. Journals themselves are the claim records; there is no
 * secondary reservation store and no PID/TTL-based recovery. Creates are checked
 * before Closes, and both before document changes, manual commits and branch updates.
 */
export async function assertSharedResourcesAvailable(
  context: ResolvedProjectHome,
  requested: readonly MutationResource[],
  self?: ClaimSelf,
): Promise<void> {
  await assertNoForeignExecutionClaim(context, self, requested);

  await assertClaimsAvailable(
    context,
    [
      claimCheckOf(createClaims),
      claimCheckOf(closeClaims),
      claimCheckOf(documentChangeClaims),
      claimCheckOf(manualCommitClaims),
      claimCheckOf(branchUpdateClaims),
    ],
    requested,
    self,
  );
}
