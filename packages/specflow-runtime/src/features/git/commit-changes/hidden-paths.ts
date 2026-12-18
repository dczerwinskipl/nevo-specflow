import type { HiddenCommitPaths } from '@nevo/specflow-engine';

import { isWorkspacePathExcluded, loadNevoIgnorePatterns } from '../../workspaces';

/**
 * The files of an attempt commit hidden from its reader: the paths the Session file viewer refuses
 * (its built-in sensitive file rules and the `.nevoignore` of the checkout root the commit is read
 * in). The built-in rules apply even without a `.nevoignore`; a `.nevoignore` that exists but cannot
 * be read fails the read (closed), as it fails the Session file viewer's.
 */
export const hiddenCommitPaths: HiddenCommitPaths = async (root) => {
  const nevoIgnorePatterns = await loadNevoIgnorePatterns(root);

  return (path) => isWorkspacePathExcluded(path, nevoIgnorePatterns);
};
