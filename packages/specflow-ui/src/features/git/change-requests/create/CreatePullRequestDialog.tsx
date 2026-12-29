import { useId, useState, type ReactNode } from 'react';
import { Button, DialogDismiss } from '@nevo/ui';
import type {
  ChangeRequest,
  ChangeRequestReference,
  HostingProvider,
  NewChangeRequest,
} from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { Row, StatusFact, type DialogStatus } from '../../../../shared/dialog-status';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { OperationProgress } from '../../../../shared/operations/progress/OperationProgress';
import { LongDialog } from '../../branch-update/BranchUpdateDialogs';
import { PathList } from '../../branch-update/paths';
import { CommitLines } from '../../branch-update/StatusParts';
import { FormRows } from '../FormRows';
import { SignInCommand } from '../SignInCommand';
import { unavailableReason, type CreateNote } from './createOutcome';
import { creationSteps, progressLabel, unknownStep } from './creationProgress';
import { FieldsPlaceholder, PullRequestFields } from './PullRequestFields';
import type { CreatePullRequest, FormValues } from './useCreatePullRequest';

/** Files of the checkout no commit has; `complete: false`: there are more than were read. */
export interface UncommittedFiles {
  readonly paths: readonly string[];
  readonly complete: boolean;
}

interface View {
  /** What stands under the texts: what runs, what came of it, or why there is no form. */
  readonly status?: ReactNode;
  /** The texts can be changed and sent. */
  readonly editable?: boolean;
  readonly loading?: boolean;
  readonly action?: { readonly label: string; readonly start: () => void } | undefined;
}

const answerSays = (answer: NewChangeRequest) =>
  answer.status === 'unavailable' || answer.create !== undefined || answer.failure !== undefined;

/** What goes in with the pull request and what does not. */
function SentAndLeftOut({
  push,
  commits,
  uncommitted,
  term,
}: {
  readonly push: FormValues['push'];
  readonly commits: ReturnType<CreatePullRequest['commitsOf']>;
  readonly uncommitted: UncommittedFiles | undefined;
  readonly term: HostingProvider['term'];
}) {
  const { t } = useTranslation();
  const files = uncommitted?.paths ?? [];
  if (!push && files.length === 0) {
    return null;
  }

  const more = (push?.commits ?? 0) - commits.length;

  return (
    <FormRows>
      {push ? (
        <Row
          name={t(`git.changeRequests.create.sends.${push.kind}`, { count: push.commits })}
          show={t('git.changeRequests.show')}
        >
          {commits.length > 0 ? (
            <CommitLines commits={commits} data-create-commits="">
              {more > 0 ? <li>{t('git.remote.moreCommits', { count: more })}</li> : null}
            </CommitLines>
          ) : null}
        </Row>
      ) : null}
      {files.length > 0 ? (
        <Row
          attention
          name={
            uncommitted?.complete
              ? t(`git.changeRequests.create.uncommitted.${term}`, { count: files.length })
              : t(`git.changeRequests.create.uncommittedMany.${term}`)
          }
          show={t('git.changeRequests.show')}
        >
          <PathList paths={files} />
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
  onCloseAutoFocus,
}: {
  readonly creation: CreatePullRequest;
  readonly provider: HostingProvider;
  /** The open one of the branch, when there is one after all. */
  readonly open: ChangeRequest | undefined;
  /** `origin`. */
  readonly remote: string;
  readonly uncommitted: UncommittedFiles | undefined;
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

  const noteStatus = ({ title: what, details, printed, signIn }: CreateNote): DialogStatus => ({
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
  const failure = (note: CreateNote): ReactNode =>
    note.failedAt ? (
      <OperationProgress
        steps={creationSteps({ pushes: true, at: note.failedAt, failed: true }, provider, remote)}
        label={progressLabel(provider)}
      >
        <StatusFact tone="danger" {...noteStatus(note)} />
      </OperationProgress>
    ) : (
      <StatusFact {...noteStatus(note)} />
    );

  const exists = (existing: ChangeRequestReference | undefined, pushed: boolean): View => ({
    status: (
      <StatusFact
        tone="info"
        title={t(`git.changeRequests.create.exists.${term}`)}
        detail={pushed ? t('git.changeRequests.create.pushed') : undefined}
      />
    ),
    action: existing && {
      label: t('git.changeRequests.create.open', { reference: existing.reference }),
      start: () => creation.openPullRequest(existing.number),
    },
  });

  const checkAgain = (since: number) => ({
    label: t('git.changeRequests.checkAgain'),
    start: () => void creation.check(since, provider),
  });

  function viewOf(): View {
    if (creating) {
      const pushes = attempt?.form.push !== undefined;
      // Without a push it has one step, whatever the Runtime tells.
      const at = pushes ? creation.stage : 'creating';

      return {
        status: (
          <OperationProgress
            steps={at ? creationSteps({ pushes, at }, provider, remote) : []}
            neutral={unknownStep(provider)}
            label={progressLabel(provider)}
          />
        ),
      };
    }

    if (working === 'checking') {
      return {
        status: <StatusFact tone="busy" title={t(`git.changeRequests.create.checking.${term}`)} />,
      };
    }

    switch (outcome?.kind) {
      case 'exists':
        return exists(outcome.changeRequest ?? opened, outcome.pushed);
      case 'unknown':
        return {
          status: (
            <StatusFact
              title={t(`git.changeRequests.create.unknown.${term}`)}
              detail={[
                ...(outcome.pushed ? [t('git.changeRequests.create.pushed')] : []),
                t('git.changeRequests.refusal.silent', {
                  provider: outcome.silent === 'host' ? provider.name : 'SpecFlow',
                }),
              ].join(' ')}
            />
          ),
          action: checkAgain(outcome.at),
        };
      case 'busy':
        return {
          status: <StatusFact tone="busy" title={t(`git.changeRequests.create.busy.${term}`)} />,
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
        status: note ? failure(note) : <StatusFact title={t('git.changeRequests.unread')} />,
        action: { label: t('git.changeRequests.checkAgain'), start: creation.reload },
      };
    }

    if (form) {
      return { editable: true, ...(note ? { status: failure(note) } : {}) };
    }

    if (opened) {
      return exists(opened, false);
    }

    const { text, signIn } = unavailableReason(answer, remote, now, i18n.language);

    return {
      status: failure({
        title: { key: `git.changeRequests.create.unavailable.${term}` },
        // A refusal may know more than the answer: a fork.
        details: note && !note.ofForm && !answerSays(answer) ? note.details : [text],
        ...(signIn ? { signIn } : {}),
      }),
    };
  }

  const view = viewOf();
  // The host refused the draft: the way on is said on the button, the choice stays as it was.
  const refusedDraft = outcome?.kind === 'note' && outcome.note.withoutDraft === true;
  const withoutDraft = refusedDraft && draft;

  // The form from before a push that is done still has it, until it is read again.
  const push =
    outcome?.kind === 'note' && outcome.pushed && creation.isReloading ? undefined : form?.push;

  function submitLabel() {
    if (creating) {
      return t(
        `git.changeRequests.create.${attempt?.form.push ? 'pushingAndCreating' : 'creating'}.${term}`,
      );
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
          />
        ) : null}
      </div>
    </LongDialog>
  );
}
