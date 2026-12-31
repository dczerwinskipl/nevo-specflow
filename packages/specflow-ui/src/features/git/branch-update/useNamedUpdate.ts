import { useEffect, useEffectEvent, useState } from 'react';
import type { TakenBackChoice } from '@nevo/specflow-contracts/specs';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAppServices } from '../../../app/useAppServices';
import {
  branchUpdateKeys,
  readCheckoutAgain,
  useAwaitedRead,
  whileUpdatingBranch,
  type NamedBranch,
} from '../read-model';
import type { RemoteNotice } from '../remote/outcomes';
import type { AskedPreview, OutdatedPreview } from './BranchUpdateDialogs';
import { isOldPreview, namedUpdateErrorNotice, namedUpdateNotice } from './namedUpdateNotice';
import { readAfterBranchUpdate, useBranchUpdateStatus } from './queries';

/** The update of a branch by its name from the integration branch: asking for it, and its answer. */
export interface NamedUpdate {
  readonly isRunning: boolean;
  /** Why the last one changed nothing, while it is about the branch as it is. */
  readonly notice: RemoteNotice | undefined;
  readonly dialog: {
    readonly isOpen: boolean;
    readonly preview: AskedPreview | undefined;
    readonly outdated: OutdatedPreview;
    /** The branch is read again: the dialog asks about it as it is now. */
    readonly isReading: boolean;
    readonly open: () => void;
    readonly onCancel: () => void;
    readonly onConfirm: (takenBack: TakenBackChoice | undefined) => void;
    readonly onRefresh: () => void;
  };
}

/**
 * It happens at once or not at all: no update of such a branch is ever open, so there is nothing to
 * follow, to continue or to abort.
 */
export function useNamedUpdate(ref: NamedBranch): NamedUpdate {
  const { branchUpdateApi } = useAppServices();
  const client = useQueryClient();
  const status = useBranchUpdateStatus(ref);
  const awaited = useAwaitedRead(ref, branchUpdateKeys.status(ref));
  const [isOpen, setOpen] = useState(false);
  const [isStale, setStale] = useState(false);
  const update = useMutation({
    mutationFn: (input: Parameters<typeof branchUpdateApi.updateByName>[1]) =>
      whileUpdatingBranch(client, ref, () => branchUpdateApi.updateByName(ref, input)),
    onSettled: (result) =>
      readAfterBranchUpdate(client, ref, result?.updated === true ? 'update' : undefined),
  });
  const preview = status.data?.kind === 'preview' ? status.data.preview : undefined;
  const isRunning = update.isPending;

  // Somebody updated it elsewhere: there is nothing left to ask about.
  const isNothingToUpdate = preview?.relation?.upToDate === true && !isRunning && !awaited;
  const close = useEffectEvent(() => setOpen(false));
  useEffect(() => {
    if (isNothingToUpdate) {
      close();
    }
  }, [isNothingToUpdate]);

  // An answer about another preview says nothing about this one, unless it is that the branch moved.
  const isSaidOfThis =
    update.variables?.previewFingerprint === preview?.fingerprint ||
    (update.data?.updated === false && update.data.reason === 'changed-meanwhile');
  const notice = update.isError
    ? isOldPreview(update.error)
      ? undefined
      : namedUpdateErrorNotice(update.error)
    : update.data && namedUpdateNotice(update.data);
  const outdated = isStale ? 'changed' : awaited?.state === 'failed' ? 'unread' : undefined;

  return {
    isRunning,
    notice: isSaidOfThis ? notice : undefined,
    dialog: {
      isOpen,
      preview,
      outdated,
      isReading: awaited !== undefined && !outdated,
      open: () => {
        update.reset();
        setStale(false);
        setOpen(true);
      },
      onCancel: () => setOpen(false),
      onConfirm: (takenBack) => {
        if (isRunning || preview?.fingerprint === undefined) {
          return;
        }

        update.mutate(
          { previewFingerprint: preview.fingerprint, ...(takenBack ? { takenBack } : {}) },
          {
            onSuccess: () => setOpen(false),
            onError: (error) => (isOldPreview(error) ? setStale(true) : setOpen(false)),
          },
        );
      },
      onRefresh: () => {
        setStale(false);
        // The read after the refusal is the one it asks for.
        if (awaited?.state !== 'reading') {
          void (awaited ? readCheckoutAgain(client, ref) : status.refetch());
        }
      },
    },
  };
}
