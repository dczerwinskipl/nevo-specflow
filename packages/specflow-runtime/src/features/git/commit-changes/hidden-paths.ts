import type { HiddenCommitPaths } from '@nevo/specflow-engine';

import { isWorkspacePathExcluded, loadNevoIgnorePatterns } from '../../workspaces';

/**
 * The files of an attempt commit hidden from its reader: the paths the Session file viewer refuses
 * (its built-in sensitive file rules and the `.nevoignore` of the checkout root the commit is read
 * in). The built-in rules apply even when `.nevoignore` is missing or cannot be read.
 */
export const hiddenCommitPaths: HiddenCommitPaths = async (root) => {
  let nevoIgnorePatterns: readonly string[] = [];
  try {
    nevoIgnorePatterns = await loadNevoIgnorePatterns(root);
  } catch {
    // An unreadable `.nevoignore` adds nothing; the built-in rules still apply.
  }

  return (path) => isWorkspacePathExcluded(path, nevoIgnorePatterns);
};
