import { useId, useState, type ReactNode } from 'react';
import { Button, CheckboxField, DialogDismiss, Field, TextArea, TextInput } from '@nevo/ui';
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
import { LongDialog } from '../../branch-update/BranchUpdateDialogs';
import { PathList } from '../../branch-update/paths';
import { CommitLines } from '../../branch-update/StatusParts';
import { FormRows } from '../FormRows';
import { SignInCommand } from '../SignInCommand';
import { unavailableReason, type CreateNote } from './createOutcome';
import type { CreatePullRequest, FormValues } from './useCreatePullRequest';

/** The limits of the request (the contract's `CreateChangeRequestRequest`). */
const TITLE_MAX = 256;
const DESCRIPTION_MAX = 65_536;

/** Files of the checkout no commit has; `complete: false`: there are more than were read. */
export interface UncommittedFiles {
  readonly paths: readonly string[];
  readonly complete: boolean;
}

interface View {
  /** Absent: the form asks for nothing else. */
  readonly status?: DialogStatus;
  readonly form?: boolean;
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
 * what came of it. The form is read when the dialog opens and after every answer; what the user
 * typed stays through all of them.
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
  const { answer, edits, outcome, working } = creation;
  const { term } = provider;
  const form = answer?.status === 'available' ? answer.form : undefined;
  const title = edits.title ?? form?.title ?? '';
  const description = edits.description ?? form?.description ?? '';
  const draft = edits.draft ?? false;
  const creating = working === 'creating';
  // After a refusal the form is read again: another try starts from that one.
  const waits = creating || creation.isReloading;

  const noteStatus = ({ title: what, details, printed, signIn }: CreateNote): DialogStatus => ({
    title: say(what),
    detail: details.map((line) => say(line)).join(' '),
    ...(printed !== undefined
      ? {
          show: t('git.remote.details'),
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

  const exists = (existing: ChangeRequestReference | undefined, pushed: boolean): View => ({
    status: {
      tone: 'info',
      title: t(`git.changeRequests.create.exists.${term}`),
      ...(pushed ? { detail: t('git.changeRequests.create.pushed') } : {}),
    },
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
    if (working === 'checking') {
      return {
        status: { tone: 'busy', title: t(`git.changeRequests.create.checking.${term}`) },
      };
    }

    switch (outcome?.kind) {
      case 'exists':
        return exists(outcome.changeRequest ?? opened, outcome.pushed);
      case 'unknown':
        return {
          status: {
            title: t(`git.changeRequests.create.unknown.${term}`),
            detail: [
              ...(outcome.pushed ? [t('git.changeRequests.create.pushed')] : []),
              t('git.changeRequests.refusal.silent', {
                provider: outcome.silent === 'host' ? provider.name : 'SpecFlow',
              }),
            ].join(' '),
          },
          action: checkAgain(outcome.at),
        };
      case 'busy':
        return {
          status: { tone: 'busy', title: t(`git.changeRequests.create.busy.${term}`) },
          action: checkAgain(outcome.at),
        };
      default:
        break;
    }

    if (creation.isLoading) {
      return { status: { tone: 'busy', title: t('common.loading') } };
    }

    const note = outcome?.note;
    if (creation.isUnread || !answer) {
      return {
        status: note ? noteStatus(note) : { title: t('git.changeRequests.unread') },
        action: { label: t('git.changeRequests.checkAgain'), start: creation.reload },
      };
    }

    if (form) {
      return { form: true, ...(note ? { status: noteStatus(note) } : {}) };
    }

    if (opened) {
      return exists(opened, false);
    }

    const { text, signIn } = unavailableReason(answer, remote, now, i18n.language);

    return {
      status: noteStatus({
        title: { key: `git.changeRequests.create.unavailable.${term}` },
        // A refusal may know more than the answer: a fork.
        details: note && !note.ofForm && !answerSays(answer) ? note.details : [text],
        ...(signIn ? { signIn } : {}),
      }),
    };
  }

  const submit = () => {
    if (!form) {
      return;
    }

    const line = title.trim();
    setTitleMissing(line === '');
    if (line === '') {
      return;
    }

    const { branch, head, base, push } = form;
    void creation.submit(
      {
        branch,
        head,
        base,
        ...(push ? { push: push.kind } : {}),
        title: line,
        description,
        draft,
      },
      provider,
    );
  };

  const view = viewOf();
  const isRetry = outcome?.kind === 'note' && outcome.retry;
  const close = () => (creating ? undefined : creation.close());
  const footer: ReactNode = view.form ? (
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
        {t(
          creating
            ? 'git.changeRequests.create.creating'
            : isRetry
              ? 'common.retry'
              : form?.push
                ? 'git.changeRequests.create.pushAndCreate'
                : 'git.changeRequests.create.create',
        )}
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
      {...(form && view.form
        ? { description: t('git.changeRequests.create.into', { base: form.base }) }
        : {})}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={footer}
    >
      {/* 24 px between the groups of the dialog, 8 px inside each. */}
      <div className="grid min-w-0 gap-6" data-create-dialog={outcome?.kind ?? 'form'}>
        {view.status ? <StatusFact {...view.status} /> : null}
        {form && view.form ? (
          <>
            <form
              id={formId}
              className="grid min-w-0 gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <Field disabled={creating} invalid={isTitleMissing}>
                <Field.Label>{t('git.changeRequests.create.title')}</Field.Label>
                <TextInput
                  value={title}
                  maxLength={TITLE_MAX}
                  onChange={(event) => {
                    setTitleMissing(false);
                    creation.edit({ title: event.target.value });
                  }}
                />
                {isTitleMissing ? (
                  <Field.Error role="alert">
                    {t('git.changeRequests.create.titleMissing')}
                  </Field.Error>
                ) : null}
              </Field>
              <FormRows>
                <Row
                  name={t('git.changeRequests.create.description')}
                  show={t('git.changeRequests.create.edit')}
                >
                  <TextArea
                    aria-label={t('git.changeRequests.create.description')}
                    value={description}
                    rows={9}
                    maxLength={DESCRIPTION_MAX}
                    disabled={creating}
                    onChange={(event) => creation.edit({ description: event.target.value })}
                  />
                </Row>
              </FormRows>
              <CheckboxField
                label={t('git.changeRequests.create.draft')}
                checked={draft}
                disabled={creating}
                onCheckedChange={(next) => creation.edit({ draft: next === true })}
              />
            </form>
            <SentAndLeftOut
              push={form.push}
              commits={creation.commitsOf(form)}
              uncommitted={uncommitted}
              term={term}
            />
          </>
        ) : null}
      </div>
    </LongDialog>
  );
}
