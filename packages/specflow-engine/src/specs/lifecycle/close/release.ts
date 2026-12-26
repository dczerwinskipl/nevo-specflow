import type { SpecFlowEngine } from '../../../application';
import { readWorkspaceRegistry } from '../../../project/workspace/registry/registry';
import { readWorkspaceSpecification } from '../../repository';
import { discardIntegrationScratch } from '../git/scratch';
import { CloseOperationError, type CloseJournal } from '../model';
import { publishCloseCheckpoint, withdrawClose } from './checkpoint';

/** The journal as this call last read or wrote it. */
export interface HeldClose {
  journal: CloseJournal;
}

/**
 * Releases what a Close holds after it was refused, by the stage it stopped in. A Close that changed
 * nothing is withdrawn: its journal goes and the same operation ID can be admitted again. A
 * Specification Close whose archive is committed and not merged yet is settled, and returned, as
 * `archived-linked-awaiting-integration`: a Worktree Close merges it. In every other stage the
 * effect of a Git command or of the archive move is not known, so the operation keeps its claims.
 *
 * Only the journal this call last held is released. When another call with the same operation ID moved
 * it on, the Close is that call's, and this one fails without an effect.
 *
 * The journal goes first: another call that still holds it then fails at its next checkpoint, and a
 * scratch checkout that cannot be removed does not keep the target branch reserved.
 */
export async function releaseRefusedClose(
  engine: SpecFlowEngine,
  { journal }: HeldClose,
): Promise<CloseJournal | undefined> {
  switch (journal.stage) {
    case 'archive-committed':
      return awaitsIntegration(journal) ? settleArchivedClose(engine, journal) : undefined;
    case 'reserved':
    case 'integration-preparation-initiated':
    case 'integration-scratch-candidate':
    case 'integration-scratch-conflict': {
      const settled = awaitsIntegration(journal)
        ? await settleArchivedClose(engine, journal)
        : undefined;
      if (!settled) {
        await withdrawClose(engine, journal);
      }

      await discardIntegrationScratch(engine, journal).catch(() => undefined);

      return settled;
    }

    default:
      return undefined;
  }
}

/** A Specification Close with a committed archive that its linked branch still has to deliver. */
function awaitsIntegration(journal: CloseJournal): boolean {
  return (
    journal.archive?.committedHead !== undefined &&
    journal.plan.source.instanceId !== undefined &&
    journal.plan.integrateToTargetBranch === true
  );
}

async function settleArchivedClose(
  engine: SpecFlowEngine,
  journal: CloseJournal,
): Promise<CloseJournal> {
  const { plan } = journal;
  const archived = await readWorkspaceSpecification(plan.source.root, plan.specId);
  if (archived.location !== 'archive') {
    throw new CloseOperationError(
      'CLOSE_RECOVERY_REQUIRED',
      'Canonical archived Specification is not physically present.',
    );
  }

  const { scratch, ...rest } = journal;
  const settled: CloseJournal = {
    ...rest,
    // Only a conflict stays on record: the paths the owner has to resolve.
    ...(scratch?.conflictPaths ? { scratch } : {}),
    stage: 'archived-linked-awaiting-integration',
    outcome: 'archived-linked-awaiting-integration',
  };

  return publishCloseCheckpoint(engine, journal, settled, {
    onConflict: 'Close journal changed while its archive was settled.',
    onReadbackFailure: 'The settled archive was not durably recorded.',
    verifyCurrent: async () => {
      const registry = await readWorkspaceRegistry(engine.context);
      const binding = registry.specBindings.find((item) => item.specId === plan.specId);
      if (
        binding?.workspaceId !== plan.source.workspaceId ||
        binding.generation !== plan.bindingGeneration
      ) {
        throw new CloseOperationError(
          'CLOSE_RECOVERY_REQUIRED',
          'Canonical archived linked binding changed before its Close was settled.',
        );
      }
    },
  });
}
