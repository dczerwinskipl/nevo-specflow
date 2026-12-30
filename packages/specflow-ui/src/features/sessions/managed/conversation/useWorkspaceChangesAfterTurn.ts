import { useEffect, useMemo, useState } from 'react';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import { hasTurnThatMayHaveChangedFiles } from './transcriptItems';

/** The Specification's uncommitted changes as the route composition reads them. */
export interface WorkspaceChangesSource {
  /** The last read found a checkout: without one there is nothing to review. */
  readonly hasCheckout: boolean;
  /** Uncommitted files as last read; absent when SpecFlow could not read or name them all. */
  readonly count?: number | undefined;
  /**
   * Reads them again; resolves `true` once a new count is in, `false` when the read failed. Another
   * function for another checkout: a read of the earlier one says nothing about it.
   */
  readonly refresh: () => Promise<boolean>;
}

/** What a Turn's outcome may say about the workspace now. */
export interface WorkspaceChangesNow {
  /** The count read after the last Turn ended; absent while that is not known. */
  readonly count?: number | undefined;
  /** Review workspace changes can show something (or may: the count is not known yet). */
  readonly reviewable: boolean;
}

/** The last Turn that ended, by its `outcome` entry: a new one means the workspace may differ. */
function lastOutcomeOf(snapshot: SessionSnapshot | undefined): string {
  const entries = snapshot?.entries ?? [];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index]!.kind === 'outcome') {
      return entries[index]!.id;
    }
  }

  return '';
}

/**
 * The Specification's uncommitted files as a Turn's outcome may state them (full-session.md "Turn
 * outcome"): only a count read after the last Turn ended, while no Turn runs. The workspace is read
 * only for a loaded Turn whose outcome says something about it, and then again at each Turn end;
 * until that read is in (or while a Turn runs and may still change files), the count is unknown, so
 * the outcome says changes "may" have been made and keeps Review workspace changes. A cached count from before the Turn's last writes is never stated as fact.
 */
export function useWorkspaceChangesAfterTurn(
  snapshot: SessionSnapshot | undefined,
  source: WorkspaceChangesSource | undefined,
): WorkspaceChangesNow | undefined {
  const lastOutcome = lastOutcomeOf(snapshot);
  const entries = snapshot?.entries;
  const isNeeded = useMemo(() => hasTurnThatMayHaveChangedFiles(entries ?? []), [entries]);
  const refresh = isNeeded ? source?.refresh : undefined;
  // The last Turn end a completed read is known to follow, and the checkout it read (`refresh`).
  const [read, setRead] = useState<{ readonly refresh: unknown; readonly after: string }>();
  useEffect(() => {
    if (!refresh) {
      return;
    }

    let current = true;
    // A failed read leaves the earlier count stale: it is never stated as the workspace's state.
    void refresh().then((isRead) => {
      if (current && isRead) {
        setRead({ refresh, after: lastOutcome });
      }
    });

    return () => {
      current = false;
    };
  }, [refresh, lastOutcome]);

  if (!source?.hasCheckout) {
    return undefined;
  }

  const running = snapshot?.activeTurn !== undefined;
  const isFresh = !running && read?.refresh === source.refresh && read.after === lastOutcome;
  const count = isFresh ? source.count : undefined;

  return { count, reviewable: count !== 0 };
}
