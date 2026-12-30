import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import { Button } from '@nevo/ui';
import { useQueryClient } from '@tanstack/react-query';
import type {
  ChangeRequest,
  HostingFailure,
  HostingProvider,
  MergeChangeRequestRequest,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../../app/useAppServices';
import { useMessage, type Message } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { changeRequestKeys, useAwaitedRead, useCheckoutGitState } from '../../read-model';
import { ExternalLink } from '../ExternalLink';
import { hostRefusalText } from '../hostFailure';
import { MergeDialog, type Outgoing } from './MergeDialog';
import { MergeLine } from './MergeLine';
import { isOffered } from './mergeRequest';
import {
  endMerge,
  forgetMerge,
  isShown,
  progressOf,
  startMerge,
  useMergeRun,
  type LastRead,
  type MergeProgress,
  type MergeRefusal,
} from './mergeRun';
import { nextAfter, refusalText, unreadText } from './mergeTexts';
import { StatusLine } from './StatusLine';
import { useMarkReady } from './useMarkReady';

/** How the pull request was read, and how to read it again. */
export interface PullRequestRead extends LastRead {
  /** Answers with the pull request as it is now, or why the host or the Runtime did not say. */
  readonly again: () => Promise<{
    readonly changeRequest?: ChangeRequest | undefined;
    readonly failure?: HostingFailure | undefined;
    readonly error?: Error;
  }>;
}

/** Another page asked for the merge: the dialog opens once, when it is known that it can. */
export interface AskedMerge {
  readonly isAsked: boolean;
  readonly onAnswered: () => void;
}

interface Dialog {
  readonly open: boolean;
  readonly opening: number;
  /** The pull request as the dialog shows it, and the user confirms it. */
  readonly shown: ChangeRequest;
}

/** The merge line, read again after the answer, gives these reasons itself. */
const SAID_BY_LINE: ReadonlySet<MergeRefusal['reason']> = new Set(['blocked', 'checking']);

/** A merge that was asked for and has not shown yet, in the place of the merge line. */
function RunLine({
  progress,
  reference,
  provider,
  reading,
  onRetry,
  onCheck,
}: {
  readonly progress: Exclude<MergeProgress, { readonly kind: 'refused' }>;
  readonly reference: string;
  readonly provider: HostingProvider;
  readonly reading: boolean;
  /** Absent: the user may not merge in SpecFlow. */
  readonly onRetry: (() => void) | undefined;
  readonly onCheck: () => void;
}) {
  const { t } = useTranslation();
  const again = (label: string, onClick: () => void) => (
    <Button variant="secondary" disabled={reading} aria-busy={reading} onClick={onClick}>
      {label}
    </Button>
  );

  switch (progress.kind) {
    case 'sending':
      return <StatusLine tone="busy" title={t('git.changeRequests.mergeDialog.merging')} />;
    case 'checking':
      return (
        <StatusLine tone="busy" title={t('git.changeRequests.mergeRun.checking', { reference })} />
      );
    case 'other':
      return (
        <StatusLine tone="busy" title={t('git.changeRequests.mergeRun.other', { reference })} />
      );
    case 'merged':
      return (
        <StatusLine
          tone="success"
          title={t('git.changeRequests.mergeRun.merged', { reference })}
          detail={
            progress.commit === undefined
              ? undefined
              : t('git.changeRequests.mergeRun.otherCommit', {
                  commit: progress.commit.slice(0, 7),
                })
          }
        />
      );
    case 'queued':
      return <StatusLine tone="waits" title={t('git.changeRequests.headline.queued')} />;
    case 'not-confirmed':
      return (
        <StatusLine
          tone="attention"
          title={t('git.changeRequests.mergeRun.notConfirmed', { provider: provider.name })}
          detail={t('git.changeRequests.mergeRun.stillOpen', { reference })}
          end={onRetry ? again(t('common.retry'), onRetry) : undefined}
        />
      );
    case 'unknown':
      return (
        <StatusLine
          tone="attention"
          // Who does not answer stands over the band.
          title={t('git.changeRequests.mergeRun.unknown')}
          end={again(t('git.changeRequests.checkAgain'), onCheck)}
        />
      );
  }
}

/**
 * The merge of the chosen pull request: its line in the band with the result of CI, the dialog, and
 * what is known of a merge that was asked for. The line and the dialog say the same of a run, so the
 * dialog can be closed at any time.
 */
export function PullRequestMerge({
  specId,
  provider,
  changeRequest,
  read,
  can,
  stale,
  outgoing,
  note,
  onUpdateBranch,
  asked,
  resultRef,
}: {
  readonly specId: string;
  readonly provider: HostingProvider;
  readonly changeRequest: ChangeRequest;
  readonly read: PullRequestRead;
  readonly can: { readonly push: boolean; readonly merge: boolean };
  /** What is shown is old: it must not say that it can be merged. */
  readonly stale: boolean;
  readonly outgoing: Outgoing | undefined;
  readonly note: string | undefined;
  readonly onUpdateBranch: (() => void) | undefined;
  readonly asked?: AskedMerge | undefined;
  /** Gets the focus when the dialog closes by itself: what opened it may be gone. */
  readonly resultRef: RefObject<HTMLElement | null>;
}) {
  const { changeRequestsApi: api } = useAppServices();
  const queryClient = useQueryClient();
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { number, reference, state, merge } = changeRequest;
  const run = useMergeRun(specId, number);
  const waiting = useAwaitedRead(specId, changeRequestKeys.details(specId, number))?.holds === true;
  const ready = useMarkReady(specId, provider, changeRequest);
  // Another `opening` starts from the default method again; closed, the dialog keeps what it says.
  const [dialog, setDialog] = useState<Dialog>({ open: false, opening: 0, shown: changeRequest });
  const closedItself = useRef(false);
  const [reading, setReading] = useState(false);
  /** Why the last "Check again" brought nothing. */
  const [unread, setUnread] = useState<Message>();

  // Another operation adds commits; only a rebase replaces those the host has.
  const { state: checkout } = useCheckoutGitState(specId, {
    onlyDuringOperation: true,
    enabled: can.merge && isOffered(changeRequest),
  });

  const isRunShown = run !== undefined && isShown(run.run, changeRequest, read);
  const progress = run && !isRunShown ? progressOf(run, read) : undefined;
  const mergedCommit = run?.run.mergedCommit;
  const isRunOver = isRunShown && !run.sending;
  useEffect(() => {
    if (isRunOver) {
      endMerge(specId, number);
    }
  }, [isRunOver, specId, number]);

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
    void startMerge({ api, queryClient, specId, number, request });
  };

  const retry = () => (run ? send(run.run.request) : undefined);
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

  const decideAnew = async () => {
    const { changeRequest: next, failure, error } = await readAgain();
    if (next) {
      forgetMerge(specId, number);
      show(mayGoOn(next) ? next : undefined);
    } else {
      setUnread(
        failure
          ? hostRefusalText(failure, provider, now, i18n.language).text
          : unreadText(error, reference),
      );
    }
  };

  /** Somebody pushed after the dialog opened: it goes on with the pull request as it is now. */
  const renew = async (signal: AbortSignal) => {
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
  };

  const close = () => {
    show(undefined);
    // Read in the dialog: the line need not repeat it.
    if (progress?.kind === 'refused') {
      forgetMerge(specId, number);
    }
  };

  const open = () => {
    forgetMerge(specId, number);
    closedItself.current = false;
    show(changeRequest);
  };

  // Until the checks are read the pull request is the one of the list, which can be older.
  const isAsked = asked?.isAsked === true && read.at > 0;
  const answer = useEffectEvent(() => {
    if (can.merge && !stale && isOffered(changeRequest) && progress === undefined) {
      open();
    }

    asked?.onAnswered();
  });
  useEffect(() => {
    if (isAsked) {
      answer();
    }
  }, [isAsked]);

  const refused = progress?.kind === 'refused' && !dialog.open ? progress.refusal : undefined;
  const refusal = refused && refusalText(refused, changeRequest, provider, now, i18n.language);
  // One state in the line: the refusal, or what is against a merge now.
  const isAgainst = merge && !stale && !isOffered(changeRequest);

  /** A merge that did not happen, in the place of "Ready to merge". Here it always goes on. */
  function refusalLine() {
    if (!refused || !refusal) {
      return undefined;
    }

    const isRetry = nextAfter(refused) === 'retry' && can.merge;

    return (
      <StatusLine
        tone="attention"
        title={say(refusal.title)}
        detail={
          refused.reason === 'refused' ? (
            <ExternalLink href={changeRequest.url}>
              {t(`git.changeRequests.mergeRun.seeReason.${provider.id}`)}
            </ExternalLink>
          ) : (
            refusal.details.map((part) => <div key={part.key}>{say(part)}</div>)
          )
        }
        end={
          <Button
            variant="secondary"
            disabled={reading}
            aria-busy={reading}
            onClick={isRetry ? retry : () => void decideAnew()}
          >
            {t(isRetry ? 'common.retry' : 'git.changeRequests.checkAgain')}
          </Button>
        }
      />
    );
  }

  const line =
    progress && progress.kind !== 'refused' ? (
      <RunLine
        progress={progress}
        reference={reference}
        provider={provider}
        reading={reading}
        onRetry={can.merge ? retry : undefined}
        onCheck={() => void readAgain()}
      />
    ) : merge &&
      !stale &&
      state === 'open' &&
      (!refused || isAgainst || SAID_BY_LINE.has(refused.reason)) ? (
      <MergeLine
        provider={provider}
        changeRequest={changeRequest}
        merge={merge}
        waiting={waiting}
        note={note}
        refusal={
          refused && refusal && !SAID_BY_LINE.has(refused.reason)
            ? [refusal.title, ...refusal.details].map((part) => say(part)).join('. ')
            : undefined
        }
        onUpdateBranch={onUpdateBranch}
        onMerge={can.merge ? open : undefined}
        ready={can.push ? ready : undefined}
      />
    ) : (
      refusalLine()
    );

  return (
    <>
      {line ? (
        <div className="mt-4" data-merge-state={progress?.kind ?? merge?.state}>
          {line}
        </div>
      ) : null}
      {state === 'merged' && mergedCommit !== undefined ? (
        <p className="mt-4 text-body-sm text-content-secondary" data-merged-commit="">
          {t('git.changeRequests.mergeRun.otherCommit', { commit: mergedCommit.slice(0, 7) })}
        </p>
      ) : null}
      <MergeDialog
        open={dialog.open}
        specId={specId}
        opening={dialog.opening}
        provider={provider}
        shown={dialog.shown}
        progress={progress}
        outgoing={outgoing}
        rebasing={checkout?.operation?.kind === 'rebase'}
        reading={reading}
        unread={unread}
        onRenew={renew}
        onMerge={send}
        onRetry={retry}
        onCheck={() => void readAgain()}
        onAnew={() => void decideAnew()}
        onClose={close}
        onCloseAutoFocus={(event) => {
          if (isEnded || closedItself.current) {
            event.preventDefault();
            resultRef.current?.focus();
          }
        }}
      />
    </>
  );
}
