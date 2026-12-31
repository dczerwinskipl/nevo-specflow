import { useEffect, useRef, useState, type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type {
  ChangeRequest,
  HostingFailure,
  HostingProvider,
  MergeChangeRequestRequest,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../../app/useAppServices';
import type { Message } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import type { BranchRef } from '../../read-model';
import { hostRefusalText } from '../hostFailure';
import { isOffered } from './mergeRequest';
import {
  endMerge,
  forgetMerge,
  isChangedSinceRefusal,
  isShown,
  progressOf,
  settleRefusal,
  startMerge,
  useMergeRun,
  type LastRead,
  type MergeProgress,
  type MergeRefusal,
} from './mergeRun';
import { refusalText, unreadText } from './mergeTexts';

/** How the pull request was read, and how to read it again. */
export interface PullRequestRead extends LastRead {
  /** Answers with the pull request as it is now, or why the host or the Runtime did not say. */
  readonly again: () => Promise<{
    readonly changeRequest?: ChangeRequest | undefined;
    readonly failure?: HostingFailure | undefined;
    readonly error?: Error;
  }>;
}

interface Dialog {
  readonly open: boolean;
  readonly opening: number;
  /** The pull request as the dialog shows it, and the user confirms it. */
  readonly shown: ChangeRequest;
}

/** The state of the pull request, read again after the answer, gives these reasons itself. */
const SAID_BY_STATE: ReadonlySet<MergeRefusal['reason']> = new Set(['blocked', 'checking']);

export interface MergedPullRequest {
  /** Whose branch it is of. */
  readonly of: BranchRef;
  readonly provider: HostingProvider;
  readonly changeRequest: ChangeRequest;
  readonly read: PullRequestRead;
  readonly can: { readonly merge: boolean };
  /** What is shown is old: it must not say that it can be merged. */
  readonly stale: boolean;
  /** Its commits are being replaced here. Another operation of Git only adds some. */
  readonly rebasing: boolean;
}

export type PullRequestMerge = ReturnType<typeof usePullRequestMerge>;

/**
 * The merge of one pull request: its dialog, and what is known of a merge that was asked for. The
 * page says the same of a run as the dialog (`MergeRunLine`), so the dialog can be closed at any time.
 */
export function usePullRequestMerge({
  of: ref,
  provider,
  changeRequest,
  read,
  can,
  stale,
  rebasing,
}: MergedPullRequest) {
  const { changeRequestsApi: api } = useAppServices();
  const queryClient = useQueryClient();
  const { i18n } = useTranslation();
  const now = useNow();
  const { number, reference, state, merge } = changeRequest;
  const run = useMergeRun(ref, number);
  // Another `opening` starts from the default method again; closed, the dialog keeps what it says.
  const [dialog, setDialog] = useState<Dialog>({ open: false, opening: 0, shown: changeRequest });
  const closedItself = useRef(false);
  const mergeButton = useRef<HTMLButtonElement>(null);
  const [reading, setReading] = useState(false);
  /** Why the last "Check again" brought nothing. */
  const [unread, setUnread] = useState<Message>();

  // A refusal stays on the page after its dialog, until the pull request changes. Only in this tab:
  // another one can still show it in a dialog. Once it is over, no later change brings it back. Before
  // the first read the pull request is the one of the list, which can be older.
  const [settled, setSettled] = useState<number>();
  const startedAt = run?.run.startedAt;
  if (
    run &&
    !run.sending &&
    settled !== startedAt &&
    read.at > 0 &&
    isChangedSinceRefusal(run.run, changeRequest)
  ) {
    setSettled(startedAt);
  }

  const isRefusalOver =
    !dialog.open && run?.run.refusal !== undefined && !run.sending && settled === startedAt;
  const isRunShown = run !== undefined && isShown(run.run, changeRequest, read);
  const progress: MergeProgress | undefined =
    run && !isRunShown && !isRefusalOver ? progressOf(run, read) : undefined;
  const isRunOver = isRunShown && !run.sending;
  useEffect(() => {
    if (isRunOver) {
      endMerge(ref, number);
    }
  }, [isRunOver, ref, number]);

  const isRead = read.at > 0;
  useEffect(() => {
    if (isRead) {
      settleRefusal(ref, number, changeRequest);
    }
  }, [isRead, ref, number, changeRequest]);

  const show = (next: ChangeRequest | undefined) => {
    setUnread(undefined);
    setDialog(({ opening, shown }) =>
      next ? { open: true, opening: opening + 1, shown: next } : { open: false, opening, shown },
    );
  };

  // Merged, closed or in the queue, by the pull request or by the answer: the page says so.
  const isEnded =
    state !== 'open' ||
    merge?.state === 'queued' ||
    progress?.kind === 'merged' ||
    progress?.kind === 'queued';
  if (isEnded && dialog.open) {
    show(undefined);
  }

  const send = (request: MergeChangeRequestRequest) => {
    setUnread(undefined);
    void startMerge({ api, queryClient, ref, number, request });
  };

  const readAgain = async () => {
    setReading(true);
    try {
      return await read.again();
    } finally {
      setReading(false);
    }
  };

  /** When it cannot be merged now, the dialog closes and the page says why. */
  const mayGoOn = (next: ChangeRequest) => {
    const goesOn = can.merge && isOffered(next);
    closedItself.current = !goesOn;

    return goesOn;
  };

  const refused = progress?.kind === 'refused' && !dialog.open ? progress.refusal : undefined;
  // One state on the page: the refusal, or what is against a merge now.
  const isSaidByState =
    refused !== undefined &&
    merge !== undefined &&
    !stale &&
    state === 'open' &&
    (!isOffered(changeRequest) || SAID_BY_STATE.has(refused.reason));

  return {
    of: ref,
    provider,
    changeRequest,
    canMerge: can.merge,
    /** Until the pull request itself shows how it ended. */
    progress,
    /** What to say in place of the state of the pull request; `undefined`: its state says it. */
    line:
      progress && progress.kind !== 'refused'
        ? ('run' as const)
        : refused && !isSaidByState
          ? ('refusal' as const)
          : undefined,
    /** Why it did not happen, unless the dialog says it. */
    refusal: refused && {
      ...refusalText(refused, changeRequest, provider, now, i18n.language),
      cause: refused,
      isSaidByState: SAID_BY_STATE.has(refused.reason),
    },
    mergedCommit: run?.run.mergedCommit,
    reading,
    dialog,
    unread,
    rebasing,
    /** Of the button that opens the dialog, where the page has one. */
    mergeButton,
    /**
     * After the dialog closed, back to that button; to `heading`, which names the place, when it is
     * gone or cannot be pressed.
     */
    returnFocus: (event: Event, heading: RefObject<HTMLElement | null>) => {
      event.preventDefault();
      const button = mergeButton.current;
      const isThere =
        !isEnded && !closedItself.current && button?.isConnected === true && !button.disabled;
      (isThere ? button : heading.current)?.focus();
    },
    open: () => {
      forgetMerge(ref, number);
      closedItself.current = false;
      show(changeRequest);
    },
    send,
    /** The same request again. */
    retry: () => (run ? send(run.run.request) : undefined),
    check: () => void readAgain(),
    decideAnew: async () => {
      const { changeRequest: next, failure, error } = await readAgain();
      if (next) {
        forgetMerge(ref, number);
        show(mayGoOn(next) ? next : undefined);
      } else {
        setUnread(
          failure
            ? hostRefusalText(failure, provider, now, i18n.language).text
            : unreadText(error, reference),
        );
      }
    },
    /** Somebody pushed after the dialog opened: it goes on with the pull request as it is now. */
    renew: async (signal: AbortSignal) => {
      const { changeRequest: next, failure, error } = await read.again();
      // The dialog was closed, the merge was started, or another method was chosen.
      signal.throwIfAborted();
      if (next) {
        const change = mayGoOn(next) ? { shown: next } : { open: false };
        setDialog((current) => ({ ...current, ...change }));
      } else if (!failure) {
        throw error ?? new Error('The pull request was not read.');
      }

      return next ? undefined : failure;
    },
    close: () => show(undefined),
  };
}
