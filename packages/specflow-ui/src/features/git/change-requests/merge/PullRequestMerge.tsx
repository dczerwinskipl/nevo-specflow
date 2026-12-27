import { useEffect, useState, type RefObject } from 'react';
import { Button } from '@nevo/ui';
import { useQueryClient } from '@tanstack/react-query';
import type {
  ChangeRequest,
  HostingProvider,
  MergeChangeRequestRequest,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../../app/useAppServices';
import { useMessage } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { MergeDialog, type Outgoing } from './MergeDialog';
import { MergeLine } from './MergeLine';
import { isOffered } from './mergeRequest';
import {
  forgetMerge,
  progressOf,
  startMerge,
  useMergeRun,
  type LastRead,
  type MergeProgress,
  type MergeRefusal,
} from './mergeRun';
import { refusalText } from './mergeTexts';
import { StatusLine } from './StatusLine';
import { useMarkReady } from './useMarkReady';

/** How the pull request was read, and how to read it again. */
export interface PullRequestRead extends LastRead {
  /** Answers with the pull request as it is now; nothing when it could not be read. */
  readonly again: () => Promise<ChangeRequest | undefined>;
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
  readonly onRetry: () => void;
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
    case 'not-confirmed':
      return (
        <StatusLine
          tone="attention"
          title={t('git.changeRequests.mergeRun.notConfirmed', { provider: provider.name })}
          detail={t('git.changeRequests.mergeRun.stillOpen', { reference })}
          end={again(t('common.retry'), onRetry)}
        />
      );
    case 'unknown':
      return (
        <StatusLine
          tone="attention"
          title={t('git.changeRequests.mergeRun.unknown')}
          detail={t('git.changeRequests.refusal.silent', {
            provider: progress.silent === 'host' ? provider.name : 'SpecFlow',
          })}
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
  /** Gets the focus when the merge ends what the focus was on. */
  readonly resultRef: RefObject<HTMLElement | null>;
}) {
  const { changeRequestsApi: api } = useAppServices();
  const queryClient = useQueryClient();
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { number, reference, state, merge } = changeRequest;
  const run = useMergeRun(specId, number);
  const ready = useMarkReady(specId, provider, changeRequest);
  // Another `opening` starts from the default method again; closed, the dialog keeps what it says.
  const [dialog, setDialog] = useState<Dialog>({ open: false, opening: 0, shown: changeRequest });
  const [reading, setReading] = useState(false);

  // Merged, closed or in the queue: the pull request itself says how it ended.
  const isEnded = state !== 'open' || merge?.state === 'queued';
  const mergedCommit = run?.run.mergedCommit;
  const isRunEnded = isEnded && run !== undefined && !run.sending && mergedCommit === undefined;
  useEffect(() => {
    if (isRunEnded) {
      forgetMerge(specId, number);
    }
  }, [isRunEnded, specId, number]);

  const show = (next: ChangeRequest | undefined) =>
    setDialog(({ opening, shown }) =>
      next ? { open: true, opening: opening + 1, shown: next } : { open: false, opening, shown },
    );
  if (isEnded && dialog.open) {
    show(undefined);
  }

  const progress =
    run && !isEnded && mergedCommit === undefined ? progressOf(run, read) : undefined;
  const send = (request: MergeChangeRequestRequest) =>
    void startMerge({ api, queryClient, specId, number, request });
  const retry = () => (run ? send(run.run.request) : undefined);
  const readAgain = async () => {
    setReading(true);
    try {
      return await read.again();
    } finally {
      setReading(false);
    }
  };

  const decideAnew = async () => {
    const next = await readAgain();
    if (next) {
      forgetMerge(specId, number);
      // When it cannot be merged now, the page says why.
      show(isOffered(next) ? next : undefined);
    }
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
    show(changeRequest);
  };

  const refusal =
    progress?.kind === 'refused' && !dialog.open
      ? {
          reason: progress.refusal.reason,
          ...refusalText(progress.refusal, changeRequest, provider, now, i18n.language),
        }
      : undefined;
  const line =
    progress && progress.kind !== 'refused' ? (
      <RunLine
        progress={progress}
        reference={reference}
        provider={provider}
        reading={reading}
        onRetry={retry}
        onCheck={() => void readAgain()}
      />
    ) : merge && !stale && state === 'open' ? (
      <MergeLine
        provider={provider}
        changeRequest={changeRequest}
        merge={merge}
        note={note}
        refusal={
          refusal && !SAID_BY_LINE.has(refusal.reason)
            ? [refusal.title, ...refusal.details].map((part) => say(part)).join('. ')
            : undefined
        }
        onUpdateBranch={onUpdateBranch}
        onMerge={can.merge ? open : undefined}
        ready={can.push ? ready : undefined}
      />
    ) : refusal ? (
      <StatusLine
        tone="attention"
        title={say(refusal.title)}
        detail={refusal.details.map((part) => (
          <div key={part.key}>{say(part)}</div>
        ))}
      />
    ) : undefined;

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
        opening={dialog.opening}
        provider={provider}
        shown={dialog.shown}
        progress={progress}
        outgoing={outgoing}
        reading={reading}
        onMerge={send}
        onRetry={retry}
        onCheck={() => void readAgain()}
        onAnew={() => void decideAnew()}
        onClose={close}
        onCloseAutoFocus={(event) => {
          if (isEnded) {
            event.preventDefault();
            resultRef.current?.focus();
          }
        }}
      />
    </>
  );
}
