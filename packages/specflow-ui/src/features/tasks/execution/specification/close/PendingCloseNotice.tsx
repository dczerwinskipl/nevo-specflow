import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AccentBlock, Button, Icon, Typography } from '@nevo/ui';
import { useRuntimeMode } from '../../../../../app/useRuntimeMode';
import { DisclosureToggle } from '../../../../../shared/actions';
import { productIcons } from '../../../../../shared/product-icons';
import {
  CloseSpecificationDialog,
  type CloseSpecificationDialogProps,
} from '../CloseSpecificationDialog';
import { SessionLinks, useSessionsEnd } from './AgentWorking';
import { asksAboutFiles, CleanupActions, pendingStatus, workingSessions } from './CleanupPending';
import { Behind } from './Row';
import { pendingStateOf, type PendingState } from './pendingState';
import { useContinueClose, usePendingClose } from './usePendingClose';

/** Closed at first, as in the dialogs: an instruction with a commit id or a command. */
function WhatToDo({ children }: { readonly children: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <>
      <DisclosureToggle expanded={open} onClick={() => setOpen(!open)}>
        {t('workflowExecution.close.whatToDo')}
      </DisclosureToggle>
      {open ? <Behind>{children}</Behind> : null}
    </>
  );
}

/**
 * Now's band with the attention bar: one line, why under it, what to do behind a disclosure, and the
 * actions at its end.
 */
function Band({
  icon,
  title,
  detail,
  how,
  note,
  actions,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail?: ReactNode;
  readonly how?: ReactNode;
  readonly note?: ReactNode;
  readonly actions: ReactNode;
}) {
  return (
    <AccentBlock bleed="narrow" className="border-status-attention" data-close-pending="">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-72 items-start gap-2">
          <span className="flex h-[1lh] shrink-0 items-center text-label-md text-status-attention">
            {icon}
          </span>
          <div className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
            <div className="grid min-w-0 gap-0.5" role="status">
              <Typography as="h2" variant="label-md">
                {title}
              </Typography>
              {detail ? (
                <Typography as="p" variant="body-sm" className="text-content-secondary">
                  {detail}
                </Typography>
              ) : null}
              {note}
            </div>
            {how ? <WhatToDo>{how}</WhatToDo> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 @max-[40rem]/app-content:w-full @max-[40rem]/app-content:flex-row-reverse @max-[40rem]/app-content:justify-end">
          {actions}
        </div>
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
 * files nobody decided about are asked in the dialog. Nothing without such a Close or without a
 * repository (the demo), and nothing for a person who cannot close.
 */
export function PendingCloseNotice(subject: Subject) {
  return useRuntimeMode() === 'project' ? <UnfinishedClose {...subject} /> : null;
}

function iconOf(state: PendingState) {
  switch (state) {
    case 'not-merged':
      return <productIcons.repository aria-hidden="true" className="size-3.5" />;
    case 'interrupted':
      return <Icon name="circle-alert" size="sm" aria-hidden="true" />;
    default:
      return <Icon name="folder" size="sm" aria-hidden="true" />;
  }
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
            <Button
              disabled={continued.isPending}
              aria-busy={continued.isPending || undefined}
              onClick={() => (plans ? setMerging(true) : continued.send(pending))}
            >
              {continued.refusal?.unfinishedMerge
                ? t('workflowExecution.close.tryAgain')
                : state === 'worktree-left'
                  ? continued.removes
                    ? t('workflowExecution.close.pending.removing')
                    : t('workflowExecution.close.pending.remove')
                  : t('workflowExecution.close.unfinished.finish')}
            </Button>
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
