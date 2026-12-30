import { keepCommit, releaseCommit } from '../../branch-update/git';

/** The private ref of a Close through a change request; it keeps the archive commit made last. */
export const closingRef = (operationId: string): string => `refs/nevo/closing/${operationId}`;

/**
 * Keeps the archive commit of a Close. Its journal names the commit first, so the call that loses the
 * journal to another one never gets here, and a crash in between is made good by calling it again.
 */
export const keepArchiveCommit = (
  root: string,
  operationId: string,
  commit: string,
): Promise<void> => keepCommit(root, closingRef(operationId), commit);

/** Ends it. The journal goes, or is completed, only afterwards: then no ref stays without one. */
export const releaseArchiveCommit = (root: string, operationId: string): Promise<void> =>
  releaseCommit(root, closingRef(operationId));
