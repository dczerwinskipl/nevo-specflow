import { readCommittedFile, type HiddenCommitPaths } from '@nevo/specflow-engine';

import {
  isWorkspacePathExcluded,
  loadNevoIgnorePatterns,
  MAX_NEVOIGNORE_BYTES,
  parseNevoIgnore,
} from './exclusions';

/**
 * The files of an attempt commit hidden from its reader: the paths the Session file viewer refuses
 * (its built-in sensitive file rules and the `.nevoignore` of the checkout root the commit is read
 * in, or of a commit of it). The built-in rules apply even without a `.nevoignore`; a `.nevoignore` that exists but cannot
 * be read fails the read (closed), as it fails the Session file viewer's.
 */
export const hiddenCommitPaths: HiddenCommitPaths = async (root, commit) => {
  const nevoIgnorePatterns =
    commit === undefined
      ? await loadNevoIgnorePatterns(root)
      : parseNevoIgnore(
          (await readCommittedFile(root, commit, '.nevoignore', MAX_NEVOIGNORE_BYTES)) ?? '',
        );

  return (path) => isWorkspacePathExcluded(path, nevoIgnorePatterns);
};
