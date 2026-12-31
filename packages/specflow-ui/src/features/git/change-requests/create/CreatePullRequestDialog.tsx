import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button, DialogDismiss } from '@nevo/ui';
import type {
  ChangeRequest,
  ChangeRequestReference,
  HostingProvider,
  NewChangeRequest,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { useAnnouncer } from '../../../../shared/a11y/useAnnouncer';
import { Row, StatusFact, type DialogStatus } from '../../../../shared/dialog-status';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { OperationProgress } from '../../../../shared/operations/progress/OperationProgress';
import { LongDialog } from '../../branch-update/BranchUpdateDialogs';
import { FormRows } from '../FormRows';
import { hasLists, LeftOutList, type OutsideList } from '../LeftOutList';
import { LEFT_OUT } from '../pageTexts';
import { SignInCommand } from '../SignInCommand';
import { unavailableReason, type CreateNote } from './createOutcome';
import { creationSteps, progressLabel, unknownStep } from './creationProgress';
import { FieldsPlaceholder, PullRequestFields } from './PullRequestFields';
import type { CreatePullRequest, FormValues } from './useCreatePullRequest';

/**
 * Files of the checkout no commit has; `complete: false`: there are more than were read. Without the
 * right to see them, or before they are read, only their `count` is known.
 */
export interface UncommittedFiles {
  readonly paths: readonly string[];
  readonly count: number;
  readonly complete: boolean;
}

interface View {
  /** What stands under the texts: what runs, what came of it, or why there is no form. */
  readonly status?: ReactNode;
  /** The same for a screen reader, once. */
  readonly says?: string;
  /** The texts can be changed and sent. */
  readonly editable?: boolean;
  readonly loading?: boolean;
  readonly action?: { readonly label: string; readonly start: () => void } | undefined;
}

type Fact = Omit<DialogStatus, 'detail' | 'silent'> & { readonly detail?: string | undefined };

const saidOf = ({ title, detail }: Fact) => (detail ? `${title}. ${detail}` : title);
const factOf = (fact: Fact): Pick<View, 'status' | 'says'> => ({
  status: <StatusFact silent {...fact} />,
  says: saidOf(fact),
});

const answerSays = (answer: NewChangeRequest) =>
  answer.status === 'unavailable' || answer.create !== undefined || answer.failure !== undefined;

/** What goes in with the pull request and what does not. */
function SentAndLeftOut({
  push,
  commits,
  uncommitted,
  term,
  onOpenList,
}: {
  readonly push: FormValues['push'];
  readonly commits: ReturnType<CreatePullRequest['commitsOf']>;
  readonly uncommitted: UncommittedFiles | undefined;
  readonly term: HostingProvider['term'];
  readonly onOpenList: ((list: OutsideList) => void) | undefined;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const { paths: files = [], count = 0, complete = true } = uncommitted ?? {};
  const sent = { total: push?.commits ?? 0, first: commits };
  if (!push && count === 0) {
    return null;
  }

  return (
    <FormRows>
      {push ? (
        <Row
          // Also a push that brings no new commit: the remote has them all on other branches.
          name={
            push.commits > 0
              ? t(`git.changeRequests.create.sends.${push.kind}`, { count: push.commits })
              : t(`git.changeRequests.create.sendsNone.${push.kind}`)
          }
          show={t('git.changeRequests.show')}
          hide={say(LEFT_OUT.hide)}
        >
          {hasLists({ commits: sent }, onOpenList !== undefined) ? (
            <LeftOutList commits={sent} onOpen={onOpenList} />
          ) : null}
        </Row>
      ) : null}
      {count > 0 ? (
        <Row
          attention
          name={
            complete || files.length === 0
              ? t(`git.changeRequests.create.uncommitted.${term}`, { count })
              : t(`git.changeRequests.create.uncommittedMany.${term}`)
          }
          show={t('git.changeRequests.show')}
          hide={say(LEFT_OUT.hide)}
        >
          {files.length > 0 ? (
            // On the text of the row, which has an icon.
            <div className="pl-5.5">
              <LeftOutList files={{ total: count, paths: files }} onOpen={onOpenList} />
            </div>
          ) : null}
        </Row>
      ) : null}
    </FormRows>
  );
}

/**
 * Create pull request: the texts of the Runtime, which the user can change, what the push sends, and
 * under the texts what the request does and what came of it. The form is read when the dialog opens
 * and after every answer; what the user typed stays, and stays in view, through all of them.
 */
export function CreatePullRequestDialog({
  creation,
  provider,
  open: opened,
  remote,
  uncommitted,
  onOpenList,
  onCloseAutoFocus,
}: {
  readonly creation: CreatePullRequest;
  readonly provider: HostingProvider;
  /** The open one of the branch, when there is one after all. */
  readonly open: ChangeRequest | undefined;
  /** `origin`. */
  readonly remote: string;
  readonly uncommitted: UncommittedFiles | undefined;
  /** To the whole list on the page; absent where it cannot be opened. */
  readonly onOpenList: ((list: OutsideList) => void) | undefined;
  readonly onCloseAutoFocus: (event: Event) => void;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const [isTitleMissing, setTitleMissing] = useState(false);
  const formId = useId();
  const { answer, edits, outcome, working, attempt } = creation;
  const { term } = provider;
  const form = answer?.status === 'available' ? answer.form : undefined;
  // Also while it closes on the new one.
  const creating = working === 'creating' || creation.created !== undefined;
  // After a request there may be no form any more: the texts that were sent stay.
  const shown = creating ? (attempt?.form ?? form) : (form ?? attempt?.form);
  const title = edits.title ?? shown?.title ?? '';
  const description = edits.description ?? shown?.description ?? '';
  const draft = edits.draft ?? false;
  // After a refusal the form is read again: another try starts from that one.
  const waits = creating || creation.isReloading;
  // The push of the last request is done, whatever came after it.
  const isPushed = outcome?.kind === 'note' && outcome.pushed === true;

  const noteStatus = ({ title: what, details, printed, signIn }: CreateNote): Fact => ({
    title: say(what),
    detail: details.map((line) => say(line)).join(' '),
    ...(printed !== undefined
      ? {
          show: t('git.changeRequests.show'),
          behind: (
            <p className="max-h-60 overflow-y-auto font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">
              {printed}
            </p>
          ),
        }
      : signIn
        ? { show: t(signIn.label), behind: <SignInCommand>{signIn.code}</SignInCommand> }
        : {}),
  });

  /** Why there is none, and at which step the request stopped when it had more than one. */
  const failure = (note: CreateNote): Pick<View, 'status' | 'says'> => {
    const fact = noteStatus(note);

    return note.failedAt
      ? {
          status: (
            <OperationProgress
              steps={creationSteps(
                { pushes: true, at: note.failedAt, failed: true },
                provider,
                remote,
              )}
              label={progressLabel(provider)}
            >
              <StatusFact silent tone="danger" {...fact} />
            </OperationProgress>
          ),
          says: saidOf(fact),
        }
      : factOf(fact);
  };

  const opens = ({ reference, number }: ChangeRequestReference) => ({
    label: t('git.changeRequests.create.open', { reference }),
    start: () => creation.openPullRequest(number),
  });

  /** The one that was asked for, `existing` where it could be read. */
  const exists = (existing: ChangeRequestReference | undefined, pushed: boolean): View => ({
    ...factOf({
      tone: 'info',
      title: t(`git.changeRequests.create.exists.${term}`),
      detail: pushed ? t('git.changeRequests.create.pushed') : undefined,
    }),
    action: existing && opens(existing),
  });

  /** One is open, so the Runtime offers no new one, but it need not be the one that was asked for. */
  const otherOpen = (other: ChangeRequest): View => ({
    ...factOf({
      tone: 'info',
      title: t(`git.changeRequests.create.otherOpen.${term}`),
      detail: t('git.changeRequests.create.otherInto', {
        reference: other.reference,
        base: other.base,
      }),
    }),
    action: opens(other),
  });
  const askedFor = opened && opened.base === attempt?.form.base ? opened : undefined;

  const checkAgain = (since: number) => ({
    label: t('git.changeRequests.checkAgain'),
    start: () => void creation.check(since, provider),
  });

  // It also says that the request was sent: the first step is under it at once.
  const runningLabel = t(
    `git.changeRequests.create.${attempt?.form.push ? 'pushingAndCreating' : 'creating'}.${term}`,
  );

  function viewOf(): View {
    if (creating) {
      const pushes = attempt?.form.push !== undefined;
      // Without a push it has one step, whatever the Runtime tells.
      const at = pushes ? creation.stage : 'creating';
      const steps = at ? creationSteps({ pushes, at }, provider, remote) : [];
      const step = pushes && at !== 'checking' ? steps.find(({ id }) => id === at) : undefined;

      return {
        says: step ? say(step.label) : runningLabel,
        status: (
          <OperationProgress
            steps={steps}
            neutral={unknownStep(provider)}
            label={progressLabel(provider)}
          />
        ),
      };
    }

    if (working === 'checking') {
      return factOf({ tone: 'busy', title: t(`git.changeRequests.create.checking.${term}`) });
    }

    switch (outcome?.kind) {
      case 'exists':
        return exists(outcome.changeRequest ?? askedFor, outcome.pushed);
      case 'unknown':
        return {
          ...factOf({
            title: t(`git.changeRequests.create.unknown.${term}`),
            detail: [
              ...(outcome.pushed ? [t('git.changeRequests.create.pushed')] : []),
              t('git.changeRequests.refusal.silent', {
                provider: outcome.silent === 'host' ? provider.name : 'SpecFlow',
              }),
            ].join(' '),
          }),
          action: checkAgain(outcome.at),
        };
      case 'busy':
        return {
          ...factOf({ tone: 'busy', title: t(`git.changeRequests.create.busy.${term}`) }),
          action: checkAgain(outcome.at),
        };
      default:
        break;
    }

    if (creation.isLoading) {
      return { loading: true };
    }

    const note = outcome?.note;
    if (creation.isUnread || !answer) {
      return {
        ...(note ? failure(note) : factOf({ title: t('git.changeRequests.unread') })),
        action: { label: t('git.changeRequests.checkAgain'), start: creation.reload },
      };
    }

    if (form) {
      return { editable: true, ...(note ? failure(note) : {}) };
    }

    if (opened) {
      return askedFor ? exists(askedFor, isPushed) : otherOpen(opened);
    }

    const { text, signIn } = unavailableReason(answer, remote, now, i18n.language);

    return {
      ...failure({
        title: { key: `git.changeRequests.create.unavailable.${term}` },
        // A refusal may know more than the answer: a fork.
        details:
          note && !note.ofForm && !answerSays(answer)
            ? note.details
            : [...(isPushed ? [t('git.changeRequests.create.pushed')] : []), text],
        ...(isPushed ? { failedAt: note?.failedAt } : {}),
        ...(signIn ? { signIn } : {}),
      }),
    };
  }

  const view = viewOf();
  const { announce, region } = useAnnouncer();
  const says = creation.isOpen ? (view.says ?? '') : '';
  useEffect(() => announce(says), [announce, says]);
  // The host refused a draft: the way on is said on the button, the choice stays as it was.
  const withoutDraft = creation.hasNoDrafts && draft;

  // The form from before a push that is done still has it, until it is read again.
  const push = isPushed && creation.isReloading ? undefined : form?.push;

  function submitLabel() {
    if (creating) {
      return runningLabel;
    }

    if (withoutDraft) {
      return t(`git.changeRequests.create.withoutDraft.${term}`);
    }

    return t(`git.changeRequests.create.${push ? 'pushAndCreate' : 'create'}.${term}`);
  }

  const submit = () => {
    if (!form || !view.editable || waits) {
      return;
    }

    const line = title.trim();
    setTitleMissing(line === '');
    if (line === '') {
      return;
    }

    void creation.submit(
      form,
      { title: line, description, draft: draft && !withoutDraft },
      provider,
    );
  };

  const close = () => (creating ? undefined : creation.close());
  const footer: ReactNode =
    creating || view.editable ? (
      <>
        <DialogDismiss disabled={creating} onClick={close}>
          {t('common.cancel')}
        </DialogDismiss>
        <Button
          type="submit"
          form={formId}
          variant={waits ? 'secondary' : 'primary'}
          disabled={waits}
          aria-busy={creating}
        >
          {submitLabel()}
        </Button>
      </>
    ) : (
      <>
        <DialogDismiss onClick={close}>{t('git.changeRequests.closeWindow')}</DialogDismiss>
        {view.action ? (
          <Button
            disabled={creation.isReloading}
            aria-busy={creation.isReloading}
            onClick={view.action.start}
          >
            {view.action.label}
          </Button>
        ) : null}
      </>
    );

  return (
    <LongDialog
      open={creation.isOpen}
      onOpenChange={(next) => (next ? undefined : close())}
      title={t(`git.changeRequests.create.action.${term}`)}
      {...(shown
        ? {
            description: t('git.changeRequests.create.fromInto', {
              branch: shown.branch,
              base: shown.base,
            }),
          }
        : view.loading
          ? { description: t('common.loading') }
          : {})}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={footer}
      showClose={!creating}
      fixedSize
    >
      {/* One size in every state: only the description gives or takes room. 24 px between groups. */}
      <div
        className="relative flex min-w-0 flex-[1_0_auto] flex-col gap-6"
        data-create-dialog={creating ? 'creating' : (outcome?.kind ?? 'form')}
      >
        {shown ? (
          <PullRequestFields
            formId={formId}
            title={title}
            isTitleMissing={isTitleMissing}
            description={description}
            draft={view.editable || !attempt ? draft : attempt.draft}
            readOnly={!view.editable}
            onTitle={(next) => {
              setTitleMissing(false);
              creation.edit({ title: next });
            }}
            onDescription={(next) => creation.edit({ description: next })}
            onDraft={(next) => creation.edit({ draft: next })}
            onSubmit={submit}
          />
        ) : view.loading ? (
          <FieldsPlaceholder />
        ) : null}
        {view.status ? (
          <div className="min-w-0" data-create-status="">
            {view.status}
          </div>
        ) : null}
        {form && view.editable ? (
          <SentAndLeftOut
            push={push}
            commits={creation.commitsOf(form)}
            uncommitted={uncommitted}
            term={term}
            onOpenList={onOpenList}
          />
        ) : null}
        {region}
      </div>
    </LongDialog>
  );
}
