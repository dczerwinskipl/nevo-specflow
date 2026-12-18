import type { SpecFlowEngine } from '../../application';
import { updateWorkspaceRegistry } from '../../project/workspace/registry/store';
import type { WorkspaceRegistration } from '../../project/workspace/registry/types';
import { listCreateJournals } from '../create/journal';

/**
 * The Specification whose Create made a linked checkout (`createdFor`, the start point's one fact
 * about the checkout). Workspaces registered before it was recorded lack it; for them the only
 * positive evidence is a completed Create journal (kept 7 days) whose new worktree is this exact
 * checkout incarnation. Anything less (no journal, an unreadable listing, two Specifications)
 * leaves it unrecorded, and the start point says so.
 */
export async function createdForOf(
  engine: SpecFlowEngine,
  workspace: WorkspaceRegistration,
): Promise<{ readonly specId?: string; readonly recorded: boolean }> {
  if (workspace.kind !== 'linked') {
    return { recorded: true };
  }

  if (workspace.createdFor !== undefined) {
    return { specId: workspace.createdFor, recorded: true };
  }

  const journals = await listCreateJournals(engine.context).catch(() => []);
  const specs = new Set(
    journals
      .filter(
        (journal) =>
          journal.stage === 'completed' &&
          journal.target.kind === 'new-worktree' &&
          journal.target.workspaceId === workspace.workspaceId &&
          journal.target.instanceId === workspace.instanceId &&
          journal.target.workspaceRoot === workspace.root,
      )
      .map((journal) => journal.specId),
  );
  const [specId] = specs;

  return specs.size === 1 && specId !== undefined
    ? { specId, recorded: false }
    : { recorded: false };
}

/**
 * Records `createdFor` from the Create journal's evidence before the journal expires. Best effort
 * on the update's own write path (the preview stays a pure read): a refused registry write leaves
 * the fact derived from the journal, as before. `true` once the registry records it: its revision
 * moved since the caller read it, so a target read before is out of date.
 */
export async function backfillCreatedFor(
  engine: SpecFlowEngine,
  workspace: WorkspaceRegistration,
): Promise<boolean> {
  const found = await createdForOf(engine, workspace);
  if (found.recorded || found.specId === undefined) {
    return false;
  }

  const specId = found.specId;

  return updateWorkspaceRegistry(engine.context, (current) => ({
    ...current,
    workspaces: current.workspaces.map((entry) =>
      entry.kind === 'linked' &&
      entry.workspaceId === workspace.workspaceId &&
      entry.instanceId === workspace.instanceId &&
      entry.createdFor === undefined
        ? { ...entry, createdFor: specId }
        : entry,
    ),
  })).then(
    () => true,
    () => false,
  );
}
