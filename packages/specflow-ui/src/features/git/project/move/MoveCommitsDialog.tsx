import { useId, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Button, DialogDismiss, Field, Skeleton, TextInput } from '@nevo/ui';
import type { CommitsMovePreview, HostingProvider } from '@nevo/specflow-contracts/specs';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { apiErrorMessage, isApiError } from '../../../../api';
import { useMessage } from '../../../../i18n/message';
import { Row, StatusFact, type DialogStatus } from '../../../../shared/dialog-status';
import { LongDialog } from '../../branch-update/BranchUpdateDialogs';
import { CommitLines } from '../../branch-update/CommitLines';
import { PathList } from '../../branch-update/paths';
import { FormRows } from '../../change-requests/FormRows';
import { pageOfName } from '../sections/branchPages';
import { useReturnState } from '../visits';
import { MoveByHand } from './MoveByHand';
import { nameForCommands, obstacleText, stepsByHand } from './obstacles';
import { isRefused, type MoveCommits } from './useMoveCommits';

/** The limit of the request (the contract's `CommitsMoveRequest`). */
const NAME_MAX = 1024;

function NamePlaceholder() {
  const { t } = useTranslation();

  return (
    <div className="grid gap-6" data-move-loading="">
      <Skeleton className="h-5 w-3/4" />
      <div className="grid gap-1.5">
        <span className="font-sans text-label-sm text-content-secondary">
          {t('git.project.move.name')}
        </span>
        <Skeleton className="h-9 w-full" />
      </div>
    </div>
  );
}

function MovedCommits({ ahead, commits }: Pick<CommitsMovePreview, 'ahead' | 'commits'>) {
  const { t } = useTranslation();

  return (
    <CommitLines commits={commits}>
      {ahead > commits.length ? (
        <li>{t('git.remote.moreCommits', { count: ahead - commits.length })}</li>
      ) : null}
    </CommitLines>
  );
}

/** The name of the new branch; the one that SpecFlow proposes can be changed. */
function NameField({
  formId,
  move: { view, name, rename, send },
  remote,
}: {
  readonly formId: string;
  readonly move: MoveCommits;
  readonly remote: string;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [isMissing, setMissing] = useState(false);
  const problem = view.kind === 'form' ? view.problem : undefined;
  const isSending = view.kind === 'sending';

  return (
    <form
      id={formId}
      onSubmit={(event) => {
        event.preventDefault();
        if (view.kind !== 'form') {
          return;
        }

        setMissing(name.trim() === '');
        if (name.trim() === '') {
          input.current?.focus();
        } else {
          send();
        }
      }}
    >
      <Field invalid={isMissing || problem !== undefined} disabled={isSending}>
        <Field.Label>{t('git.project.move.name')}</Field.Label>
        <TextInput
          ref={input}
          value={name}
          maxLength={NAME_MAX}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={({ currentTarget }) => {
            setMissing(false);
            rename(currentTarget.value);
          }}
        />
        {isMissing ? (
          <Field.Error role="alert">{t('git.project.move.nameMissing')}</Field.Error>
        ) : problem ? (
          <Field.Error role="alert">
            {problem.reason === 'name-taken'
              ? t(`git.project.move.nameTaken.${problem.where}`, { remote })
              : t('git.project.move.nameRefused')}
          </Field.Error>
        ) : null}
      </Field>
    </form>
  );
}

/**
 * Moves the commits that only the local integration branch has to a new branch, and says what came of
 * it. Closing it stops nothing.
 */
export function MoveCommitsDialog({
  move,
  remote,
  host,
  onCloseAutoFocus,
}: {
  readonly move: MoveCommits;
  /** `origin`. */
  readonly remote: string;
  /** Absent: no host that SpecFlow knows. */
  readonly host: HostingProvider['id'] | undefined;
  readonly onCloseAutoFocus: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const navigate = useNavigate();
  const returnState = useReturnState();
  const formId = useId();
  const statusId = useId();
  const { view, name } = move;
  const preview = 'preview' in view ? view.preview : undefined;
  const names = {
    branch: preview?.branch ?? '',
    target: preview?.target?.ref ?? (preview ? `${remote}/${preview.branch}` : ''),
    remote,
    name: view.kind === 'moved' ? view.name : name.trim(),
  };
  const isInterrupted = preview?.interrupted === true;
  // Only the preview tells it from a branch that has just moved.
  const isOtherBranchSet =
    view.kind === 'stopped' &&
    isInterrupted &&
    !view.isAnswer &&
    view.obstacle.reason === 'changed-meanwhile';
  const obstacle =
    view.kind === 'stopped'
      ? obstacleText(view.obstacle, names, { isInterrupted, isOtherBranchSet })
      : undefined;
  const isForm = view.kind === 'form' || view.kind === 'sending';

  function statusOf(): DialogStatus | undefined {
    switch (view.kind) {
      case 'reading':
        return undefined;
      case 'unread':
        return {
          title: t('git.project.move.unread'),
          ...(isApiError(view.error)
            ? { detail: say(apiErrorMessage(view.error).description) }
            : {}),
        };
      case 'form':
      case 'sending':
        return {
          ...(isInterrupted
            ? {
                title: t('git.project.move.interrupted.title'),
                detail: t('git.project.move.interrupted.text', names),
              }
            : { tone: 'plain' as const, title: t('git.project.move.goesBack', names) }),
          show: t('git.project.move.showCommits', { count: view.preview.ahead }),
          behind: <MovedCommits {...view.preview} />,
        };
      case 'stopped': {
        const { title, detail, paths, isByHand, isOver } = obstacle!;

        return {
          tone: isOver ? 'info' : 'attention',
          title: say(title),
          detail: say(detail),
          ...(paths
            ? {
                show: t('git.project.move.showFiles'),
                behind: (
                  <>
                    <PathList paths={paths.shown} />
                    {paths.more > 0 ? (
                      <p>{t('git.remote.moreCommits', { count: paths.more })}</p>
                    ) : null}
                  </>
                ),
              }
            : isByHand
              ? {
                  show: t('git.project.move.showCommands'),
                  behind: (
                    <MoveByHand
                      steps={stepsByHand(
                        view.preview,
                        remote,
                        nameForCommands(names.name) ?? t('git.project.move.byHand.anyName'),
                        host,
                      )}
                    />
                  ),
                }
              : {}),
        };
      }

      case 'failed':
        return isApiError(view.error) && isRefused(view.error)
          ? {
              tone: 'danger',
              title: t('git.project.move.failed'),
              detail: say(apiErrorMessage(view.error).description),
            }
          : {
              title: t('git.project.move.unknown.title'),
              detail: t('git.project.move.unknown.text', names),
            };
      case 'moved':
        return {
          tone: 'success',
          title: t('git.project.move.moved.title', names),
          detail: t('git.project.move.moved.text', names),
        };
    }
  }

  const status = statusOf();
  // The button gives way to another one, or to none: the focus stays in the dialog.
  const press = (start: () => void) => (event: MouseEvent<HTMLElement>) => {
    event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();
    start();
  };

  const isSending = view.kind === 'sending';
  const openBranch = () => {
    move.close();
    void navigate({ ...pageOfName(names.name), state: returnState });
  };

  function mainAction(): ReactNode {
    switch (view.kind) {
      case 'reading':
        return null;
      case 'form':
      case 'sending':
        return (
          <Button
            key="move"
            {...(isInterrupted
              ? { onClick: press(move.send) }
              : { type: 'submit' as const, form: formId })}
            variant={isSending ? 'secondary' : 'primary'}
            disabled={isSending}
            aria-busy={isSending}
          >
            {isSending
              ? t('git.project.move.moving')
              : isInterrupted
                ? t('git.project.move.finish')
                : t('git.project.move.confirm', { count: view.preview.ahead })}
          </Button>
        );
      case 'stopped':
      case 'unread':
        // Between the steps by hand another look finds nothing to move, and takes the steps away.
        return obstacle?.isOver || obstacle?.isByHand ? null : (
          <Button
            key="again"
            variant={move.isReading ? 'secondary' : 'primary'}
            disabled={move.isReading}
            aria-busy={move.isReading}
            onClick={move.checkAgain}
          >
            {t('git.changeRequests.checkAgain')}
          </Button>
        );
      case 'failed':
        return (
          <Button key="retry" onClick={press(move.retry)}>
            {t('common.retry')}
          </Button>
        );
      case 'moved':
        return (
          <Button key="open" onClick={openBranch}>
            {t('git.project.move.openBranch')}
          </Button>
        );
    }
  }

  const activeAgain = (isForm || view.kind === 'moved') && preview?.activeAgain;

  return (
    <LongDialog
      open={move.isOpen}
      onOpenChange={(next) => (next ? undefined : move.close())}
      title={t('git.project.move.title')}
      {...(status ? { describedBy: statusId } : {})}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={
        <>
          <DialogDismiss onClick={move.close}>
            {t(
              view.kind === 'form' || view.kind === 'reading'
                ? 'common.cancel'
                : 'git.changeRequests.closeWindow',
            )}
          </DialogDismiss>
          {mainAction()}
        </>
      }
    >
      {/* 24 px between the groups of the dialog. */}
      <div className="grid min-w-0 gap-6" data-move-dialog={view.kind}>
        {status ? (
          // On a phone the disclosure stands under the text, however short the text is.
          <div id={statusId} className="min-w-0 max-sm:[&_[aria-expanded]]:basis-full">
            <StatusFact {...status} />
          </div>
        ) : (
          <NamePlaceholder />
        )}
        {activeAgain ? (
          <FormRows>
            <Row
              // Under a status with an icon it has none.
              attention={view.kind !== 'moved' && !isInterrupted}
              quiet={view.kind === 'moved' || isInterrupted}
              name={t('git.project.move.activeAgain', { count: activeAgain, branch: names.branch })}
            />
          </FormRows>
        ) : null}
        {view.kind === 'stopped' && isInterrupted && !isOtherBranchSet ? (
          <FormRows>
            <Row quiet name={t('git.project.move.interrupted.row', names)} />
          </FormRows>
        ) : null}
        {isForm && !isInterrupted ? (
          <NameField formId={formId} move={move} remote={remote} />
        ) : null}
      </div>
    </LongDialog>
  );
}
