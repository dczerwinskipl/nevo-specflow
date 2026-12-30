import {
  resolveSpecificationForRead,
  type ContinueReadiness,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import { hiddenCommitPaths } from '../../workspaces';

/**
 * The readiness as its reader may see it. `content` tells what a file holds to who can guess it, so
 * it needs what the changes of the uncommitted files need (`mayRead`, ADR 0039), and a hidden file has
 * none. The review fingerprint stays: it covers every file at once.
 */
export async function readableReadiness(
  engine: SpecFlowEngine | undefined,
  specId: string,
  readiness: ContinueReadiness,
  mayRead: boolean,
): Promise<ContinueReadiness> {
  const found = engine && mayRead ? await resolveSpecificationForRead(engine, specId) : undefined;
  const everyFile = () => true;
  // Continue and Abort need the readiness, not this field: rules that cannot be read hide every file.
  const isHidden =
    found?.status === 'available'
      ? await hiddenCommitPaths(found.workspaceRoot).catch(() => everyFile)
      : everyFile;
  const readable = <T extends { readonly path: string; readonly content?: string }>(
    files: readonly T[],
  ) =>
    files.map(({ content, ...file }) =>
      content === undefined || isHidden(file.path) ? file : { ...file, content },
    );

  return {
    ...readiness,
    conflicts: readable(readiness.conflicts),
    outsideChanges: readable(readiness.outsideChanges),
    included: readable(readiness.included),
  };
}
