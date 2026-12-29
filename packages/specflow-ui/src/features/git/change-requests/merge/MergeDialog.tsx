import { useState, type ReactNode } from 'react';
import { Button, DialogDismiss, RadioGroup, RadioGroupOption } from '@nevo/ui';
import type {
  ChangeRequest,
  HostingFailure,
  HostingProvider,
  MergeChangeRequestRequest,
  MergeMethod,
  MergeState,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { message, useMessage, type Message } from '../../../../i18n/message';
import { Row, StatusFact, type DialogStatus } from '../../../../shared/dialog-status';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { LongDialog } from '../../branch-update/BranchUpdateDialogs';
import { CommitLines } from '../../branch-update/StatusParts';
import { useSquashMessage } from '../../read-model';
import type { RemoteState } from '../../remote/remoteView';
import { ExternalLink } from '../ExternalLink';
import { hostRefusalText } from '../hostFailure';
import { FormRows } from '../FormRows';
import { SignInCommand } from '../SignInCommand';
import { failureOf, type MergeProgress } from './mergeRun';
import { mergeRequestOf, type SquashText } from './mergeRequest';
import { nextAfter, refusalText, withoutCiTitle, type Next } from './mergeTexts';

/** What the branch has and the pull request does not. */
export type Outgoing = NonNullable<RemoteState['branch']>['outgoing'];

/** The rest of a squash commit, closed at first; without one the commit has only its title. */
function CommitDescription({ text }: { readonly text: SquashText | undefined }) {
  const { t } = useTranslation();
  const name = t('git.changeRequests.mergeDialog.description');
  if (text?.commitBody === '') {
    return null;
  }

  return (
    <FormRows>
      {text ? (
        <Row quiet name={name} show={t('git.changeRequests.show')}>
          <div
            role="region"
            aria-label={name}
            // Focusable, so it scrolls from the keyboard too.
            tabIndex={0}
            // Half a line at the edge shows that there is more.
            className="scrollbar-subtle max-h-[min(40dvh,12.5lh)] min-w-0 overflow-y-auto overscroll-contain rounded-control-inline whitespace-pre-wrap text-content-primary wrap-anywhere focus-visible:outline-2 focus-visible:outline-focus-ring"
            data-commit-body=""
          >
            {text.commitBody}
          </div>
          {text.authorsIncomplete ? (
            <p>{t('git.changeRequests.mergeDialog.authorsIncomplete')}</p>
          ) : null}
        </Row>
      ) : (
        // As tall as the row that takes its place.
        <li
          className="flex min-h-6 min-w-0 items-center justify-between gap-x-4"
          data-description-loading=""
        >
          <span>{name}</span>
          <span className="shrink-0 text-content-muted">{t('common.loading')}</span>
        </li>
      )}
    </FormRows>
  );
}

/** How the commits land on the base branch, then their text. A merge queue writes its own. */
function Lands({
  changeRequest: { title, reference, ci },
  merge,
  method,
  text,
}: {
  readonly changeRequest: ChangeRequest;
  readonly merge: MergeState;
  readonly method: MergeMethod | undefined;
  /** Of a squash commit; absent until it is read. */
  readonly text: SquashText | undefined;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const { base, commits: count, via, state } = merge;
  const how = via === 'queue' || method === undefined ? 'queue' : method;
  const line =
    how === 'queue'
      ? undefined
      : how === 'squash'
        ? (text?.commitTitle ?? `${title} (${reference})`)
        : title;

  return (
    <StatusFact
      tone={state === 'ready' ? 'success' : 'attention'}
      title={
        state === 'ready' ? t('git.changeRequests.headline.ready') : say(withoutCiTitle(merge, ci))
      }
      detail={t(`git.changeRequests.mergeDialog.lands.${how}`, { base, count })}
      below={
        line === undefined ? undefined : (
          <div className="grid min-w-0 gap-2">
            <p className="text-content-primary wrap-anywhere" data-commit-title="">
              {line}
            </p>
            {how === 'squash' ? <CommitDescription text={text} /> : null}
          </div>
        )
      }
    />
  );
}

/** What does not go in with the merge, and the method, where there is a choice. */
function MethodAndLeftOut({
  merge: { base, methods, via },
  provider,
  method,
  onMethod,
  outgoing,
  rebasing,
  disabled,
}: {
  readonly merge: MergeState;
  readonly provider: HostingProvider;
  readonly method: MergeMethod | undefined;
  readonly onMethod: (method: MergeMethod) => void;
  readonly outgoing: Outgoing | undefined;
  readonly rebasing: boolean;
  readonly disabled: boolean;
}) {
  const { t } = useTranslation();
  const { code = 0, records = 0, commits = [] } = outgoing ?? {};
  const hasChoice = via === 'merge' && methods.length > 1 && method !== undefined;
  if (code === 0 && !hasChoice && !rebasing) {
    return null;
  }

  return (
    <FormRows>
      {hasChoice ? (
        <Row
          name={t('git.changeRequests.mergeDialog.method', {
            method: t(`git.changeRequests.mergeDialog.methods.${method}.short`),
          })}
          show={t('git.changeRequests.mergeDialog.change')}
        >
          <RadioGroup
            aria-label={t('git.changeRequests.mergeDialog.methodLabel')}
            value={method}
            disabled={disabled}
            onValueChange={(value) => onMethod(value as MergeMethod)}
          >
            {methods.map((one) => (
              <RadioGroupOption
                key={one.method}
                value={one.method}
                label={t(`git.changeRequests.mergeDialog.methods.${one.method}.name`)}
                description={t(`git.changeRequests.mergeDialog.methods.${one.method}.effect`)}
              />
            ))}
          </RadioGroup>
        </Row>
      ) : null}
      {code > 0 ? (
        <Row
          name={t('git.changeRequests.mergeDialog.leftOut', { count: code, base })}
          show={t('git.changeRequests.show')}
        >
          {/* The list does not say which of the commits only record the work in SpecFlow. */}
          {records === 0 && commits.length > 0 ? <CommitLines commits={commits} /> : null}
        </Row>
      ) : null}
      {rebasing ? <Row name={t(`git.changeRequests.mergeDialog.rebasing.${provider.id}`)} /> : null}
    </FormRows>
  );
}

/**
 * The confirmation of a merge, and what came of it. It shows the pull request as it was when it
 * opened (`shown`): the Runtime compares and refuses anything newer. Closing it stops nothing.
 */
export function MergeDialog({
  specId,
  open,
  opening,
  provider,
  shown,
  progress,
  outgoing,
  rebasing,
  reading,
  unread,
  onOtherHead,
  onMerge,
  onRetry,
  onCheck,
  onAnew,
  onClose,
  onCloseAutoFocus,
}: {
  readonly specId: string;
  readonly open: boolean;
  /** Counts the openings: each starts from the default method. */
  readonly opening: number;
  readonly provider: HostingProvider;
  readonly shown: ChangeRequest;
  /** Absent: nothing was asked for yet. */
  readonly progress: MergeProgress | undefined;
  readonly outgoing: Outgoing | undefined;
  /** The commits of the branch are being rebased in the checkout: the merge takes those on the host. */
  readonly rebasing: boolean;
  /** The pull request is read again because the user asked for it. */
  readonly reading: boolean;
  /** Why it could not be read then. */
  readonly unread: Message | undefined;
  /** The text of the commit is about other commits: reads the pull request again into `shown`. */
  readonly onOtherHead: () => Promise<HostingFailure | undefined>;
  readonly onMerge: (request: MergeChangeRequestRequest) => void;
  /** The same request again. */
  readonly onRetry: () => void;
  readonly onCheck: () => void;
  readonly onAnew: () => void;
  readonly onClose: () => void;
  readonly onCloseAutoFocus: (event: Event) => void;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { number, reference, url, merge } = shown;
  const [chosen, setChosen] = useState<{ opening: number; method: MergeMethod }>();
  const method =
    (chosen?.opening === opening ? chosen.method : undefined) ??
    merge?.defaultMethod ??
    merge?.methods[0]?.method;
  const queue = merge?.via === 'queue';
  // Merged or in the queue, the dialog closes as it is.
  const sending =
    progress?.kind === 'sending' || progress?.kind === 'merged' || progress?.kind === 'queued';
  const isSquash = !queue && method === 'squash';
  const read = useSquashMessage(specId, number, merge?.headCommit, {
    opening,
    enabled: open && isSquash && !progress,
    onOtherHead,
  });
  const answer =
    read.data?.status === 'available' && !read.isFetching ? read.data.message : undefined;
  const text = answer?.headCommit === merge?.headCommit ? answer : undefined;
  const request = merge && mergeRequestOf(merge, method, text);
  const isAsking = !progress && isSquash;
  const isLoadingText = isAsking && (read.isPending || read.isFetching);

  function statusOf(): { readonly status: DialogStatus; readonly next?: Next } | undefined {
    const text = (key: Message, detail?: Message): DialogStatus => ({
      title: say(key),
      ...(detail ? { detail: say(detail) } : {}),
    });

    switch (progress?.kind) {
      case undefined:
      case 'sending':
      case 'merged':
      case 'queued':
        return undefined;
      case 'checking':
        return {
          status: {
            tone: 'busy',
            ...text(message('git.changeRequests.mergeRun.checking', { reference })),
          },
        };
      case 'other':
        return {
          status: {
            tone: 'busy',
            ...text(
              message('git.changeRequests.mergeRun.other', { reference }),
              progress.method &&
                message('git.changeRequests.mergeDialog.method', {
                  method: message(
                    `git.changeRequests.mergeDialog.methods.${progress.method}.short`,
                  ),
                }),
            ),
          },
        };
      case 'not-confirmed':
        return {
          status: text(
            message('git.changeRequests.mergeRun.notConfirmed', { provider: provider.name }),
            message('git.changeRequests.mergeRun.stillOpen', { reference }),
          ),
          next: 'retry',
        };
      case 'unknown':
        return {
          status: text(
            message('git.changeRequests.mergeRun.unknown'),
            message('git.changeRequests.refusal.silent', {
              provider: progress.silent === 'host' ? provider.name : 'SpecFlow',
            }),
          ),
          next: 'check',
        };
      case 'refused': {
        const { refusal } = progress;
        const failure = failureOf(refusal);
        const signIn = failure && hostRefusalText(failure, provider, now, i18n.language).signIn;
        const { title, details } = refusalText(refusal, shown, provider, now, i18n.language);

        return {
          status: {
            title: say(title),
            detail: [...details, ...(unread ? [unread] : [])].map((line) => (
              <div key={line.key}>{say(line)}</div>
            )),
            ...(refusal.reason === 'refused'
              ? {
                  detail: (
                    <ExternalLink href={url}>
                      {t(`git.changeRequests.mergeRun.seeReason.${provider.id}`)}
                    </ExternalLink>
                  ),
                }
              : {}),
            ...(signIn
              ? { show: t(signIn.label), behind: <SignInCommand>{signIn.code}</SignInCommand> }
              : {}),
          },
          next: nextAfter(refusal),
        };
      }
    }
  }

  /** Why there is no text of the squash commit. Another method, where there is one, stays open. */
  function textStatus(): DialogStatus | undefined {
    if (!isAsking || text || isLoadingText) {
      return undefined;
    }

    const failure = read.data?.status === 'available' ? read.data.failure : undefined;
    const why = failure && hostRefusalText(failure, provider, now, i18n.language);
    const reason = read.isError
      ? message('git.changeRequests.refusal.silent', { provider: 'SpecFlow' })
      : why?.text;

    return {
      title: t('git.changeRequests.mergeDialog.descriptionUnread'),
      ...(reason ? { detail: say(reason) } : {}),
      ...(why?.signIn
        ? { show: t(why.signIn.label), behind: <SignInCommand>{why.signIn.code}</SignInCommand> }
        : {}),
    };
  }

  const answered = statusOf();
  const unreadText = textStatus();
  const actions: Record<
    NonNullable<Next>,
    { readonly label: string; readonly start: () => void }
  > = {
    anew: { label: t('git.changeRequests.checkAgain'), start: onAnew },
    check: { label: t('git.changeRequests.checkAgain'), start: onCheck },
    retry: { label: t('common.retry'), start: onRetry },
  };
  const action = unreadText
    ? { label: t('git.changeRequests.checkAgain'), start: () => void read.refetch() }
    : answered?.next && actions[answered.next];
  const confirm = t(
    merge?.state === 'allowed-without-ci'
      ? `git.changeRequests.mergeDialog.anyway.${merge.ci ?? 'unknown'}.${queue ? 'queue' : 'merge'}`
      : queue
        ? 'git.changeRequests.mergeDialog.queue'
        : 'git.changeRequests.mergeDialog.merge',
  );
  const footer: ReactNode =
    answered || unreadText ? (
      <>
        <DialogDismiss onClick={onClose}>{t('git.changeRequests.closeWindow')}</DialogDismiss>
        {action ? (
          <Button disabled={reading} aria-busy={reading} onClick={action.start}>
            {action.label}
          </Button>
        ) : null}
      </>
    ) : (
      <>
        <DialogDismiss onClick={onClose}>
          {t(sending ? 'git.changeRequests.closeWindow' : 'common.cancel')}
        </DialogDismiss>
        <Button
          variant={sending || isLoadingText || merge?.state !== 'ready' ? 'secondary' : 'primary'}
          disabled={sending || request === undefined}
          aria-busy={sending || isLoadingText}
          onClick={() => (request ? onMerge(request) : undefined)}
        >
          {sending
            ? t(
                queue
                  ? 'git.changeRequests.mergeDialog.queueing'
                  : 'git.changeRequests.mergeDialog.merging',
              )
            : confirm}
        </Button>
      </>
    );

  return (
    <LongDialog
      open={open}
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={t(
        queue
          ? 'git.changeRequests.mergeDialog.queueTitle'
          : 'git.changeRequests.mergeDialog.title',
        { reference },
      )}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={footer}
    >
      {/* 24 px between the groups of the dialog. */}
      <div className="grid min-w-0 gap-6" data-merge-dialog={progress?.kind ?? 'form'}>
        {answered ? (
          <StatusFact {...answered.status} />
        ) : merge ? (
          <>
            {unreadText ? (
              <StatusFact {...unreadText} />
            ) : (
              <Lands changeRequest={shown} merge={merge} method={method} text={text} />
            )}
            <MethodAndLeftOut
              merge={merge}
              provider={provider}
              method={method}
              onMethod={(next) => setChosen({ opening, method: next })}
              outgoing={outgoing}
              rebasing={rebasing}
              disabled={sending}
            />
          </>
        ) : null}
      </div>
    </LongDialog>
  );
}
