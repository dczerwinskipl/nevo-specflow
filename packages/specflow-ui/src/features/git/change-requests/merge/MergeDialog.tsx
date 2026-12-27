import { useState, type ReactNode } from 'react';
import { Button, DialogDismiss, RadioGroup, RadioGroupOption } from '@nevo/ui';
import type {
  ChangeRequest,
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
import type { RemoteState } from '../../remote/remoteView';
import { ExternalLink } from '../ExternalLink';
import { hostRefusalText } from '../hostFailure';
import { FormRows } from '../FormRows';
import { SignInCommand } from '../SignInCommand';
import { failureOf, type MergeProgress, type MergeRefusal } from './mergeRun';
import { mergeRequestOf } from './mergeRequest';
import { refusalText, withoutCiTitle } from './mergeTexts';

/** What the branch has and the pull request does not. */
export type Outgoing = NonNullable<RemoteState['branch']>['outgoing'];

/** What to do after an answer that was not a merge. `anew`: look at it again and decide again. */
type Next = 'anew' | 'retry' | 'check' | undefined;

function nextAfter({ reason }: MergeRefusal): Next {
  switch (reason) {
    case 'new-commits':
    case 'changed':
    case 'ci-changed':
    case 'checking':
      return 'anew';
    case 'host-failure':
    case 'not-sent':
      return 'retry';
    default:
      return undefined;
  }
}

/** How the commits land on the base branch, then their title in a line of its own. */
function Lands({
  changeRequest: { title, ci },
  merge,
  method,
  provider,
}: {
  readonly changeRequest: ChangeRequest;
  readonly merge: MergeState;
  readonly method: MergeMethod | undefined;
  readonly provider: HostingProvider;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const { base, commits: count, via, methods, state } = merge;
  const how = via === 'queue' || method === undefined ? 'queue' : method;
  const commitTitle = methods.find((one) => one.method === method)?.commitTitle;
  // A squash makes a new commit: without its title, the title of the pull request would be a guess.
  const line = how === 'squash' ? commitTitle : title;

  return (
    <StatusFact
      tone={state === 'ready' ? 'success' : 'attention'}
      title={
        state === 'ready' ? t('git.changeRequests.headline.ready') : say(withoutCiTitle(merge, ci))
      }
      detail={
        line === undefined
          ? t('git.changeRequests.mergeDialog.lands.untitled', { base, provider: provider.name })
          : t(`git.changeRequests.mergeDialog.lands.${how}`, { base, count })
      }
      below={
        line === undefined ? undefined : (
          <p
            className="line-clamp-3 text-body-sm text-content-primary [overflow-wrap:anywhere]"
            data-commit-title=""
          >
            {line}
          </p>
        )
      }
    />
  );
}

/** What does not go in with the merge, and the method, where there is a choice. */
function MethodAndLeftOut({
  merge: { base, methods, via },
  method,
  onMethod,
  outgoing,
  disabled,
}: {
  readonly merge: MergeState;
  readonly method: MergeMethod | undefined;
  readonly onMethod: (method: MergeMethod) => void;
  readonly outgoing: Outgoing | undefined;
  readonly disabled: boolean;
}) {
  const { t } = useTranslation();
  const { code = 0, records = 0, commits = [] } = outgoing ?? {};
  const hasChoice = via === 'merge' && methods.length > 1 && method !== undefined;
  if (code === 0 && !hasChoice) {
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
    </FormRows>
  );
}

/**
 * The confirmation of a merge, and what came of it. It shows the pull request as it was when it
 * opened (`shown`): the Runtime compares and refuses anything newer. Closing it stops nothing.
 */
export function MergeDialog({
  open,
  opening,
  provider,
  shown,
  progress,
  outgoing,
  reading,
  unread,
  onMerge,
  onRetry,
  onCheck,
  onAnew,
  onClose,
  onCloseAutoFocus,
}: {
  readonly open: boolean;
  /** Counts the openings: each starts from the default method. */
  readonly opening: number;
  readonly provider: HostingProvider;
  readonly shown: ChangeRequest;
  /** Absent: nothing was asked for yet. */
  readonly progress: MergeProgress | undefined;
  readonly outgoing: Outgoing | undefined;
  /** The pull request is read again because the user asked for it. */
  readonly reading: boolean;
  /** Why it could not be read then. */
  readonly unread: Message | undefined;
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
  const { reference, url, merge } = shown;
  const [chosen, setChosen] = useState<{ opening: number; method: MergeMethod }>();
  const method =
    (chosen?.opening === opening ? chosen.method : undefined) ??
    merge?.defaultMethod ??
    merge?.methods[0]?.method;
  const queue = merge?.via === 'queue';
  const request = merge && mergeRequestOf(merge, method);
  // Merged or in the queue, the dialog closes as it is.
  const sending =
    progress?.kind === 'sending' || progress?.kind === 'merged' || progress?.kind === 'queued';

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

  const answered = statusOf();
  const actions: Record<
    NonNullable<Next>,
    { readonly label: string; readonly start: () => void }
  > = {
    anew: { label: t('git.changeRequests.checkAgain'), start: onAnew },
    check: { label: t('git.changeRequests.checkAgain'), start: onCheck },
    retry: { label: t('common.retry'), start: onRetry },
  };
  const action = answered?.next && actions[answered.next];
  const confirm = t(
    merge?.state === 'allowed-without-ci'
      ? `git.changeRequests.mergeDialog.anyway.${merge.ci ?? 'unknown'}.${queue ? 'queue' : 'merge'}`
      : queue
        ? 'git.changeRequests.mergeDialog.queue'
        : 'git.changeRequests.mergeDialog.merge',
  );
  const footer: ReactNode = answered ? (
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
        variant={sending || merge?.state !== 'ready' ? 'secondary' : 'primary'}
        disabled={sending || request === undefined}
        aria-busy={sending}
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
            <Lands changeRequest={shown} merge={merge} method={method} provider={provider} />
            <MethodAndLeftOut
              merge={merge}
              method={method}
              onMethod={(next) => setChosen({ opening, method: next })}
              outgoing={outgoing}
              disabled={sending}
            />
          </>
        ) : null}
      </div>
    </LongDialog>
  );
}
