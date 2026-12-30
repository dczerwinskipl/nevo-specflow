/**
 * What `git add` makes of the files of a review: the mode and the object of their index entries (#264).
 * Read before the owner confirms, and compared with what was staged before it is committed.
 */
import { GitCapabilityError } from '../../git/errors';
import { executeGit } from '../../git/process';
import { withScratchObjects } from '../../git/scratch-objects';
import {
  gitRead,
  readOverlookedPaths,
  readIndexEntries,
  stageExactly,
  STAGE_TIMEOUT_MS,
  withIndexCopy,
  type IndexEntry,
} from './git';

/** A new shared index would be written to the repository, whatever index a command uses. */
const WHOLE_INDEX = ['-c', 'core.splitIndex=false'] as const;

/**
 * The index entry that {@link stageExactly} would make now of each of `paths`; a path without one would
 * be deleted. Git itself answers: the same command runs on a copy of the index, and its objects go to a
 * temporary folder. So the clean filters, the line ends, the executable bit, links and submodules follow
 * the rules of Git, and also an entry that Git would leave as it is, because the file has the times it
 * was staged with. Only files Git was told to overlook (`--assume-unchanged`) are read anew, because the
 * owner sees the file. Nothing of the repository or the checkout is written, other than by a filter
 * itself. `undefined`: Git would not stage them, or not in time.
 */
export async function readStagedEntries(
  root: string,
  paths: readonly string[],
  timeoutMs = STAGE_TIMEOUT_MS,
): Promise<ReadonlyMap<string, IndexEntry> | undefined> {
  if (paths.length === 0) {
    return new Map();
  }

  try {
    // Inside: it ends once every process has, also one that was stopped and holds the copy.
    return await withIndexCopy(root, (env) =>
      withScratchObjects(root, async () => {
        const overlooked = await readOverlookedPaths(root, paths, env);
        if (overlooked.length > 0) {
          const anew = ['update-index', '--no-assume-unchanged', '-z', '--stdin'];
          await gitRead(root, [...WHOLE_INDEX, ...anew], {
            env,
            stdin: overlooked.map((path) => `${path}\0`).join(''),
          });
        }

        await stageExactly(root, paths, (args) =>
          executeGit(root, [...WHOLE_INDEX, ...args], { env, makesObjects: true, timeoutMs }),
        );

        return readIndexEntries(root, paths, env);
      }),
    );
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      return undefined;
    }

    throw error;
  }
}

/** The first of `paths` that `entries` does not have as it was confirmed. */
export const findOtherEntry = (
  paths: readonly string[],
  entries: ReadonlyMap<string, IndexEntry>,
  confirmed: (path: string) => IndexEntry | undefined,
): string | undefined =>
  paths.find((path) => {
    const [entry, wanted] = [entries.get(path), confirmed(path)];

    return entry?.mode !== wanted?.mode || entry?.object !== wanted?.object;
  });
