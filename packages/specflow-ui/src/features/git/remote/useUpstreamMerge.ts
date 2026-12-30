import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { BranchUpdatePreview } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { newId } from '../../../shared/ids/newId';
import { branchUpdateRefusal, branchUpdateRefusalText } from '../branch-update/api';
import {
  useBranchUpdateCommands,
  useBranchUpdateProgress,
  useBranchUpdateStatus,
  useUpstreamStatus,
} from '../branch-update/queries';
import { sourceName } from '../branch-update/source';
import { branchUpdateKeys, isReadAfter, readCheckoutAgain, useAwaitedRead } from '../read-model';
import { useRemoteState } from './queries';

/** Both the branch and its counterpart on the remote have commits of their own. */
function useIsDiverged(specId: string): boolean {
  const state = useRemoteState(specId);
  const isUpdateOpen = useBranchUpdateStatus(specId).data?.kind === 'operation';
  const awaited = useAwaitedRead(specId, branchUpdateKeys.remote(specId));

  return (
    state?.branch?.state === 'diverged' &&
    !isUpdateOpen &&
    // Merged here just now: the two are one, or its conflict comes with the next read.
    !isReadAfter(awaited, 'pull-and-merge')
  );
}

export interface UpstreamMerge {
  readonly isDiverged: boolean;
  readonly preview: BranchUpdatePreview | undefined;
  /** The branch on the remote: `origin/nevo/nevo-6`. */
  readonly source: string;
  readonly isOpen: boolean;
  readonly isRunning: boolean;
  readonly stage: string | undefined;
  readonly outdated: 'changed' | 'unread' | undefined;
  readonly isReading: boolean;
  /** The two could not be compared: nobody knows what holds their merge. */
  readonly isFailed: boolean;
  /** Why the merge did not start. */
  readonly failure: string | undefined;
  /** Opens the confirmation. */
  readonly ask: () => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly onRefresh: () => void;
}

/**
 * Both the branch and its counterpart on the remote have commits of their own: a pull merges them.
 * It is the branch update with the remote's branch as its source, so a conflict goes on like any
 * other.
 */
export function useUpstreamMerge(specId: string): UpstreamMerge {
  const { t } = useTranslation();
  const client = useQueryClient();
  const isDiverged = useIsDiverged(specId);
  const upstream = useUpstreamStatus(specId, isDiverged);
  // Read before the page's last operation ended: a merge waits for the next read.
  const awaited = useAwaitedRead(specId, branchUpdateKeys.upstream(specId));
  const { update } = useBranchUpdateCommands(specId);
  const [isOpen, setOpen] = useState(false);
  const [isStale, setStale] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // One id per merge the owner confirms: a retry of the same confirmation replays it.
  const [updateId, setUpdateId] = useState('');
  const stage = useBranchUpdateProgress(specId, updateId, update.isPending);
  // The confirmation goes with the state it asks about.
  if (isOpen && !isDiverged) {
    setOpen(false);
  }

  const preview =
    isDiverged && upstream.data?.kind === 'preview' ? upstream.data.preview : undefined;
  const outdated = isStale ? 'changed' : awaited?.state === 'failed' ? 'unread' : undefined;

  return {
    isDiverged,
    preview,
    source: preview?.integration ? sourceName(preview.integration) : '',
    isOpen: isOpen && isDiverged,
    isRunning: update.isPending,
    stage,
    outdated,
    isReading: awaited !== undefined && !outdated,
    isFailed: isDiverged && upstream.isError && !upstream.isFetching,
    failure: isDiverged ? failure : undefined,
    ask: () => {
      setUpdateId(newId());
      setStale(false);
      setFailure(undefined);
      setOpen(true);
    },
    onCancel: () => setOpen(false),
    onConfirm: () => {
      if (!preview) {
        return;
      }

      update.mutate(
        {
          operationId: updateId,
          base: 'git',
          from: 'upstream',
          previewFingerprint: preview.fingerprint,
          ...(preview.consequences.some(({ requiresConfirmation }) => requiresConfirmation)
            ? { confirmConsequences: true }
            : {}),
        },
        {
          onSuccess: () => setOpen(false),
          onError: (error) => {
            if (branchUpdateRefusal(error)?.code === 'BRANCH_UPDATE_STALE') {
              setStale(true);

              return;
            }

            setOpen(false);
            setFailure(branchUpdateRefusalText(error, t) ?? t('git.branchUpdate.requestFailed'));
          },
        },
      );
    },
    onRefresh: () => {
      setStale(false);
      setUpdateId(newId());
      // The read after the refusal is the one it asks for.
      if (awaited?.state !== 'reading') {
        void (awaited ? readCheckoutAgain(client, specId) : upstream.refetch());
      }
    },
  };
}
