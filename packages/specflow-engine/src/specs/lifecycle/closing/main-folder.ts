import type { SpecFlowEngine } from '../../../application';
import { readWorkspaceRegistry } from '../../../project/workspace/registry/registry';
import { isDetachedAt } from '../../../version-control/git/checked-out-branch';
import { levelMain, type LevelRequest, type LevelResult } from '../../branch-remote';
import { listLedgerRecords, pruneLedgerRecord, SharedResourceError } from '../../durable';
import { readWorkspaceSpecification } from '../../repository';
import { rebindToMainFolder } from '../close/rebind';
import type { CloseJournal, GitClosePlan } from '../model';

/** The main folder with the local integration branch, and what is registered there. */
export interface MainFolder {
  workspaceId(): Promise<string>;
  /** `levelMain` for this closing. */
  level(request: Omit<LevelRequest, 'branch' | 'self'>): Promise<LevelResult>;
  /** Whether HEAD is on no branch but on `commit`: a move stopped there. */
  isDetachedAt(commit: string): Promise<boolean>;
  /** Whether the Specification is in its archive. */
  hasArchive(): Promise<boolean>;
  /** Binds the Specification to the main folder; `undefined` while something else holds it. */
  rebind(journal: CloseJournal): Promise<number | undefined>;
}

export function mainFolderOf(engine: SpecFlowEngine, plan: GitClosePlan): MainFolder {
  const { homeRoot } = engine.context.project;
  const { operationId, specId } = plan;

  return {
    workspaceId: async () => (await readWorkspaceRegistry(engine.context)).primaryWorkspaceId,
    level: (request) =>
      levelMain(engine, {
        ...request,
        branch: plan.targetBranch!,
        self: { kind: 'close', operationId },
      }),
    isDetachedAt: (commit) => isDetachedAt(homeRoot, commit),
    hasArchive: () =>
      readWorkspaceSpecification(homeRoot, specId).then(
        ({ location }) => location === 'archive',
        () => false,
      ),
    rebind: async (journal) => {
      try {
        const revision = await rebindToMainFolder(engine, journal);
        await forgetUncommitted(engine, journal).catch(() => undefined);

        return revision;
      } catch (error) {
        if (error instanceof SharedResourceError && error.code === 'RESOURCE_CONFLICT') {
          return undefined;
        }

        throw error;
      }
    },
  };
}

/**
 * The execution state that was not committed in the worktree is in the archive: it is not waiting for
 * a commit any more. Best effort, as every pruning.
 */
async function forgetUncommitted(
  engine: SpecFlowEngine,
  { plan, request }: CloseJournal,
): Promise<void> {
  const archived = new Set(request!.activeFiles.map(({ relativePath }) => relativePath));
  const { workspaceId } = plan.source;
  const { records } = await listLedgerRecords(engine.context, { workspaceId });
  for (const { owner } of records) {
    await pruneLedgerRecord(
      engine.context,
      workspaceId,
      owner,
      (_root, paths) => Promise.resolve(new Set(paths.filter((path) => archived.has(path)))),
      () => new Date().toISOString(),
    );
  }
}
