import { runSharedWork } from './client-read';
import { executeGit } from './process';
import { gitExecutableIdentity } from './process-shared';

/** The Git release that added the global `git --attr-source=<tree-ish>` option. */
export const ATTR_SOURCE_MIN_GIT = '2.41';

const probes = new Map<string, Promise<boolean>>();

/**
 * Whether the Git this process runs takes `git --attr-source=<tree-ish>` (Git 2.41 or newer),
 * probed once per Git executable for the life of the process: `git --attr-source=HEAD version`
 * succeeds on a Git that knows the option (the tree is resolved only when attributes are read) and
 * is an unknown option, exit 129, on an older one. Only the reads that need the option ask; no
 * other feature depends on it. A probe that could not run (no Git) rejects and is not cached.
 */
export function supportsAttrSource(cwd: string): Promise<boolean> {
  const identity = gitExecutableIdentity();
  let probe = probes.get(identity);
  if (probe === undefined) {
    probe = runSharedWork(() => executeGit(cwd, ['--attr-source=HEAD', 'version'])).then(
      (result) => result.exitCode === 0,
    );
    probes.set(identity, probe);
    probe.catch(() => probes.delete(identity));
  }

  return probe;
}
