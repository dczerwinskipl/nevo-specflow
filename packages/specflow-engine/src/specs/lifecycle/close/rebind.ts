import type { SpecFlowEngine } from '../../../application';
import { executeGit } from '../../../git/process';
import {
  readWorkspaceRegistry,
  type WorkspaceRegistry,
} from '../../../project/workspace/registry/registry';
import {
  verifyGitTreePathEquivalent,
  verifyPublishedGitCheckout,
} from '../../../version-control/git/integration';
import {
  provingMerge,
  requirePinnedWorkspaces,
  requireVerifiedCloseIntegration,
} from '../git/publication';
import { requireRecordedDivergentCandidate } from '../git/scratch';
import { readCloseJournal } from '../journal/store';
import { CloseOperationError, type CloseJournal } from '../model';
import { rebindLifecycleSpec, type LifecycleRegistryCAS } from '../registry-lifecycle';
import { assertResourcesAvailable } from '../resources';
import { publishCloseCheckpoint } from './checkpoint';

function conflict(message: string): CloseOperationError {
  return new CloseOperationError('CLOSE_CONFLICT', message);
}

function recovery(message: string): CloseOperationError {
  return new CloseOperationError('CLOSE_RECOVERY_REQUIRED', message);
}

function claim(journal: CloseJournal): LifecycleRegistryCAS {
  const plan = journal.plan;
  if (
    (plan.kind !== 'worktree-close' &&
      plan.kind !== 'workspace-close' &&
      !(
        plan.kind === 'specification-close' &&
        plan.integrateToTargetBranch === true &&
        !!journal.archive?.committedHead
      )) ||
    !plan.source.instanceId ||
    !plan.target ||
    plan.bindingGeneration === undefined
  ) {
    throw recovery('Close source/target identity or binding generation absent.');
  }

  return {
    operationId: plan.operationId,
    specId: plan.specId,
    ...(plan.occupants ? { occupants: plan.occupants } : {}),
    sourceWorkspaceId: plan.source.workspaceId,
    sourceInstanceId: plan.source.instanceId,
    sourceRoot: plan.source.root,
    targetWorkspaceId: plan.target.workspaceId,
    targetRoot: plan.target.root,
    ...(plan.target.instanceId ? { targetInstanceId: plan.target.instanceId } : {}),
    expectedBindingGeneration: plan.bindingGeneration,
    resources: plan.resources,
  };
}

async function stage(
  engine: SpecFlowEngine,
  prior: CloseJournal,
  next: CloseJournal,
): Promise<CloseJournal> {
  return publishCloseCheckpoint(engine, prior, next, {
    onConflict: 'Concurrent Close journal transition.',
    onReadbackFailure: 'Close state checkpoint did not persist.',
    verifyCurrent: async () => {
      await assertResourcesAvailable(engine.context, prior.plan.resources, {
        kind: 'close',
        operationId: prior.plan.operationId,
      });
    },
  });
}

async function assertPublication(engine: SpecFlowEngine, record: CloseJournal): Promise<void> {
  const target = record.plan.target,
    integration = record.integration;
  const published = integration?.publishedCommit;
  if (!target || !published) {
    throw recovery('Close integration has no durable published target proof.');
  }

  // No scratch is ever created for an externally-merged finish (#157): `relationship` stays at its
  // true, ancestry-derived value (typically `divergent`) throughout, so it must never select the
  // scratch-candidate-tree branch below for this mode.
  const tree = record.plan.finishAfterExternalMerge
    ? integration.targetTree
    : integration.relationship === 'fast-forward'
      ? integration.sourceTree
      : integration.relationship === 'divergent'
        ? record.scratch?.candidateTree
        : integration.targetTree;
  if (!tree) {
    throw recovery('Published integration tree evidence is absent.');
  }

  await provingMerge(target, published, () =>
    verifyPublishedGitCheckout({
      root: target.root,
      expectedBranch: target.branch,
      expectedCommit: published,
      expectedTree: tree,
    }),
  );
  if (integration.relationship === 'divergent' && !record.plan.finishAfterExternalMerge) {
    const candidate = record.scratch?.candidateCommit;
    const candidateTree = record.scratch?.candidateTree;
    if (candidate !== integration.publishedCommit || !candidateTree) {
      throw recovery('Divergent publication does not match the durable candidate.');
    }

    const [parents, tree] = await Promise.all([
      executeGit(target.root, ['rev-list', '--parents', '-n', '1', candidate]),
      executeGit(target.root, ['rev-parse', '--verify', candidate + '^{tree}']),
    ]);
    if (
      parents.exitCode !== 0 ||
      parents.stdout.trim() !==
        [candidate, integration.targetCommit, integration.sourceCommit].join(' ') ||
      tree.exitCode !== 0 ||
      tree.stdout.trim() !== candidateTree
    ) {
      throw recovery('Published divergent commit has unexpected parents or tree.');
    }

    for (const entry of record.plan.occupants ?? [
      {
        slug: record.plan.slug,
        location: record.archive ? ('archive' as const) : record.plan.location,
      },
    ]) {
      await verifyGitTreePathEquivalent(
        target.root,
        integration.sourceCommit,
        candidate,
        'specs/' + entry.location + '/' + entry.slug,
      );
    }

    await requireRecordedDivergentCandidate(engine, record);
  }
}

/**
 * The registry revision of the rebind, once it is made: one revision binds every Specification of the
 * Close to the target and leaves none on the source. Only this Close can have made it, since it holds
 * the claims of those Specifications.
 */
function reboundRevision(
  registry: WorkspaceRegistry,
  { plan }: CloseJournal,
  targetId = plan.target?.workspaceId,
): number | undefined {
  const ids = plan.occupants?.map((x) => x.specId) ?? [plan.specId];
  const bindings = registry.specBindings.filter((x) => ids.includes(x.specId));
  const generation = bindings[0]?.generation;

  return generation !== undefined &&
    generation > plan.registryRevision &&
    bindings.length === ids.length &&
    bindings.every((x) => x.workspaceId === targetId && x.generation === generation) &&
    !registry.specBindings.some((x) => x.workspaceId === plan.source.workspaceId)
    ? generation
    : undefined;
}

/**
 * First CAS rebind to the verified destination, then journal. If killed between files, a new
 * call verifies exactly the same resulting CAS instead of writing it again.
 */
export async function rebindVerifiedClose(
  engine: SpecFlowEngine,
  operationId: string,
  afterRegistryCAS?: () => Promise<void>,
): Promise<CloseJournal> {
  const journal = await readCloseJournal(engine.context, operationId);
  if (journal?.stage !== 'integration-verified') {
    if (journal?.stage === 'binding-rebound') {
      return journal;
    }

    throw conflict('Binding rebind requires verified integration.');
  }

  const c = claim(journal);
  const now = await readWorkspaceRegistry(engine.context);
  if (reboundRevision(now, journal) === undefined) {
    await requireVerifiedCloseIntegration(engine, operationId);
    await rebindLifecycleSpec(engine.context, c);
    // Test-only barrier between durable registry CAS and Close journal update.
    await afterRegistryCAS?.();
  } else {
    // Journal write crashed after registry CAS: prove the target and source
    // before accepting the recorded rebind as our transition.
    await assertPublication(engine, journal);
    requirePinnedWorkspaces(now, journal.plan);
  }

  const revision = reboundRevision(await readWorkspaceRegistry(engine.context), journal);
  if (revision === undefined) {
    throw recovery('Binding rebind was not durable.');
  }

  await assertPublication(engine, journal);

  return stage(engine, journal, {
    ...journal,
    stage: 'binding-rebound',
    reboundRevision: revision,
  });
}

/**
 * The same for a Close through a change request: its target is the main folder, which has the archive
 * now, and its plan names none because nothing of it was held while the Close waited. Returns the
 * registry revision; called again after a stop it finds the one it made.
 */
export async function rebindToMainFolder(
  engine: SpecFlowEngine,
  journal: CloseJournal,
): Promise<number> {
  const { plan } = journal;
  const registry = await readWorkspaceRegistry(engine.context);
  const targetId = registry.primaryWorkspaceId;
  const made = reboundRevision(registry, journal, targetId);
  if (made !== undefined) {
    return made;
  }

  const target = registry.workspaces.find((entry) => entry.workspaceId === targetId);
  if (!target || !plan.source.instanceId || plan.bindingGeneration === undefined) {
    throw recovery('Close source/target identity or binding generation absent.');
  }

  await rebindLifecycleSpec(engine.context, {
    operationId: plan.operationId,
    specId: plan.specId,
    sourceWorkspaceId: plan.source.workspaceId,
    sourceInstanceId: plan.source.instanceId,
    sourceRoot: plan.source.root,
    targetWorkspaceId: target.workspaceId,
    targetRoot: target.root,
    ...(target.instanceId !== undefined ? { targetInstanceId: target.instanceId } : {}),
    expectedBindingGeneration: plan.bindingGeneration,
    resources: plan.resources,
  });
  const revision = reboundRevision(await readWorkspaceRegistry(engine.context), journal, targetId);
  if (revision === undefined) {
    throw recovery('Binding rebind was not durable.');
  }

  return revision;
}
