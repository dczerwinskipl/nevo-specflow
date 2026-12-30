/** The end of a closing: the main folder gets the merged archive, and the Specification moves there. */
import { GitCapabilityError } from '../../../git/errors';
import type { LevelResult } from '../../branch-remote';
import { REPOSITORY_PATHS_NAMED, type CloseJournal, type LevelStop } from '../model';
import { goOn, moveTo, movedTo, proposedOf, waitFor, type ClosingWorld, type Step } from './step';

/**
 * `merge-confirmed` and `main-level-initiated`. The Specification is closed already, so whatever is in
 * the way here only waits, and the main folder is held for no longer than its branch takes to move.
 */
export async function bringToMainFolder(world: ClosingWorld, journal: CloseJournal): Promise<Step> {
  const { mainFolder } = world;
  const { merged, level } = journal.request!;
  const workspaceId = await mainFolder.workspaceId();
  let current = journal;
  let result: LevelResult | { readonly level: false; readonly reason: 'git-failed' };
  try {
    result = await mainFolder.level({
      mergeCommit: merged!.commit,
      ...(level !== undefined ? { interrupted: level } : {}),
      mergedChanges: async (branches) => {
        const host = await world.port.host();
        if (!host.capabilities.changeRequests) {
          return [];
        }

        const answer = await host.merged(branches);

        return answer.ok ? answer.value : 'unknown';
      },
      beforeMove: async (move) => {
        const { standing } = current.request!;
        current = await world.journal.publishUnderLock(
          current,
          movedTo(current, 'main-level-initiated', {
            ...proposedOf(current.request!),
            level: { ...move, workspaceId },
            ...(standing !== undefined ? { standing } : {}),
          }),
        );
      },
    });
  } catch (error) {
    if (!(error instanceof GitCapabilityError)) {
      throw error;
    }

    result = { level: false, reason: 'git-failed' };
  }

  if (!result.level) {
    return stopped(world, current, result);
  }

  if (!(await mainFolder.hasArchive())) {
    return stopped(world, current, { reason: 'archive-missing' });
  }

  const reboundRevision = await mainFolder.rebind(current);
  if (reboundRevision === undefined) {
    return stopped(world, current, { reason: 'busy' });
  }

  // The integration branch keeps the archive now.
  await world.repository.release();

  return goOn(
    await world.journal.publish(current, {
      ...movedTo(current, 'binding-rebound', proposedOf(current.request!)),
      reboundRevision,
    }),
  );
}

/** Lets go of the main folder, unless a move stopped in the middle and only this closing can end it. */
async function stopped(
  world: ClosingWorld,
  journal: CloseJournal,
  {
    reason,
    paths,
    count = paths?.length,
  }: {
    readonly reason: LevelStop;
    readonly paths?: readonly string[];
    readonly count?: number;
  },
): Promise<Step> {
  const request = journal.request!;
  const { level, standing } = request;
  const held =
    level === undefined || (await world.mainFolder.isDetachedAt(level.to))
      ? journal
      : await moveTo(world, journal, 'merge-confirmed', {
          ...proposedOf(request),
          ...(standing !== undefined ? { standing } : {}),
        });

  return waitFor(world, held, {
    kind: 'main-not-level',
    reason,
    ...(paths !== undefined ? { paths: paths.slice(0, REPOSITORY_PATHS_NAMED) } : {}),
    ...(count !== undefined ? { count } : {}),
  });
}
