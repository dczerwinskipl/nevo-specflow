import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import {
  inspectEntry,
  readAt,
  withOpenFile,
  type VerifiedFs,
} from '../../document-rules/verified-file';
import { documentChangeError } from '../changes/errors';
import type { PlannedDocument } from '../changes/plan/model';

const CHUNK_BYTES = 256 * 1024;
const conflict = () =>
  documentChangeError('revision-conflict', 'The saved document changed before the declaration.');

/** Ephemeral observation of this admission, never a cache or durable content validator. */
export interface AuthoringObservation {
  readonly path: string;
  readonly signature: string;
}

function signature(stat: BigIntStats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

/** At most the planned byte count plus one; large documents are checked outside the lock. */
export async function observeAuthoringDocument(
  fs: VerifiedFs,
  directory: string,
  document: PlannedDocument,
): Promise<AuthoringObservation> {
  const outcome = await withOpenFile(fs, directory, document.path, async (file) => {
    if (file.stat.size !== BigInt(document.bytes)) {
      throw conflict();
    }

    const before = signature(file.stat);
    const hash = createHash('sha256');
    let position = 0;
    while (position <= document.bytes) {
      const chunk = await readAt(
        file.handle,
        position,
        Math.min(CHUNK_BYTES, document.bytes + 1 - position),
      );
      if (chunk.length === 0) {
        break;
      }

      hash.update(chunk);
      position += chunk.length;
    }

    if (
      position !== document.bytes ||
      hash.digest('hex') !== document.sha256 ||
      signature(await file.handle.stat({ bigint: true })) !== before
    ) {
      throw conflict();
    }

    return { path: document.path, signature: before };
  });
  if (outcome.state !== 'opened') {
    throw conflict();
  }

  return outcome.value;
}

/** Constant work under the lock: verified path identity and size/mtime/ctime, no content reads. */
export async function assertAuthoringObservation(
  fs: VerifiedFs,
  directory: string,
  observation: AuthoringObservation,
): Promise<void> {
  const entry = await inspectEntry(fs, directory, observation.path);
  if (entry.state !== 'file' || signature(entry.stat) !== observation.signature) {
    throw conflict();
  }
}
