import { useState } from 'react';
import type { CloseFilesChoice, WorktreeFiles } from '@nevo/specflow-contracts/specs';

/** The decision about the worktree a Close removes, as the person makes it. */
export interface WorktreeChoice {
  /** The worktree stays on disk: chosen, or the only way (`keepOnly`). */
  readonly keeps: boolean;
  readonly setKeeps: (keeps: boolean) => void;
  readonly isCopied: (path: string) => boolean;
  readonly setCopied: (path: string, copied: boolean) => void;
  /** A file is left out of the copy, so it is deleted with the worktree. */
  readonly deletes: boolean;
  /** What the Close sends; absent when there is nothing to decide. */
  readonly request?: CloseFilesChoice;
}

/**
 * Every file is copied until the person deselects it. The deselected ones belong to the list that
 * was shown (`seen`): a list that changed starts with every file copied again.
 */
export function useWorktreeChoice(files: WorktreeFiles | undefined): WorktreeChoice {
  const [keepChosen, setKeeps] = useState(false);
  const [deselected, setDeselected] = useState<{
    readonly seen: string;
    readonly paths: ReadonlySet<string>;
  }>();
  const seen = files?.ask.seen;
  const deleted =
    files && deselected?.seen === seen
      ? files.ask.entries.flatMap(({ path }) => (deselected?.paths.has(path) ? [path] : []))
      : [];
  const asked = (files?.ask.count ?? 0) > 0;
  const keeps = files?.keepOnly !== undefined || (asked && keepChosen);

  const request = (): CloseFilesChoice | undefined => {
    if (keeps) {
      return { worktree: 'keep' };
    }

    return asked && seen !== undefined ? { worktree: 'remove', delete: deleted, seen } : undefined;
  };

  const decision = request();

  return {
    keeps,
    setKeeps,
    isCopied: (path) => !deleted.includes(path),
    setCopied: (path, copied) => {
      if (seen === undefined) {
        return;
      }

      const paths = new Set(deleted);
      if (copied) {
        paths.delete(path);
      } else {
        paths.add(path);
      }

      setDeselected({ seen, paths });
    },
    deletes: !keeps && deleted.length > 0,
    ...(decision ? { request: decision } : {}),
  };
}
