/**
 * The status of a Specification's branch (#264): the open update, or the preview.
 */
import type { SpecFlowEngine } from '../../application';
import { readMergeEvidence } from './git';
import { openBranchUpdateOf } from './journal-store';
import { decideFromEvidence } from './evidence';
import { BRANCH_UPDATE_STAGE_FACTS, type BranchUpdateFrom } from './model';
import type { MergedChange } from './merged-changes';
import { previewForTarget, type BranchUpdatePreview } from './preview';
import { resolveBranchUpdateTarget } from './target';
import { type BranchUpdateOperationView, viewOf } from './operation-view';
import { type ContinueReadiness, readinessOf } from './readiness';

/** The status of a Specification's branch: the open update when there is one, else the preview. */
export type BranchUpdateStatus =
  | { readonly kind: 'preview'; readonly preview: BranchUpdatePreview }
  | {
      readonly kind: 'operation';
      readonly operation: BranchUpdateOperationView;
      /**
       * What Git shows against the stage, when it differs (someone committed or aborted the merge
       * with plain Git, or the state is unexpected): Recover applies it.
       */
      readonly observed?: 'concluded-outside' | 'aborted-outside' | 'recovery-required' | 'changed';
      /** `conflicts`: what the Engine checks before Continue, with nothing included. */
      readonly readiness?: ContinueReadiness;
    };

/** Options of the update. */
export interface BranchUpdateReadOptions {
  /**
   * Commit the checkout's queued document changes first (S7, the queue's own flush, ignoring the
   * settle period) when the preview names them (`documents-pending`), then check the checkout
   * again. The status read never commits: it names the queued changes instead.
   */
  readonly flushDocumentCommits?: boolean;
}

/**
 * A pure read: the open update with what Git shows against it, or the preview. Queued document
 * changes are named (`documents-pending`), never committed here. An open update is the answer
 * whatever it merges; `from` only chooses the preview. `merged`: the merged change requests of the
 * branch, as the host process read them (ADR 0048).
 */
export async function readBranchUpdateStatus(
  engine: SpecFlowEngine,
  specId: string,
  from: BranchUpdateFrom = 'integration',
  readMerged: () => Promise<readonly MergedChange[]> = () => Promise.resolve([]),
): Promise<BranchUpdateStatus> {
  const target = await resolveBranchUpdateTarget(engine, specId);
  const open = await openBranchUpdateOf(engine.context, target.workspace.workspaceId);
  if (open === undefined) {
    const preview = await previewForTarget(engine, target, from, await readMerged());

    return { kind: 'preview', preview };
  }

  const operation = await viewOf(engine, open);
  if (BRANCH_UPDATE_STAGE_FACTS[open.stage].mutating) {
    return { kind: 'operation', operation };
  }

  const evidence = await readMergeEvidence(open.plan.root, open.operationId, []);
  const decision = decideFromEvidence(open, evidence);
  const observed =
    decision.action === 'stay'
      ? undefined
      : decision.action === 'completed'
        ? ('concluded-outside' as const)
        : decision.action === 'aborted'
          ? ('aborted-outside' as const)
          : decision.action === 'recovery-required'
            ? ('recovery-required' as const)
            : ('changed' as const);

  return {
    kind: 'operation',
    operation,
    ...(observed !== undefined ? { observed } : {}),
    ...(open.stage === 'conflicts' && observed === undefined
      ? { readiness: await readinessOf(engine, open, {}) }
      : {}),
  };
}
