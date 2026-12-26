import type { SpecFlowEngine } from '../../application';
import type { GitHostingSettings } from '../../version-control/hosting/settings';
import { readProjectRemoteRepository } from '../../version-control/remote/branches';
import type { RemoteRepository } from '../../version-control/remote/remote-choice';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';

/** The project's repository on its remote and what the files set about its host. */
export interface ProjectHosting {
  /** `git.enabled`. */
  readonly enabled: boolean;
  readonly settings: GitHostingSettings;
  /** Absent: Git is off, there is no remote, or it is a local path. */
  readonly repository?: RemoteRepository;
}

/** Reads the configuration and Git now; it sends no request. */
export async function readProjectHosting(
  engine: Pick<SpecFlowEngine, 'context'>,
): Promise<ProjectHosting> {
  const { policy } = await readProjectGitPolicy(engine.context);
  const settings = policy.hosting ?? {};
  if (!policy.enabled) {
    return { enabled: false, settings };
  }

  const repository = await readProjectRemoteRepository(
    engine.context.project.homeRoot,
    policy.integrationTargetBranch,
  );

  return { enabled: true, settings, ...(repository !== undefined ? { repository } : {}) };
}
