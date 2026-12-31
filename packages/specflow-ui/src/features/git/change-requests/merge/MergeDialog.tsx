import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Button, cn, DialogDismiss, RadioGroup, RadioGroupOption } from '@nevo/ui';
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
import { useSquashMessage, type BranchRef, type SquashText } from '../../read-model';
import type { MergeFacts } from '../../repository/model/pulls';
import { ExternalLink } from '../ExternalLink';
import { FormRows } from '../FormRows';
import { hostRefusalText } from '../hostFailure';
import { hasLists, LeftOutList, type OutsideList } from '../LeftOutList';
import { AGENT_ADDS, LEFT_OUT, mergeDialogTitle } from '../pageTexts';
import { SignInCommand } from '../SignInCommand';
import { failureOf, type MergeProgress } from './mergeRun';
import { mergeRequestOf } from './mergeRequest';
import { nextAfter, refusalText, unreadText, withoutCiTitle, type Next } from './mergeTexts';

/** On the text of a line with an icon: everything in the dialog stands on that edge. */
const ON_TEXT = 'pl-5.5';

/** The rest of a squash commit, closed at first; without one the commit has only its title. */
function CommitDescription({ text }: { readonly text: SquashText | undefined }) {
  const { t } = useTranslation();
  const say = useMessage();
  const name = t('git.changeRequests.mergeDialog.description');
  if (text?.commitBody === '') {
    return null;
  }

  return (
    <FormRows>
      {text ? (
        <Row quiet name={name} show={t('git.changeRequests.show')} hide={say(LEFT_OUT.hide)}>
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

/** What the commit on the base branch says. */
function CommitText({
  title,
  text,
  squash,
}: {
  readonly title: string;
  /** Of a squash commit; absent until it is read. */
  readonly text: SquashText | undefined;
  readonly squash: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid min-w-0 gap-2">
      <p className="text-content-primary wrap-anywhere" data-commit-title="">
        {title}
      </p>
      {squash ? <CommitDescription text={text} /> : null}
      {squash && text?.authorsIncomplete ? (
        // Announced with the status, which says it too.
        <p aria-hidden="true" className="text-content-muted" data-authors-incomplete="">
          {t('git.changeRequests.mergeDialog.authorsIncomplete')}
        </p>
      ) : null}
    </div>
  );
}

/** A second click, meant for the button before, is over by then. */
const SECOND_CLICK_MS = 600;

/** What the merge does not take, or that nobody can say it now; in the words of the page. */
function OutsideRow({
  base,
  leftOut,
  isAgentWorking,
  onOpenList,
  isFirst,
}: {
  readonly base: string;
  readonly leftOut: NonNullable<MergeFacts['leftOut']>;
  readonly isAgentWorking: boolean;
  readonly onOpenList: ((list: OutsideList) => void) | undefined;
  /** It has the icon of the dialog. */
  readonly isFirst: boolean;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const edge = isFirst ? ON_TEXT : undefined;

  return (
    <Row
      attention={isFirst}
      name={
        typeof leftOut === 'object'
          ? say(leftOut.first)
          : t(
              `git.changeRequests.mergeDialog.${leftOut === 'reading' ? 'leftOutReading' : 'leftOutUnknown'}`,
              { base },
            )
      }
      show={t('git.changeRequests.show')}
      hide={say(LEFT_OUT.hide)}
      outcome={
        isAgentWorking ? (
          <p className={cn('-mt-1 text-body-sm text-content-secondary', edge)}>{say(AGENT_ADDS)}</p>
        ) : null
      }
    >
      {typeof leftOut === 'object' && hasLists(leftOut, onOpenList !== undefined) ? (
        <div className={edge}>
          <LeftOutList {...leftOut} onOpen={onOpenList} />
        </div>
      ) : null}
    </Row>
  );
}

/** The facts under the status: the method, where there is a choice, and that commits change here. */
function FactRows({
  merge: { methods, via },
  provider,
  method,
  onMethod,
  outside,
  rebasing,
}: {
  readonly merge: MergeState;
  readonly provider: HostingProvider;
  readonly method: MergeMethod | undefined;
  readonly onMethod: (method: MergeMethod) => void;
  /** What stays out, where the status comes before it. */
  readonly outside: ReactNode;
  readonly rebasing: boolean;
}) {
  const { t } = useTranslation();
  const hasChoice = via === 'merge' && methods.length > 1 && method !== undefined;
  if (!hasChoice && !rebasing && !outside) {
    return null;
  }

  return (
    <div className={ON_TEXT}>
      <FormRows>
        {outside}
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
        {rebasing ? (
          <Row name={t(`git.changeRequests.mergeDialog.rebasing.${provider.id}`)} />
        ) : null}
      </FormRows>
    </div>
  );
}

/**
 * The confirmation of a merge, and what came of it. It shows the pull request as it was when it
 * opened (`shown`): the Runtime compares and refuses anything newer. Closing it stops nothing.
 */
export function MergeDialog({
  of,
  open,
  opening,
  provider,
  shown,
  progress,
  facts: { leftOut, outdated, readiness },
  isAgentWorking,
  onOpenList,
  rebasing,
  reading,
  unread,
  onRenew,
  onMerge,
  onRetry,
  onCheck,
  onAnew,
  onClose,
  onCloseAutoFocus,
}: {
  /** Whose branch the pull request is of. */
  readonly of: BranchRef;
  readonly open: boolean;
  /** Counts the openings: each starts from the default method. */
  readonly opening: number;
  readonly provider: HostingProvider;
  readonly shown: ChangeRequest;
  /** Absent: nothing was asked for yet. */
  readonly progress: MergeProgress | undefined;
  /** Of `shown`, by the rules of the page. */
  readonly facts: MergeFacts;
  readonly isAgentWorking: boolean;
  /** To the whole list on the Branch page; absent where it cannot be opened. */
  readonly onOpenList: ((list: OutsideList) => void) | undefined;
  /** The commits of the branch are being rebased in the checkout: the merge takes those on the host. */
  readonly rebasing: boolean;
  /** The pull request is read again because the user asked for it. */
  readonly reading: boolean;
  /** Why it could not be read then. */
  readonly unread: Message | undefined;
  /** The text of the commit is about other commits: reads the pull request again into `shown`. */
  readonly onRenew: (signal: AbortSignal) => Promise<HostingFailure | undefined>;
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
  const isSquash = !queue && method === 'squash';
  const isAsking = !progress && isSquash;
  const requestWith = (text: SquashText | undefined) =>
    merge && mergeRequestOf(merge, method, text);
  const read = useSquashMessage(of, number, {
    opening,
    enabled: open && isAsking,
    isUsable: (text) => requestWith(text) !== undefined,
    renew: onRenew,
  });
  const [justPressed, setJustPressed] = useState(false);
  const secondClick = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(secondClick.current), []);
  const isLoadingText = isAsking && (read.isPending || read.isFetching || justPressed);
  const answer =
    read.data?.status === 'available' && !isLoadingText ? read.data.message : undefined;
  const request = requestWith(answer);
  const text = request && answer;

  function statusOf(): { readonly status: DialogStatus; readonly next?: Next } | undefined {
    const text = (key: Message, detail?: Message): DialogStatus => ({
      title: say(key),
      ...(detail ? { detail: say(detail) } : {}),
    });

    switch (progress?.kind) {
      case undefined:
        return undefined;
      // Merged or in the queue, the dialog closes as it is.
      case 'sending':
      case 'merged':
      case 'queued':
        return {
          status: {
            ...(merge ? landsStatus(merge) : {}),
            tone: 'busy',
            title: t(
              queue
                ? 'git.changeRequests.mergeDialog.queueing'
                : 'git.changeRequests.mergeDialog.merging',
            ),
          },
        };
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

    if (answer) {
      const { title, details } = refusalText(
        { reason: 'new-commits' },
        shown,
        provider,
        now,
        i18n.language,
      );

      return { title: say(title), detail: details.map(say) };
    }

    const failure = read.data?.status === 'available' ? read.data.failure : undefined;
    const why = failure && hostRefusalText(failure, provider, now, i18n.language);
    const reason = read.isError ? unreadText(read.error, reference) : why?.text;

    return {
      title: t('git.changeRequests.mergeDialog.descriptionUnread'),
      ...(reason ? { detail: say(reason) } : {}),
      ...(why?.signIn
        ? { show: t(why.signIn.label), behind: <SignInCommand>{why.signIn.code}</SignInCommand> }
        : {}),
    };
  }

  /** How the commits land on the base branch, then their text. A merge queue writes its own. */
  function landsStatus(current: MergeState): DialogStatus {
    const { base, commits: count, state } = current;
    const how = queue || method === undefined ? 'queue' : method;
    const isOutside = typeof leftOut === 'object' && leftOut.icon === 'attention';

    return {
      // Green only when the host has everything there is. The dialog has one icon: what stays out
      // takes it, where somebody has to notice that.
      ...(outdated
        ? { tone: outdated.icon === 'reading' ? 'busy' : 'info', title: say(outdated.first) }
        : state !== 'ready'
          ? { tone: 'attention', title: say(withoutCiTitle(current, shown.ci)) }
          : {
              tone: readiness?.icon === 'ready' ? 'success' : isOutside ? 'plain' : 'info',
              title: readiness
                ? say(readiness.first)
                : t('git.page.pulls.readyThere', { provider: provider.name }),
            }),
      detail: (
        <>
          {t(`git.changeRequests.mergeDialog.lands.${how}`, { base, count })}
          {isSquash && text?.authorsIncomplete ? (
            <span className="sr-only">
              {' '}
              {t('git.changeRequests.mergeDialog.authorsIncomplete')}
            </span>
          ) : null}
        </>
      ),
      ...(how === 'queue'
        ? {}
        : {
            below: (
              <CommitText
                title={
                  isSquash ? (text?.commitTitle ?? `${shown.title} (${reference})`) : shown.title
                }
                text={text}
                squash={isSquash}
              />
            ),
          }),
    };
  }

  const answered = statusOf();
  const withoutText = textStatus();
  const status = answered?.status ?? withoutText ?? (merge && landsStatus(merge));
  // Over the version that is ready, what stays out is the thing to notice.
  const isOutsideFirst = status?.tone === 'plain';
  const outsideRow =
    leftOut !== undefined ? (
      <OutsideRow
        base={shown.base}
        leftOut={leftOut}
        isAgentWorking={isAgentWorking}
        onOpenList={onOpenList}
        isFirst={isOutsideFirst}
      />
    ) : isAgentWorking ? (
      <Row quiet name={say(AGENT_ADDS)} />
    ) : null;
  const actions: Record<
    NonNullable<Next>,
    { readonly label: string; readonly start: () => void }
  > = {
    anew: { label: t('git.changeRequests.checkAgain'), start: onAnew },
    check: { label: t('git.changeRequests.checkAgain'), start: onCheck },
    retry: { label: t('common.retry'), start: onRetry },
  };
  const action = withoutText
    ? { label: t('git.changeRequests.checkAgain'), start: () => void read.refetch() }
    : answered?.next && actions[answered.next];
  /** The button goes, and another can take its place: the focus stays, a second click does nothing. */
  const press = ({ currentTarget }: MouseEvent<HTMLElement>, start: () => void) => {
    currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();
    setJustPressed(true);
    window.clearTimeout(secondClick.current);
    secondClick.current = window.setTimeout(() => setJustPressed(false), SECOND_CLICK_MS);
    start();
  };

  const confirm = t(
    merge?.state === 'allowed-without-ci'
      ? `git.changeRequests.mergeDialog.anyway.${merge.ci ?? 'unknown'}.${queue ? 'queue' : 'merge'}`
      : queue
        ? 'git.changeRequests.mergeDialog.queue'
        : 'git.changeRequests.mergeDialog.merge',
  );
  const waits = isLoadingText || justPressed;
  const footer: ReactNode =
    answered || withoutText ? (
      <>
        <DialogDismiss onClick={onClose}>{t('git.changeRequests.closeWindow')}</DialogDismiss>
        {action ? (
          <Button
            key="again"
            disabled={reading}
            aria-busy={reading}
            onClick={(event) => press(event, action.start)}
          >
            {action.label}
          </Button>
        ) : null}
      </>
    ) : (
      <>
        <DialogDismiss onClick={onClose}>{t('common.cancel')}</DialogDismiss>
        <Button
          key="confirm"
          variant={waits || outdated || merge?.state !== 'ready' ? 'secondary' : 'primary'}
          disabled={waits || request === undefined}
          aria-busy={waits}
          onClick={(event) => (request ? press(event, () => onMerge(request)) : undefined)}
        >
          {confirm}
        </Button>
      </>
    );

  return (
    <LongDialog
      open={open}
      onOpenChange={(next) => (next ? undefined : onClose())}
      title={
        queue
          ? t('git.changeRequests.mergeDialog.queueTitle', { reference })
          : say(mergeDialogTitle(reference, shown.base))
      }
      onCloseAutoFocus={onCloseAutoFocus}
      footer={footer}
    >
      {/* 24 px between the groups of the dialog. */}
      <div className="grid min-w-0 gap-6" data-merge-dialog={progress?.kind ?? 'form'}>
        {/* Room for the focus ring of its disclosure: the body of the dialog cuts it. */}
        {isOutsideFirst ? (
          <div className="pt-1">
            <FormRows>{outsideRow}</FormRows>
          </div>
        ) : null}
        {/* One for all of them, so that each is announced. */}
        {status ? (
          <div className={isOutsideFirst ? ON_TEXT : undefined}>
            <StatusFact {...status} />
          </div>
        ) : null}
        {merge && !answered ? (
          <FactRows
            merge={merge}
            provider={provider}
            method={method}
            onMethod={(next) => setChosen({ opening, method: next })}
            outside={isOutsideFirst ? null : outsideRow}
            rebasing={rebasing}
          />
        ) : null}
      </div>
    </LongDialog>
  );
}
