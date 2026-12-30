import type { SpecFlowEngine } from '../../../application';
import { GitCapabilityError } from '../../../git/errors';
import { executeGit } from '../../../git/process';
import { publishCloseCheckpoint } from '../close/checkpoint';
import {
  inspectRegisteredWorkspace,
  readWorkspaceRegistry,
  type WorkspaceRegistration,
  type WorkspaceRegistry,
} from '../../../project/workspace/registry/registry';
import { FilesInTheWayError } from '../../../version-control/git/checked-out-branch';
import {
  inspectGitIntegrationEvidence,
  publishGitFastForward,
  verifyGitPathContentEquivalent,
  verifyGitTreePathEquivalent,
  verifyPublishedGitCheckout,
} from '../../../version-control/git/integration';
import { awaitGitRefLocks, REF_LOCK_CONTENDED } from '../../../version-control/git/ref-locks';
import { readProjectGitPolicy } from '../../../version-control/worktrees/config';
import { readWorkspaceSpecification, listWorkspaceSpecifications } from '../../repository';
import { ignoredFileRefusal } from '../admission/refusals';
import { inspectCloseGitIntegration } from './integration';
import { disabledIntegrationHooksDirectory, requireRecordedDivergentCandidate } from './scratch';
import { readCloseJournal } from '../journal/store';
import {
  CloseOperationError,
  REPOSITORY_PATHS_NAMED,
  type CloseJournal,
  type CloseCheckoutEvidence,
  type CloseWorkspaceEvidence,
} from '../model';
import { inspectCleanGitWorkspace, removedWorktreeFolders } from '../preflight';

function conflict(message: string): CloseOperationError {
  return new CloseOperationError('CLOSE_CONFLICT', message);
}

function recovery(message: string): CloseOperationError {
  return new CloseOperationError('CLOSE_RECOVERY_REQUIRED', message);
}

async function unfinishedMerge(
  { root, branch }: { readonly root: string; readonly branch: string },
  commit: string,
): Promise<CloseOperationError> {
  const later = await executeGit(root, [
    'rev-list',
    '--max-count=1',
    '--ancestry-path',
    commit + '..refs/heads/' + branch,
  ]).catch(() => undefined);
  const laterCommits = later?.exitCode === 0 && later.stdout.trim() !== '';

  return new CloseOperationError(
    'CLOSE_RECOVERY_REQUIRED',
    laterCommits
      ? `The merge is already in ${branch}, with later commits on top. Create a branch that keeps them, then move ${branch} back to commit ${commit} and finish the Close.`
      : `The merge into ${branch} is not confirmed. Its checkout has to be on commit ${commit} without other changes. Then finish the Close.`,
    {
      explained: true,
      unfinishedMerge: { branch, commit, ...(laterCommits ? { laterCommits } : {}) },
    },
  );
}

/**
 * Why the publication of `published` failed. When Git would have had to overwrite files it changed
 * nothing: the intent goes back to `before`, so the Close is released like one refused before it.
 * Any other failure or lost child process is NOT evidence of no side effects.
 */
async function failedPublication(
  engine: SpecFlowEngine,
  error: unknown,
  {
    before,
    published,
    target,
    commit,
  }: {
    readonly before: CloseJournal;
    readonly published: CloseJournal;
    readonly target: CloseWorkspaceEvidence;
    readonly commit: string;
  },
): Promise<CloseOperationError> {
  if (error instanceof FilesInTheWayError) {
    const isBack = await persistStage(engine, published, before).then(
      () => true,
      () => false,
    );
    if (isBack) {
      return ignoredFileRefusal(error, target.branch);
    }
  }

  return unfinishedMerge(target, commit);
}

/** Refuses with `unfinishedMerge` when the target checkout is not proven to be on `commit`. */
export async function provingMerge<T>(
  target: { readonly root: string; readonly branch: string },
  commit: string,
  proof: () => Promise<T>,
): Promise<T> {
  try {
    return await proof();
  } catch {
    throw await unfinishedMerge(target, commit);
  }
}

/**
 * The registrations of the checkouts a Close uses, as it pinned them. From its publication on, a Close
 * does not depend on other changes of the registry: its claims keep its branches, checkouts and
 * bindings, and the rebind compares the bindings again under the lock.
 */
export function requirePinnedWorkspaces(
  registry: WorkspaceRegistry,
  plan: CloseJournal['plan'],
): { readonly source: WorkspaceRegistration; readonly target: WorkspaceRegistration } {
  const pinned = (expected: CloseCheckoutEvidence | undefined) =>
    registry.workspaces.find(
      (item) =>
        item.workspaceId === expected?.workspaceId &&
        item.root === expected.root &&
        item.instanceId === expected.instanceId,
    );
  const source = pinned(plan.source);
  const target = pinned(plan.target);
  if (!source || !target) {
    throw conflict('Pinned workspace registration changed after Git publication.');
  }

  return { source, target };
}

/**
 * Before the publication intent is recorded: waits, bounded, until no other Git process (an agent's
 * Git command in another worktree, ADR 0028) holds a lock the fast-forward needs. When the wait
 * runs out the Close is refused with `CLOSE_CONFLICT` naming the lock; the target was not changed, so
 * the Close is released.
 */
async function awaitPublicationLocks(target: { readonly root: string; readonly branch: string }) {
  try {
    await awaitGitRefLocks(target.root, target.branch);
  } catch (error) {
    if (error instanceof GitCapabilityError && error.reason === REF_LOCK_CONTENDED) {
      throw new CloseOperationError('CLOSE_CONFLICT', error.message);
    }

    throw error;
  }
}

/** Every canonical occupant must retain identical committed subtree bytes. */
async function verifyCloseSpecificationTrees(
  record: CloseJournal,
  sourceCommit: string,
  targetCommit: string,
): Promise<void> {
  const destination = record.plan.target;
  if (!destination) {
    throw recovery('Missing verified integration destination.');
  }

  const specs = record.plan.occupants ?? [
    {
      slug: record.plan.slug,
      location: record.archive ? ('archive' as const) : record.plan.location,
    },
  ];
  for (const spec of specs) {
    await verifyGitTreePathEquivalent(
      destination.root,
      sourceCommit,
      targetCommit,
      'specs/' + spec.location + '/' + spec.slug,
    );
  }
}

async function requireCurrentAdmission(
  engine: SpecFlowEngine,
  record: CloseJournal,
): Promise<void> {
  const registry = await readWorkspaceRegistry(engine.context);
  const published =
    record.stage === 'integration-publish-initiated' || record.stage === 'integration-verified';
  if (published) {
    requirePinnedWorkspaces(registry, record.plan);
  } else if (registry.revision !== record.plan.registryRevision) {
    throw conflict('Workspace registry changed after Close reservation.');
  }

  if (record.plan.configRevision) {
    const { policy, revision } = await readProjectGitPolicy(engine.context);
    if (
      (published ? !policy.enabled : revision !== record.plan.configRevision) ||
      policy.integrationTargetBranch !== record.plan.targetBranch
    ) {
      throw conflict('Pinned integration target policy changed.');
    }
  } else {
    const source = registry.workspaces.find(
      (item) => item.workspaceId === record.plan.source.workspaceId,
    );
    const pinned = source?.kind === 'linked' ? source.integrationDestination : undefined;
    if (
      !pinned ||
      pinned.workspaceId !== record.plan.target?.workspaceId ||
      pinned.instanceId !== record.plan.target.instanceId ||
      pinned.branch !== record.plan.targetBranch
    ) {
      throw conflict('Pinned integration destination changed.');
    }
  }
}

/** State transition under the short Project Home lock, without a Git subprocess. */
async function persistStage(
  engine: SpecFlowEngine,
  previous: CloseJournal,
  next: CloseJournal,
): Promise<CloseJournal> {
  return publishCloseCheckpoint(engine, previous, next, {
    onConflict: 'Close journal changed while proving Git publication.',
    onReadbackFailure: 'Unable to verify the durable Git publication checkpoint.',
    verifyCurrent: (current) => requireCurrentAdmission(engine, current),
  });
}

/**
 * Real Git publication, scoped to a verified Worktree Close fast-forward.
 * Never available through CLI/HTTP until T16's project-wide permission gate.
 * A journaled but uncertain effect remains owned and is proven, never replayed.
 */
export async function publishCloseGitFastForward(
  engine: SpecFlowEngine,
  operationId: string,
  afterPersistedIntent?: () => Promise<void>,
  afterGitPublication?: () => Promise<void>,
): Promise<CloseJournal> {
  const record = await readCloseJournal(engine.context, operationId);
  if (record?.stage !== 'integration-preparation-initiated') {
    throw conflict('A fresh durable integration preparation is required.');
  }

  if (
    (record.plan.kind !== 'worktree-close' &&
      record.plan.kind !== 'workspace-close' &&
      (record.plan.kind !== 'specification-close' || !record.archive?.committedHead)) ||
    !record.integration ||
    !record.plan.target
  ) {
    throw conflict('Only Worktree Close may publish the pinned source HEAD before archive.');
  }

  if (record.integration.relationship !== 'fast-forward') {
    throw conflict('This Git publication requires a verified fast-forward history.');
  }

  const proof = await inspectCloseGitIntegration(engine, operationId);
  if (
    proof.relationship !== 'fast-forward' ||
    proof.sourceCommit !== record.integration.sourceCommit ||
    proof.targetCommit !== record.integration.targetCommit ||
    proof.sourceTree !== record.integration.sourceTree ||
    proof.targetTree !== record.integration.targetTree
  ) {
    throw conflict('Git input evidence changed after durable preparation.');
  }

  const target = record.plan.target;
  const integration = record.integration;
  const disabledHooksDirectory = await disabledIntegrationHooksDirectory(engine);
  await awaitPublicationLocks(target);
  const published = await persistStage(engine, record, {
    ...record,
    stage: 'integration-publish-initiated',
  });
  // Fault injection is Engine-test-only, never a transport option.
  await afterPersistedIntent?.();
  try {
    await publishGitFastForward({
      root: target.root,
      expectedTargetCommit: integration.targetCommit,
      expectedTargetBranch: target.branch,
      disabledHooksDirectory,
      sourceCommit: integration.sourceCommit,
    });
  } catch (error) {
    throw await failedPublication(engine, error, {
      before: record,
      published,
      target,
      commit: integration.sourceCommit,
    });
  }

  // Test-only crash point: Git has exited successfully but reconciliation
  // has NOT yet promoted the persisted publication intent.
  await afterGitPublication?.();

  // The mutating Git child exited and was observed by the Engine in this call.
  return reconcileCloseGitPublication(engine, operationId, true);
}

/**
 * Reconcile WITHOUT rerunning Git, also for a Close that is resumed. The boolean is an internal
 * trusted process quiescence assertion, not a public caller-supplied bypass. The proof itself fails
 * while a merge still runs: Git holds `index.lock` during the checkout and moves HEAD last.
 * Unknown or modified checkout state retains journal ownership; the refusal names the commit.
 */
export async function reconcileCloseGitPublication(
  engine: SpecFlowEngine,
  operationId: string,
  confirmedNoActiveGitProcess: boolean,
): Promise<CloseJournal> {
  const journal = await readCloseJournal(engine.context, operationId);
  if (journal?.stage !== 'integration-publish-initiated') {
    throw conflict('No incomplete Git publication intent exists.');
  }

  if (!confirmedNoActiveGitProcess) {
    throw recovery('Git process quiescence must be positively established before reconciliation.');
  }

  const integration = journal.integration;
  const target = journal.plan.target;
  if (
    !integration ||
    !target ||
    (integration.relationship !== 'fast-forward' && integration.relationship !== 'divergent')
  ) {
    throw recovery('Git publication evidence is absent or unsupported.');
  }

  const divergent = integration.relationship === 'divergent';
  const candidate = divergent ? journal.scratch?.candidateCommit : integration.sourceCommit;
  const candidateTree = divergent ? journal.scratch?.candidateTree : integration.sourceTree;
  if (!candidate || !candidateTree) {
    throw recovery('Pinned Git publication commit or tree is missing.');
  }

  try {
    const registry = await engine.readRegistry();
    const pinned = requirePinnedWorkspaces(registry, journal.plan);
    const source = await inspectRegisteredWorkspace(
      engine.context,
      registry,
      journal.plan.source.workspaceId,
    );
    const destination = await inspectRegisteredWorkspace(
      engine.context,
      registry,
      target.workspaceId,
    );
    if (source.status !== 'available' || destination.status !== 'available') {
      throw conflict('Pinned Git checkout became unavailable after publication.');
    }

    const sourceFacts = await inspectCleanGitWorkspace(pinned.source, {
      acceptUntrackedOutside: removedWorktreeFolders(journal.plan),
    });
    if (
      sourceFacts.head !== integration.sourceCommit ||
      sourceFacts.branch !== journal.plan.source.branch
    ) {
      throw conflict('Source commit or checkout identity changed during publication.');
    }

    if (divergent) {
      await requireRecordedDivergentCandidate(engine, journal);
    }

    await provingMerge(target, candidate, () =>
      verifyPublishedGitCheckout({
        root: target.root,
        expectedBranch: target.branch,
        expectedCommit: candidate,
        expectedTree: candidateTree,
      }),
    );
    await verifyCloseSpecificationTrees(journal, integration.sourceCommit, candidate);
  } catch (error) {
    if (error instanceof CloseOperationError && error.unfinishedMerge) {
      throw error;
    }

    throw recovery('Destination Git HEAD, index, physical tree or source identity is unproven.');
  }

  return persistStage(engine, journal, {
    ...journal,
    stage: 'integration-verified',
    integration: { ...integration, publishedCommit: candidate },
  });
}

/**
 * A target may already contain source history. This path performs NO Git
 * mutation, but it must prove the specific Specification subtree is unchanged.
 * Ancestry alone is not sufficient for a canonical binding handover.
 */
export async function proveAlreadyIntegratedClose(
  engine: SpecFlowEngine,
  operationId: string,
): Promise<CloseJournal> {
  const record = await readCloseJournal(engine.context, operationId);
  if (
    record?.stage !== 'integration-preparation-initiated' ||
    (record.plan.kind !== 'worktree-close' &&
      record.plan.kind !== 'workspace-close' &&
      (record.plan.kind !== 'specification-close' || !record.archive?.committedHead)) ||
    record.integration?.relationship !== 'already-integrated' ||
    !record.plan.target
  ) {
    throw conflict('A prepared, already-integrated Worktree Close is required.');
  }

  const proof = await inspectCloseGitIntegration(engine, operationId);
  const integration = record.integration;
  const target = record.plan.target;
  if (
    proof.relationship !== 'already-integrated' ||
    proof.sourceCommit !== integration.sourceCommit ||
    proof.targetCommit !== integration.targetCommit ||
    proof.targetTree !== integration.targetTree
  ) {
    throw conflict('Already-integrated ancestry changed after preparation.');
  }

  try {
    await verifyPublishedGitCheckout({
      root: target.root,
      expectedBranch: target.branch,
      expectedCommit: integration.targetCommit,
      expectedTree: integration.targetTree,
    });
    await verifyCloseSpecificationTrees(record, integration.sourceCommit, integration.targetCommit);
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      throw conflict(error.message);
    }

    throw error;
  }

  return persistStage(engine, record, {
    ...record,
    stage: 'integration-verified',
    integration: { ...integration, publishedCommit: integration.targetCommit },
  });
}

/**
 * The whole-branch content-equivalence proof `finishAfterExternalMerge` needs (#157): every path the
 * Specification's own active and archive folders AND the source branch's merge-base diff name (the same
 * list `inspectCloseGitIntegration`'s "foreign spec ownership" check already computes) must be
 * byte-identical between `sourceHead` and `target.head`. Re-run on every call, including recovery
 * (Fix 3): never trust a previously persisted diff or subtree list.
 *
 * `sourceHead` MUST be the Specification's PRE-archive identity (`plan.source.head`), never
 * `journal.archive.committedHead` (Fix 2): `closeSpecification` always archives locally before
 * integrating, so an external merge necessarily predates that purely local rename — the destination
 * never has `specs/archive/<slug>`, only `specs/active/<slug>`, exactly what was actually merged.
 */
async function verifyExternallyMergedContent(
  target: { readonly root: string; readonly head: string },
  sourceHead: string,
  occupants: readonly { readonly slug: string }[],
): Promise<void> {
  const proof = await inspectGitIntegrationEvidence({
    root: target.root,
    sourceCommit: sourceHead,
    targetCommit: target.head,
  });
  const diff = await executeGit(target.root, [
    'diff',
    '--no-ext-diff',
    '--no-renames',
    '--name-only',
    '-z',
    proof.mergeBaseCommit,
    sourceHead,
  ]);
  if (diff.exitCode !== 0) {
    throw conflict('Cannot inspect the source branch diff for the external-merge proof.');
  }

  const branchPaths = diff.stdout.split('\0').filter(Boolean);
  // Both folders of each, also one the branch did not change: its binding moves to the destination,
  // which has to have the Specification in the same place and as it is here.
  const subtreePaths = occupants.flatMap(({ slug }) => [
    'specs/active/' + slug,
    'specs/archive/' + slug,
  ]);
  const paths = [...new Set([...subtreePaths, ...branchPaths])].sort();
  const mismatched: string[] = [];
  for (const path of paths) {
    try {
      await verifyGitPathContentEquivalent(target.root, sourceHead, target.head, path);
    } catch {
      mismatched.push(path);
    }
  }

  if (mismatched.length > 0) {
    const named = mismatched.slice(0, REPOSITORY_PATHS_NAMED).join(', ');
    const more =
      mismatched.length > REPOSITORY_PATHS_NAMED
        ? ' and ' + (mismatched.length - REPOSITORY_PATHS_NAMED) + ' more'
        : '';

    throw new CloseOperationError(
      'CLOSE_EXTERNAL_MERGE_MISMATCH',
      'The destination is missing or differs for: ' + named + more + '.',
      { paths: mismatched },
    );
  }
}

/**
 * Finish Close after an external (PR) merge (#157): a person-initiated mode, never inferred from
 * `relationship === 'divergent'`, that proves by content — not ancestry — that the destination
 * already has everything the source branch changed, then reuses the already-integrated disposal
 * path (same `publishedCommit = targetCommit`, no new merge, `relationship` stays at its true,
 * unchanged ancestry value).
 */
export async function proveExternallyMergedClose(
  engine: SpecFlowEngine,
  operationId: string,
): Promise<CloseJournal> {
  const record = await readCloseJournal(engine.context, operationId);
  if (
    record?.stage !== 'integration-preparation-initiated' ||
    record.plan.gitOff ||
    record.plan.finishAfterExternalMerge !== true ||
    !record.integration ||
    !record.plan.target
  ) {
    throw conflict('A prepared, externally-merged Close is required.');
  }

  // Defense-in-depth: re-verify registry/config/branch/HEAD pinning exactly like every other
  // publication path. Its returned `sourceCommit` is the (possibly post-archive) one this mode must
  // NOT use for its own content proof (Fix 2); only the re-verification side effect is reused.
  const reverified = await inspectCloseGitIntegration(engine, operationId);
  if (reverified.targetCommit !== record.integration.targetCommit) {
    throw conflict('Destination HEAD changed after integration preparation.');
  }

  const target = record.plan.target;
  try {
    await verifyExternallyMergedContent(
      { root: target.root, head: target.head },
      record.plan.source.head,
      record.plan.occupants ?? [{ slug: record.plan.slug }],
    );
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      throw conflict(error.message);
    }

    throw error;
  }

  return persistStage(engine, record, {
    ...record,
    stage: 'integration-verified',
    integration: { ...record.integration, publishedCommit: target.head },
  });
}

/**
 * Mandatory fail-closed precondition for future rebind / disposal effects.
 * A structurally valid integration-verified journal is NOT an attestation
 * of physical Git state: independently recheck both real checkout identities,
 * pinned commits, target HEAD, index, worktree, and canonical Spec tree.
 * Call again immediately before each subsequent mutation; this read-only
 * proof cannot serialize arbitrary out-of-band Git processes.
 */
export async function requireVerifiedCloseIntegration(
  engine: SpecFlowEngine,
  operationId: string,
): Promise<CloseJournal> {
  const record = await readCloseJournal(engine.context, operationId);
  if (
    record?.stage !== 'integration-verified' ||
    (record.plan.kind !== 'worktree-close' &&
      record.plan.kind !== 'workspace-close' &&
      (record.plan.kind !== 'specification-close' || !record.archive?.committedHead)) ||
    !record.integration ||
    !record.plan.target
  ) {
    throw recovery('A verified Close integration is required before rebind or disposal.');
  }

  try {
    await requireCurrentAdmission(engine, record);
    const registry = await engine.readRegistry();
    const targetPlan = record.plan.target;
    const integration = record.integration;
    const expectedCommit = integration.publishedCommit;
    if (!expectedCommit) {
      throw conflict('Published commit evidence is missing.');
    }

    const { source: sourceRegistration, target: targetRegistration } = requirePinnedWorkspaces(
      registry,
      record.plan,
    );
    const [source, target] = await Promise.all([
      inspectRegisteredWorkspace(engine.context, registry, sourceRegistration.workspaceId),
      inspectRegisteredWorkspace(engine.context, registry, targetRegistration.workspaceId),
    ]);
    if (source.status !== 'available' || target.status !== 'available') {
      throw conflict('Physical source or target checkout is unavailable.');
    }

    const sourceFacts = await inspectCleanGitWorkspace(sourceRegistration, {
      acceptUntrackedOutside: removedWorktreeFolders(record.plan),
    });
    if (
      sourceFacts.head !== integration.sourceCommit ||
      sourceFacts.branch !== record.plan.source.branch
    ) {
      throw conflict('Pinned Git source checkout has changed.');
    }

    await provingMerge(targetPlan, expectedCommit, async () => {
      const targetFacts = await inspectCleanGitWorkspace(targetRegistration);
      if (targetFacts.branch !== targetPlan.branch || targetFacts.head !== expectedCommit) {
        throw conflict('Published target checkout has changed.');
      }
    });

    if (record.plan.finishAfterExternalMerge === true) {
      // No scratch is ever created for this mode, and `relationship` stays at its true,
      // ancestry-derived value (typically `divergent`) throughout — never select the
      // scratch-candidate-tree branch below for it. Fix 3: re-run the SAME whole-branch content
      // proof `proveExternallyMergedClose` already performed once, not only a tree-hash comparison.
      await provingMerge(targetPlan, expectedCommit, () =>
        verifyPublishedGitCheckout({
          root: targetPlan.root,
          expectedBranch: targetPlan.branch,
          expectedCommit,
          expectedTree: integration.targetTree,
        }),
      );
      await verifyExternallyMergedContent(
        { root: targetPlan.root, head: expectedCommit },
        record.plan.source.head,
        record.plan.occupants ?? [{ slug: record.plan.slug }],
      );

      return record;
    }

    const expectedTree =
      integration.relationship === 'fast-forward'
        ? integration.sourceTree
        : integration.relationship === 'divergent'
          ? record.scratch?.candidateTree
          : integration.targetTree;
    if (!expectedTree) {
      throw conflict('Merge candidate tree is not recorded.');
    }

    await provingMerge(targetPlan, expectedCommit, () =>
      verifyPublishedGitCheckout({
        root: targetPlan.root,
        expectedBranch: targetPlan.branch,
        expectedCommit,
        expectedTree,
      }),
    );
    await verifyCloseSpecificationTrees(record, integration.sourceCommit, expectedCommit);
    if (record.plan.occupants) {
      // Do not CAS before proving EVERY pinned ID, slug, status and location
      // on both physical sides. Inherited unbound Specs may exist, but no
      // bound source identity may disappear or alias another canonical entry.
      await Promise.all([
        listWorkspaceSpecifications(record.plan.source.root),
        listWorkspaceSpecifications(targetPlan.root),
      ]);
      for (const occupant of record.plan.occupants) {
        const [sourceSpec, targetSpec] = await Promise.all([
          readWorkspaceSpecification(record.plan.source.root, occupant.specId),
          readWorkspaceSpecification(targetPlan.root, occupant.specId),
        ]);
        for (const spec of [sourceSpec, targetSpec]) {
          if (
            spec.specId !== occupant.specId ||
            spec.slug !== occupant.slug ||
            spec.location !== occupant.location
          ) {
            throw conflict('Canonical workspace occupant manifest changed before binding CAS.');
          }
        }
      }
    }

    if (integration.relationship === 'divergent') {
      if (record.scratch?.candidateCommit !== expectedCommit) {
        throw conflict('Published commit does not match the scratch candidate.');
      }

      await requireRecordedDivergentCandidate(engine, record);
    }

    // Journal fields can be structurally valid yet forged. Reconstruct the
    // complete pinned Git relationship independently: matching Spec bytes
    // alone do not prove source commits (including code changes) reached main.
    const ancestry = await inspectGitIntegrationEvidence({
      root: targetPlan.root,
      sourceCommit: integration.sourceCommit,
      targetCommit: integration.targetCommit,
    });
    if (
      ancestry.relationship !== integration.relationship ||
      ancestry.sourceCommit !== integration.sourceCommit ||
      ancestry.targetCommit !== integration.targetCommit ||
      ancestry.mergeBaseCommit !== integration.mergeBaseCommit ||
      ancestry.sourceTree !== integration.sourceTree ||
      ancestry.targetTree !== integration.targetTree
    ) {
      throw conflict('Pinned whole-branch Git ancestry does not match the Close journal.');
    }
  } catch (error) {
    if (error instanceof CloseOperationError && error.unfinishedMerge) {
      throw error;
    }

    throw recovery('Close integration journal is not backed by a verified physical checkout.');
  }

  return record;
}

/**
 * T11 divergent publication: immutable candidate is produced in scratch,
 * but the checked-out PRIMARY must perform its own fast-forward. No bare
 * update-ref, checkout or reset in primary; no re-executing unknown effects.
 */
export async function publishDivergentCloseCandidate(
  engine: SpecFlowEngine,
  operationId: string,
  afterPersistedIntent?: () => Promise<void>,
): Promise<CloseJournal> {
  const record = await readCloseJournal(engine.context, operationId);
  if (
    record?.stage !== 'integration-scratch-candidate' ||
    (record.plan.kind !== 'worktree-close' &&
      record.plan.kind !== 'workspace-close' &&
      (record.plan.kind !== 'specification-close' || !record.archive?.committedHead)) ||
    record.integration?.relationship !== 'divergent' ||
    !record.scratch?.candidateCommit ||
    !record.scratch.candidateTree ||
    !record.plan.target
  ) {
    throw conflict('Complete divergent candidate required before Git publication.');
  }

  await requireRecordedDivergentCandidate(engine, record);
  const proof = await inspectCloseGitIntegration(engine, operationId);
  const original = record.integration;
  if (
    proof.relationship !== 'divergent' ||
    proof.sourceCommit !== original.sourceCommit ||
    proof.targetCommit !== original.targetCommit ||
    proof.mergeBaseCommit !== original.mergeBaseCommit ||
    proof.sourceTree !== original.sourceTree ||
    proof.targetTree !== original.targetTree
  ) {
    throw conflict('Git source or target changed after isolated candidate preparation.');
  }

  // From this point no exception authorizes a Git retry: the journal owns
  // both source and primary until the published commit is proven.
  const target = record.plan.target;
  const candidate = record.scratch.candidateCommit;
  const disabledHooksDirectory = await disabledIntegrationHooksDirectory(engine);
  await awaitPublicationLocks(target);
  const published = await persistStage(engine, record, {
    ...record,
    stage: 'integration-publish-initiated',
  });
  await afterPersistedIntent?.();
  try {
    await publishGitFastForward({
      root: target.root,
      expectedTargetBranch: target.branch,
      expectedTargetCommit: original.targetCommit,
      disabledHooksDirectory,
      sourceCommit: candidate,
    });
  } catch (error) {
    throw await failedPublication(engine, error, {
      before: record,
      published,
      target,
      commit: candidate,
    });
  }

  return reconcileCloseGitPublication(engine, operationId, true);
}
