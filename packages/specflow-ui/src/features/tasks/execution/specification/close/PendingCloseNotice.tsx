import { useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { AccentBlock, Button, InlineNote, Spinner, Typography, type IconGlyph } from '@nevo/ui';
import { useRuntimeMode } from '../../../../../app/useRuntimeMode';
import { message, useMessage } from '../../../../../i18n/message';
import { DisclosureToggle } from '../../../../../shared/actions';
import { useNow } from '../../../../../shared/operations/panel/relativeTime';
import { productIcons } from '../../../../../shared/product-icons';
import {
  closingAction,
  isClosingStopped,
  mainNotLevelHelp,
  useMergesThroughRequests,
  useOffersRepository,
} from '../../../../git';
import type { CloseOperation } from '../../api';
import {
  CloseSpecificationDialog,
  type CloseSpecificationDialogProps,
} from '../CloseSpecificationDialog';
import { SessionLinks, useSessionsEnd } from './AgentWorking';
import { asksAboutFiles, CleanupActions, pendingStatus, workingSessions } from './CleanupPending';
import { ClosingRefusal } from './ClosingAction';
import { PathList } from './PathList';
import { Behind } from '../../../../../shared/dialog-status';
import { isRemovingWorktree, pendingStateOf, type PendingState } from './pendingState';
import { useContinueClose, usePendingClose, type ContinuedClose } from './usePendingClose';

/** Closed at first, as in the dialogs: an instruction with a commit id or a command, or files. */
function Disclosed({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <DisclosureToggle expanded={open} onClick={() => setOpen(!open)}>
        {label}
      </DisclosureToggle>
      {open ? <Behind>{children}</Behind> : null}
    </>
  );
}

/**
 * Now's band with the attention bar: one line, why under it, what to do behind a disclosure, and the
 * actions at its end. Without `icon` SpecFlow does it now: a spinner, and the bar of Now.
 */
function Band({
  icon,
  title,
  detail,
  how,
  files,
  note,
  actions,
}: {
  readonly icon?: IconGlyph;
  readonly title: string;
  readonly detail?: ReactNode;
  readonly how?: ReactNode;
  readonly files?: ReactNode;
  readonly note?: ReactNode;
  readonly actions?: ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <AccentBlock
      bleed="narrow"
      className={icon ? 'border-status-attention' : undefined}
      data-close-pending=""
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <InlineNote
          announce="status"
          tone="attention"
          icon={icon ?? <Spinner size="sm" />}
          className="flex-1 basis-72"
          title={
            <Typography as="h2" variant="label-md">
              {title}
            </Typography>
          }
          actions={note}
          details={
            how ? (
              <Disclosed label={t('workflowExecution.close.whatToDo')}>{how}</Disclosed>
            ) : files ? (
              <Disclosed label={t('workflowExecution.close.showFiles')}>{files}</Disclosed>
            ) : undefined
          }
        >
          {detail}
        </InlineNote>
        {actions ? (
          <div className="flex flex-wrap gap-2 @max-[40rem]/app-content:w-full @max-[40rem]/app-content:flex-row-reverse @max-[40rem]/app-content:justify-end">
            {actions}
          </div>
        ) : null}
      </div>
    </AccentBlock>
  );
}

interface Subject {
  readonly specId: string;
  readonly specTitle: string;
  /** Its Sessions, to name the one that is still working. */
  readonly sessions?: CloseSpecificationDialogProps['sessions'];
  /** The branch it is merged into, for the texts that name it. */
  readonly integrationBranch?: string;
  /** Opens its Repository, where the branch is updated. */
  readonly onOpenRepository?: () => void;
}

/**
 * On the Overview of an archived Specification whose Close is not finished: the branch waits for its
 * merge, only the worktree is left, or the Close stopped on its way ({@link pendingStateOf}). The
 * files nobody decided about are asked in the dialog. After a Close through a pull request also what
 * SpecFlow still does by itself, without a button, and what keeps the local integration branch behind.
 * Nothing without such a Close or without a repository (the demo), and nothing for a person who cannot
 * close.
 */
export function PendingCloseNotice(subject: Subject) {
  return useRuntimeMode() === 'project' ? <UnfinishedClose {...subject} /> : null;
}

function iconOf(state: PendingState): IconGlyph {
  switch (state) {
    case 'not-merged':
      return productIcons.repository;
    case 'interrupted':
      return 'circle-alert';
    default:
      return 'folder';
  }
}

/** Goes on with the Close; what a pull request merges is not merged here but in the branch. */
function Finish({
  specId,
  onOpenRepository,
  isMerge,
  isPending,
  onPress,
  children,
}: Pick<Subject, 'specId' | 'onOpenRepository'> & {
  readonly isMerge: boolean;
  readonly isPending: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const isByRequest = useMergesThroughRequests(specId, { enabled: isMerge });

  return isMerge && isByRequest && onOpenRepository ? (
    <Button onClick={onOpenRepository}>{t('git.repository.openRepository')}</Button>
  ) : (
    <Button disabled={isPending} aria-busy={isPending || undefined} onClick={onPress}>
      {children}
    </Button>
  );
}

/** Closed through a pull request: what SpecFlow still does, or why it cannot, as when the local branch cannot follow. */
function AfterRequest({
  integrationBranch,
  operation,
  closing,
  continued,
}: Subject & {
  readonly operation: CloseOperation;
  readonly closing: SpecificationClosing;
  readonly continued: ContinuedClose;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const navigate = useNavigate();
  const offersProject = useOffersRepository();
  if (closing.closedAt === undefined) {
    return null;
  }

  const target = integrationBranch ?? t('git.next.target');
  const { line, action } = closingAction(closing, {
    host: message('git.next.host'),
    target,
    now,
    locale: i18n.language,
  });
  const leadsToProject = offersProject && action?.do === 'open-project';
  const title = line ? say(line.text) : t('workflowExecution.close.unfinished.title');
  if (!isClosingStopped(closing, now)) {
    return <Band title={title} detail={t('workflowExecution.close.closedLine')} />;
  }

  const help =
    closing.standing?.kind === 'main-not-level' && mainNotLevelHelp(closing.standing, target);
  const paths = 'obstacle' in operation ? operation.obstacle?.paths : undefined;

  return (
    <Band
      icon={productIcons.repository}
      title={title}
      detail={[help && say(help), t('workflowExecution.close.closedLine')]
        .filter(Boolean)
        .join(' ')}
      files={paths?.length ? <PathList paths={paths} count={closing.standing?.count} /> : undefined}
      note={<ClosingRefusal refusal={continued.refusal} />}
      actions={
        <>
          <Button
            variant={leadsToProject ? 'secondary' : 'primary'}
            disabled={continued.isPending}
            aria-busy={continued.isPending || undefined}
            onClick={() => continued.send(operation)}
          >
            {t('git.changeRequests.checkAgain')}
          </Button>
          {leadsToProject ? (
            <Button onClick={() => void navigate({ to: '/repository' })}>
              {t('git.next.step.open-project')}
            </Button>
          ) : null}
        </>
      }
    />
  );
}

function UnfinishedClose(subject: Subject) {
  const { specId } = subject;
  const { t } = useTranslation();
  const pending = usePendingClose(specId).data?.operation;
  const continued = useContinueClose(specId);
  const [merging, setMerging] = useState(false);
  // The Overview reads its Sessions again anyway: once they show that the agent ended, so does the note.
  useSessionsEnd(
    workingSessions(continued.refusal),
    subject.sessions ?? [],
    continued.forgetRefusal,
  );
  const asked = asksAboutFiles(continued.operation?.cleanup) ? continued.operation : undefined;

  if (!pending || pending.status === 'completed') {
    return null;
  }

  // While the person's own request removes it, the band says so.
  const isRemovedAlone = isRemovingWorktree(pending) && !continued.isPending && asked === undefined;
  const isGoingOn =
    pending.status === 'in-progress' || pending.status === 'main-pending' || isRemovedAlone;
  if (isGoingOn && 'closing' in pending && pending.closing) {
    return (
      <AfterRequest {...subject} operation={pending} closing={pending.closing} {...{ continued }} />
    );
  }

  const state = pendingStateOf(pending);
  const status = pendingStatus(t, pending, continued);
  const note = (
    <SessionLinks ids={workingSessions(continued.refusal)} sessions={subject.sessions ?? []} />
  );
  // An archive whose merge was refused is finished by a new Close, which checks first.
  const plans = pending.status === 'requires-resolution';

  if (plans || state === 'not-merged' || state === 'interrupted') {
    // What refused it this time is what that check says.
    const refusedAgain = continued.operation?.status === 'requires-resolution';

    return (
      <>
        <Band
          icon={iconOf(state)}
          {...status}
          note={note}
          actions={
            <Finish
              {...subject}
              isMerge={state === 'not-merged'}
              isPending={continued.isPending}
              onPress={() => (plans ? setMerging(true) : continued.send(pending))}
            >
              {continued.refusal?.unfinishedMerge
                ? t('workflowExecution.close.tryAgain')
                : state === 'worktree-left'
                  ? continued.removes
                    ? t('workflowExecution.close.pending.removing')
                    : t('workflowExecution.close.pending.remove')
                  : t('workflowExecution.close.unfinished.finish')}
            </Finish>
          }
        />
        <CloseSpecificationDialog
          {...subject}
          kind="worktree-close"
          merged={state === 'worktree-left'}
          open={merging || refusedAgain}
          onOpenChange={(open) => {
            setMerging(open);
            if (!open) {
              continued.reset();
            }
          }}
        />
      </>
    );
  }

  return (
    <>
      <Band
        icon={iconOf(state)}
        {...status}
        note={note}
        actions={<CleanupActions operation={pending} continued={continued} />}
      />
      <CloseSpecificationDialog
        {...subject}
        open={asked !== undefined}
        onOpenChange={(open) => !open && continued.reset()}
        {...(asked ? { unfinished: asked } : {})}
      />
    </>
  );
}
