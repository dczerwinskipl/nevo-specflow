import { join } from 'node:path';

import { writeJsonAtomically } from '../../project/fs/atomic-json';
import { readFileWindowsSafe } from '../../project/fs';
import type { ResolvedProjectHome } from '../../project/home/home';
import type { RemoteFailure } from '../../version-control/remote/port';

export const REMOTE_STATE_RELATIVE_PATH = 'remote-state.json';

/** The last fetch: the only facts about the remote that Git itself does not keep. */
export interface RemoteFetchRecord {
  readonly remote: string;
  readonly attemptedAt: string;
  /** When a fetch last succeeded: the age of what `refs/remotes/<remote>/*` shows. */
  readonly fetchedAt?: string;
  /** Why the last attempt failed; absent when it succeeded. */
  readonly failure?: RemoteFailure;
}

/** The last fetch of `remote`. No record, an unreadable one or one of another remote: none. */
export async function readRemoteFetchRecord(
  context: ResolvedProjectHome,
  remote: string,
): Promise<RemoteFetchRecord | undefined> {
  let record: RemoteFetchRecord;
  try {
    record = JSON.parse(
      await readFileWindowsSafe(join(context.project.stateRoot, REMOTE_STATE_RELATIVE_PATH)),
    ) as RemoteFetchRecord;
  } catch {
    return undefined;
  }

  return record?.remote === remote && typeof record.attemptedAt === 'string' ? record : undefined;
}

export function writeRemoteFetchRecord(
  context: ResolvedProjectHome,
  record: RemoteFetchRecord,
): Promise<void> {
  return writeJsonAtomically(join(context.project.stateRoot, REMOTE_STATE_RELATIVE_PATH), record);
}
