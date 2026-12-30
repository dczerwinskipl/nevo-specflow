import {
  readHiddenWorktreeFiles,
  resolveSpecificationForRead,
  type ContinueReadiness,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import { hiddenCommitPaths } from '../../workspaces';

/**
 * The files whose content the caller may not be shown: all of them without the right to read the
 * uncommitted files (`mayRead`, ADR 0039), else the hidden ones, a file renamed or copied from a hidden
 * one included: the files the list of uncommitted files gives without a content. The readiness and Continue both ask it,
 * so a page confirms without its content only a file that was sent to it without one. Rules that cannot
 * be read hide every file: Continue and Abort need the readiness, not the content.
 */
export async function unshownFiles(
  engine: SpecFlowEngine | undefined,
  specId: string,
  mayRead: boolean,
): Promise<(path: string) => boolean> {
  const found = engine && mayRead ? await resolveSpecificationForRead(engine, specId) : undefined;
  const everyFile = () => true;

  return found?.status === 'available'
    ? hiddenCommitPaths(found.workspaceRoot)
        .then((isHidden) => readHiddenWorktreeFiles(found.workspaceRoot, isHidden))
        .catch(() => everyFile)
    : everyFile;
}

/**
 * The readiness without the `content` of the files `cannotShow` names: it tells what a file holds to
 * who can guess it. The review fingerprint stays: it covers every file at once.
 */
export function readableReadiness(
  readiness: ContinueReadiness,
  cannotShow: (path: string) => boolean,
): ContinueReadiness {
  const readable = <T extends { readonly path: string; readonly content?: string }>(
    files: readonly T[],
  ) =>
    files.map(({ content, ...file }) =>
      content === undefined || cannotShow(file.path) ? file : { ...file, content },
    );

  return {
    ...readiness,
    conflicts: readable(readiness.conflicts),
    outsideChanges: readable(readiness.outsideChanges),
    included: readable(readiness.included),
  };
}
