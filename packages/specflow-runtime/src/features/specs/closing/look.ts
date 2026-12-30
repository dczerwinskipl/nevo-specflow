import {
  advanceClosing,
  projectClosing,
  type PublicClosing,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import {
  whileReleased,
  WorkspaceBusyError,
  type ReleaseWorkspace,
} from '../close/release-workspace';

/** One look of the {@link createClosingLoop closing loop}, for nobody who asks for it now. */
export async function lookAtClosing(
  { engine, releaseWorkspace }: LookOptions,
  operationId: string,
  mayRemove: (closing: PublicClosing) => boolean,
): Promise<PublicClosing | undefined> {
  // The Runtime holds the worktree only for its removal: an agent may work there until then.
  const { status, journal } = await advanceClosing(engine, operationId, { beforeRemoval: true });
  const closing = status === 'cancelled' ? undefined : projectClosing(journal);
  if (closing?.step !== 'worktree' || !mayRemove(closing)) {
    return closing;
  }

  const remove = async () => projectClosing((await advanceClosing(engine, operationId)).journal);
  try {
    return await whileReleased(
      releaseWorkspace,
      { workspaceId: closing.workspaceId, kind: 'linked' },
      remove,
    );
  } catch (error) {
    if (!(error instanceof WorkspaceBusyError)) {
      throw error;
    }

    // The Engine asks too, removes nothing, and records that the files are in use.
    return remove();
  }
}

export interface LookOptions {
  readonly engine: SpecFlowEngine;
  readonly releaseWorkspace?: ReleaseWorkspace;
}
