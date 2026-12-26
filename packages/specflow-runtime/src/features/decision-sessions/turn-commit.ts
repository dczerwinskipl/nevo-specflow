import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import type { DecisionTurnCommit } from '@nevo/specflow-engine';

import { derivedId } from '../agent-execution';
import type { DecisionStartStore } from './store';

/**
 * Commits what the Turn that carried out a decision changed through SpecFlow, once its claim settled:
 * without it those files would stop the next agent where automatic commits are off. Any other Turn, a
 * later one of the same Session too, is left alone.
 *
 * Asked again for the same Turn (recovery) it finishes the commit or finds it made. A commit that cannot
 * be made leaves the files as they are, and the next start names them; only a busy project is passed on,
 * because the settlement is then made again.
 */
export function createDecisionTurnCommit({
  store,
  readNote,
  commit,
  isBusy,
  onFailure,
}: {
  readonly store: Pick<DecisionStartStore, 'find'>;
  readonly readNote: (specId: string, noteId: string) => Promise<AgentNoteEntry>;
  readonly commit: (turn: DecisionTurnCommit) => Promise<unknown>;
  readonly isBusy: (error: unknown) => boolean;
  readonly onFailure: (error: unknown, turn: { readonly sessionId: string }) => void;
}) {
  return async (turn: {
    readonly sessionId: string;
    readonly invocationId: string;
  }): Promise<void> => {
    try {
      const found = await store.find(turn);
      if (!found) {
        return;
      }

      const { specId, start } = found;
      const { note } = await readNote(specId, start.noteId);
      await commit({
        operationId: derivedId(start.turnId, 'decision-commit'),
        specId,
        note,
        decisionId: start.decisionId,
        invocationId: start.invocationId,
      });
    } catch (error) {
      if (isBusy(error)) {
        throw error;
      }

      onFailure(error, turn);
    }
  };
}
