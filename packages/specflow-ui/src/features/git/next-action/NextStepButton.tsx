import { Button, Skeleton } from '@nevo/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { HostingProvider } from '@nevo/specflow-contracts/specs';
import { ExternalLink } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { useAppServices } from '../../../app/useAppServices';
import { useMarkReady } from '../change-requests/merge/useMarkReady';
import { CommitPanel } from '../commit/CommitPanel';
import { readCheckoutAndHostAgain, useOffersRepository } from '../read-model';
import { FirstPushDialog } from '../remote/FirstPushDialog';
import { GitNotice } from '../remote/GitNotice';
import { useRemoteActions } from '../remote/useRemoteActions';
import type { NextStep } from './action';
import { useNextAction } from './useNextAction';

export type StepVariant = 'primary' | 'secondary';

interface StepProps {
  readonly specId: string;
  readonly variant: StepVariant;
}

/** Goes on with a closing that waits, or gives it up. */
export interface ClosingCommands {
  readonly start: (command: 'resume' | 'cancel') => void;
  readonly isPending: boolean;
}

/** Holds a step while what it follows from is read again. */
interface Held {
  readonly isHeld: boolean;
}

/** Commits, in the panel of the Branch block. */
function CommitStep({ specId, title, variant }: StepProps & { readonly title: string }) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        {t('git.repository.commit')}
      </Button>
      <CommitPanel
        specId={specId}
        open={isOpen}
        onOpenChange={setOpen}
        defaultMessage={(count) => t('git.commit.defaultMessage', { title, count })}
      />
    </>
  );
}

/** Pushes or pulls here; a refusal says why under the button. */
function RemoteStep({
  specId,
  variant,
  id,
  isHeld,
}: StepProps & Held & { readonly id: 'push' | 'pull' }) {
  const { t } = useTranslation();
  // Nothing is fetched on its own here: the Branch page does that.
  const remote = useRemoteActions(specId, { isPaused: true });
  if (!remote) {
    return null;
  }

  const isRunning = remote.running !== undefined;
  const notice = id === 'push' ? remote.pushNotice : remote.pullNotice;

  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      <Button
        variant={variant}
        disabled={isRunning || isHeld}
        aria-busy={isRunning || isHeld}
        onClick={id === 'push' ? remote.push : remote.pull}
      >
        {t(isRunning ? `git.page.running.${id}` : `git.remote.${id}`)}
      </Button>
      {notice ? <GitNotice tone={notice.tone} text={notice.text} detail={notice.detail} /> : null}
      <FirstPushDialog
        open={remote.firstPush.isOpen}
        state={remote.state}
        onCancel={remote.firstPush.onCancel}
        onConfirm={remote.firstPush.onConfirm}
        onCloseAutoFocus={() => undefined}
      />
    </div>
  );
}

/** Ends the draft here, as CI/CD does; when it did not work, the reason is under the button. */
function MarkReadyStep({
  specId,
  variant,
  isHeld,
  number,
  provider,
}: StepProps & Held & { readonly number: number; readonly provider: HostingProvider }) {
  const { t } = useTranslation();
  const { start, pending, failure } = useMarkReady(specId, provider, { number });

  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      <Button
        variant={variant}
        disabled={pending || isHeld}
        aria-busy={pending || isHeld}
        onClick={start}
      >
        {t('git.changeRequests.ready.mark')}
      </Button>
      {failure && !pending ? <GitNotice tone="danger" text={failure} /> : null}
    </div>
  );
}

/** Asks again; `fetches`: Git first, where the host cannot be asked. */
function ReadAgainStep({ specId, variant, fetches }: StepProps & { readonly fetches: boolean }) {
  const { t } = useTranslation();
  const { branchRemoteApi } = useAppServices();
  const client = useQueryClient();
  const again = useMutation({
    mutationFn: async () => (fetches ? branchRemoteApi.fetch({}) : undefined),
    // Also after a fetch that failed: what is read says that it did.
    onSettled: () => readCheckoutAndHostAgain(client, specId),
  });

  return (
    <Button
      variant={variant}
      disabled={again.isPending}
      aria-busy={again.isPending}
      onClick={() => again.mutate()}
    >
      {t('git.changeRequests.checkAgain')}
    </Button>
  );
}

/** The Repository of the project, for who may see it; `otherwise` in its place for who may not. */
function OpenProjectStep({
  variant,
  otherwise,
}: Pick<StepProps, 'variant'> & { readonly otherwise: ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return useOffersRepository() ? (
    <Button variant={variant} onClick={() => void navigate({ to: '/repository' })}>
      {t('git.next.step.open-project')}
    </Button>
  ) : (
    otherwise
  );
}

export interface NextStepButtonProps extends StepProps, Partial<Held> {
  readonly step: NextStep;
  /** Names the Specification in the message of a commit. */
  readonly title: string;
  readonly provider: HostingProvider | undefined;
  /** Opens the Close dialog; absent where there is none. */
  readonly onClose?: (() => void) | undefined;
  /**
   * Absent where no closing goes on. Whether this person may close it is not known on the page: what
   * they start without the right is refused, and Now and the dialog say why.
   */
  readonly closing?: ClosingCommands | undefined;
}

/** The button of the next action: it does it here, or opens the page that has it. */
export function NextStepButton({
  specId,
  step,
  title,
  provider,
  variant,
  isHeld = false,
  onClose,
  closing,
}: NextStepButtonProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();
  const button = (label: string, onClick: () => void) => (
    <Button variant={variant} onClick={onClick}>
      {label}
    </Button>
  );
  const closingButton = (label: string, command: 'resume' | 'cancel') =>
    closing ? (
      <Button
        variant={variant}
        disabled={closing.isPending}
        aria-busy={closing.isPending || undefined}
        onClick={() => closing.start(command)}
      >
        {label}
      </Button>
    ) : null;
  const toBranch = (
    state: { specflowUpdateBranch?: true; specflowCreateChangeRequest?: true } = {},
  ) =>
    void navigate({
      to: '/specs/$specId/repository',
      params: { specId },
      search: { collection },
      state,
    });
  const toCi = (number: number, state: { specflowMergeChangeRequest?: true } = {}) =>
    void navigate({
      to: '/specs/$specId/ci',
      params: { specId },
      search: { collection, number },
      state,
    });

  switch (step.do) {
    case 'commit':
      return <CommitStep specId={specId} title={title} variant={variant} />;
    case 'push':
    case 'pull':
      return (
        <RemoteStep key={step.do} specId={specId} variant={variant} id={step.do} isHeld={isHeld} />
      );
    case 'read-again':
    case 'fetch-again':
      return (
        <ReadAgainStep specId={specId} variant={variant} fetches={step.do === 'fetch-again'} />
      );
    case 'open-branch':
      return button(t('git.repository.openRepository'), () => toBranch());
    case 'open-project':
      return (
        <OpenProjectStep
          variant={variant}
          otherwise={closingButton(t('git.changeRequests.checkAgain'), 'resume')}
        />
      );
    case 'update':
      return button(t('git.branchUpdate.update'), () => toBranch({ specflowUpdateBranch: true }));
    case 'create':
      return button(t(`git.changeRequests.create.action.${provider?.term ?? 'pull-request'}`), () =>
        toBranch({ specflowCreateChangeRequest: true }),
      );
    case 'open-ci':
      return button(t('git.next.step.open-ci'), () => toCi(step.number));
    case 'mark-ready':
      return provider ? (
        <MarkReadyStep
          key={step.number}
          specId={specId}
          variant={variant}
          number={step.number}
          provider={provider}
          isHeld={isHeld}
        />
      ) : null;
    case 'merge':
      return button(t('git.changeRequests.mergeDialog.merge'), () =>
        toCi(step.number, { specflowMergeChangeRequest: true }),
      );
    case 'open-request':
      return (
        <Button
          variant={variant}
          trailingIcon={ExternalLink}
          onClick={() => window.open(step.url, '_blank', 'noopener,noreferrer')}
        >
          {t('git.next.step.open-request', { number: step.number })}
        </Button>
      );
    // Only of a branch by its name, whose page has the button.
    case 'close-request':
      return null;
    case 'close':
      return onClose ? button(t('workflowExecution.close.action'), onClose) : null;
    case 'resume-closing':
      return closingButton(t('git.changeRequests.checkAgain'), 'resume');
    case 'take-closing':
      return closingButton(t('git.next.step.take-closing'), 'resume');
    case 'cancel-closing':
      return closingButton(t('git.next.step.cancel-closing'), 'cancel');
  }
}

/**
 * The one action of finished work in Now. Close is not beside another action: until everything is
 * integrated it is in the page's menu. While the first answers are read the place is held, so that
 * no action changes or moves under the pointer.
 */
export function NextActionButton({
  specId,
  title,
  onClose,
}: {
  readonly specId: string;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const { next, isHeld, provider } = useNextAction(specId);
  if (next.kind === 'reading') {
    return (
      <div aria-hidden="true" data-next-waits="">
        <Skeleton className="h-control-height-default w-44 rounded-control" />
      </div>
    );
  }

  return next.action ? (
    <NextStepButton
      specId={specId}
      step={next.action}
      title={title}
      provider={provider}
      variant="primary"
      isHeld={isHeld}
      onClose={onClose}
    />
  ) : null;
}
