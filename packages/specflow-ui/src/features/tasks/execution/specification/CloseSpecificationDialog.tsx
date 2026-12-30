import { useEffect, useState, type JSX, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogDismiss,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@nevo/ui';
import type {
  CloseFilesChoice,
  CloseMerge,
  CloseResult,
  RepositoryBlocker,
  SpecificationClosing,
} from '@nevo/specflow-contracts/specs';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { RefusedCloseAction, RefusedCloseStatus, useFreshIntegration } from '../../../git';
import { useCheckoutGitState } from '../../../git/read-model';
import { useSpecificationWorkspace, type DocumentItem } from '../../../specs/read-model';
import { taskKeys } from '../../queries';
import { workflowRefusalOf } from '../refusal';
import type { CloseOperation, ClosePreviewResult } from '../api';
import { usePolling } from '../agent/usePolling';
import { focusInitial } from '../focusInitial';
import type { BlockerTask } from './BlockerGroups';
import {
  DOCUMENT_COMMIT_RECHECK,
  closeDialogOutcome,
  followed,
  readsRecordedClose,
  waitsForDocumentCommits,
  type CloseDialogOutcome,
  type DocumentCommitRecheck,
} from './closeDialogOutcome';
import { FailedCommitHolds } from './FailedCommitHolds';
import { RepositoryBlockers, repositoryStatus, UncommittedOwners } from './RepositoryBlockers';
import {
  CleanupActions,
  howToResolve,
  pendingStatus,
  unprovenMerge,
  workingSessions,
  type PendingStatus,
} from './close/CleanupPending';
import { AgentWorking, type SpecificationSession } from './close/AgentWorking';
import { closeKeys, invalidateAfterClose } from './close/closeQueries';
import { pendingStateOf } from './close/pendingState';
import { ClosingAction, ClosingRefusal } from './close/ClosingAction';
import { GoingOn } from './close/GoingOn';
import { mergesNothing, ReadyRows, readyStatus } from './close/ReadyFacts';
import { RepositoryActions } from './close/RepositoryActions';
import { SetAsideBlockers } from './close/SecuredWork';
import { ThroughRequestStatus } from './close/ThroughRequestStatus';
import { useClosingCommands } from './close/useClosingCommands';
import { StatusFact, type DialogStatus } from '../../../../shared/dialog-status';
import {
  useContinueClose,
  useIsArchived,
  usePendingClose,
  useRecordedClose,
} from './close/usePendingClose';
import { useWorktreeChoice } from './close/useWorktreeChoice';
import { WorkflowBlockers, workflowAtOf } from './close/WorkflowBlockers';
import { WorktreeFilesChoice } from './close/WorktreeFilesChoice';

/** After this long a check names the slow part (the repository). */
export const SLOW_CHECK_MS = 3000;

export interface CloseSpecificationDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly specId: string;
  readonly specTitle: string;
  /**
   * What is closed: the Specification (default), or the worktree of an archived one whose branch is
   * not merged, which merges it.
   */
  readonly kind?: CloseResult['kind'];
  /** A Worktree Close of a branch the target already has: only its worktree is left. */
  readonly merged?: boolean;
  /** Opens on a Close that is not finished instead of planning one. */
  readonly unfinished?: CloseOperation;
  /** The branch it is merged into, for the texts that name it. */
  readonly integrationBranch?: string;
  /** An archived Specification has none. */
  readonly projection?: WorkflowActionProjection;
  /**
   * Every Task of the Specification by id: the blocker items, and the cancelled and abandoned ones a
   * planned Close lists as not delivered.
   */
  readonly tasks?: ReadonlyMap<string, BlockerTask>;
  /**
   * The Specification's documents with their content state (the workspace read), for the Documents
   * fact: those still only their initial content. Without them the fact is left out.
   */
  readonly documents?: readonly Pick<DocumentItem, 'id' | 'title' | 'filename' | 'contentState'>[];
  /** Its Sessions as its Overview reads them, to name the agent that still works. */
  readonly sessions?: readonly SpecificationSession[];
  readonly onAbandonInstead?: () => void;
  readonly onSeeWorkflow?: () => void;
  readonly onSeeTasks?: () => void;
  readonly onOpenTask?: (taskId: string) => void;
  /**
   * Opens a Specification's Documents (this one or another in the same checkout), where a failed
   * document commit that refuses the Close is retried or recovered. Omitted: the refusal only names it.
   */
  readonly onOpenDocuments?: (specId: string) => void;
  /** Opens another Specification's Overview (an owner of files that hold the Close). */
  readonly onOpenSpecification?: (specId: string) => void;
  /** Opens Repository, where the branch is updated; `archived` once the Specification is archived. */
  readonly onOpenRepository?: (archived: boolean) => void;
  /** The Close is done and nothing is left of it. */
  readonly onClosed?: () => void;
  /** Dismissed while the archived Specification still has something to finish; its Overview says what. */
  readonly onArchived?: () => void;
  /** How the preview is read again while document commits settle; the default outside tests. */
  readonly documentCommitRecheck?: DocumentCommitRecheck;
}

/**
 * Close: exactly one outcome at a time (`closeDialogOutcome`), as one status with the only icon and
 * under it rows of one line, what is behind them closed at first. While the
 * check runs, only Cancel. Blocked: the workflow blockers with the agent Turns running in the
 * checkout (the occupancy read), or the blockers and repository preconditions a preview or Close
 * refused with, and Check again for the repository ones. Ready: what closing does and, for files of
 * the worktree that are not in Git, what to do with them. Closed with the worktree still on disk:
 * why, and how to finish. A refused or failed check says what to do and checks again on request.
 * In a project whose branches are merged through pull requests: what of the branch is not merged and
 * the next action of the screen, and after the start how far the closing got. It goes on without the
 * dialog.
 */
export function CloseSpecificationDialog(props: CloseSpecificationDialogProps) {
  return props.open ? <OpenCloseDialog {...props} /> : null;
}

const NO_TASKS: ReadonlyMap<string, BlockerTask> = new Map();
const nothing = () => undefined;

function OpenCloseDialog({
  onOpenChange,
  specId,
  specTitle,
  kind: initialKind = 'specification-close',
  merged = false,
  unfinished,
  integrationBranch,
  projection,
  tasks = NO_TASKS,
  documents = [],
  sessions = [],
  onAbandonInstead,
  onSeeWorkflow = nothing,
  onSeeTasks = nothing,
  onOpenTask = nothing,
  onOpenSpecification,
  onOpenDocuments,
  onOpenRepository,
  onClosed,
  onArchived,
  documentCommitRecheck = DOCUMENT_COMMIT_RECHECK,
}: CloseSpecificationDialogProps) {
  const { t } = useTranslation();
  // The refusals counted before the last "Check again": the bound applies to each round of checks.
  const [rechecksFrom, setRechecksFrom] = useState(0);
  const { taskApi, workflowExecutionApi } = useAppServices();
  // A Close that archived without merging goes on as a Worktree Close, planned anew.
  const [{ kind, started, mergedElsewhere, onlyWorktree = false }, setSubject] = useState<{
    readonly kind: CloseResult['kind'];
    /** Nothing is left to merge. */
    readonly onlyWorktree?: boolean;
    readonly started?: CloseOperation;
    /** The person finishes a Close whose branch was merged outside SpecFlow. */
    readonly mergedElsewhere?: true;
  }>({ kind: initialKind, onlyWorktree: merged, ...(unfinished ? { started: unfinished } : {}) });
  const merging = kind === 'worktree-close';
  const exit = projection?.specification?.exit?.close;
  const workflowBlockers = !merging && exit?.kind === 'blocked' ? exit.blockers : undefined;
  const queryClient = useQueryClient();
  const externally = mergedElsewhere ? { finishAfterExternalMerge: true as const } : {};
  const previewKey = ['close-preview', specId, kind, mergedElsewhere ?? false];
  const planned = workflowBlockers === undefined && started === undefined;
  // The preview names the commit the branch is merged into: the remote is fetched before it.
  const integration = useFreshIntegration(specId, { enabled: planned });
  // The preview plans the Close: its operation id must stay the one the Close sends, so it is
  // read once per opening (and on "Check again"), outside the Specification caches that a Close
  // refreshes.
  const preview = useQuery({
    queryKey: previewKey,
    queryFn: ({ signal }) =>
      merging
        ? workflowExecutionApi.worktreeClosePreview(specId, externally, signal)
        : workflowExecutionApi.closePreview(specId, signal),
    enabled: planned && integration.ready,
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // Saved documents still queued for their commit settle by themselves: read the preview again
    // until they do (then it plans the Close or names the real blockers). Stops when the dialog
    // closes, since the query unmounts with it.
    refetchInterval: (query) =>
      query.state.status === 'error' &&
      waitsForDocumentCommits(workflowRefusalOf(query.state.error)) &&
      query.state.errorUpdateCount - rechecksFrom < documentCommitRecheck.attempts
        ? documentCommitRecheck.intervalMs
        : false,
  });

  // A Close the workflow blocks is not planned; the running agent Turns that would hold its
  // checkout too are read on their own, so both are listed at once.
  const occupancy = useQuery({
    queryKey: ['close-occupancy', specId],
    queryFn: ({ signal }) => workflowExecutionApi.closeOccupancy(specId, signal),
    enabled: workflowBlockers !== undefined,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  // While agents hold it too; what else blocks it the Overview reads again itself.
  usePolling(
    workflowBlockers !== undefined && (occupancy.data?.blockers.length ?? 0) > 0,
    occupancy.refetch,
  );
  // The hold reasons of the blocking Tasks, as the Tasks page rows show them (the same read).
  const holdReasons = useQuery({
    queryKey: taskKeys.list(specId, {}),
    queryFn: ({ signal }) => taskApi.getTaskList(specId, {}, signal),
    enabled: workflowBlockers !== undefined,
    select: (list) =>
      new Map(
        list.groups.flatMap((group) =>
          group.tasks.flatMap((task) =>
            'holdReason' in task && task.holdReason !== undefined
              ? [[task.id, task.holdReason] as const]
              : [],
          ),
        ),
      ),
  });
  const blockerTasks = holdReasons.data
    ? new Map(
        [...tasks].map(([id, task]) => {
          const holdReason = holdReasons.data.get(id);

          return [id, holdReason === undefined ? task : { ...task, holdReason }] as const;
        }),
      )
    : tasks;
  const closed = () => {
    onOpenChange(false);
    onClosed?.();
  };

  const close = useMutation({
    // Close deletes exactly the discarded work its preview named (ADR 0037); a preview that names
    // none (Git off) confirms no set.
    mutationFn: ({
      plan: { operationId, securedWork },
      files,
    }: {
      readonly plan: ClosePreviewResult;
      readonly files?: CloseFilesChoice;
    }) => {
      const input = { operationId, ...(files ? { files } : {}) };

      return merging
        ? workflowExecutionApi.closeWorktree(specId, { ...input, ...externally })
        : workflowExecutionApi.close(specId, {
            ...input,
            ...(securedWork
              ? { securedWork: securedWork.map(({ ref, sha }) => ({ ref, sha })) }
              : {}),
          });
    },
    onSuccess: (result) => {
      queryClient.setQueryData(
        closeKeys.pending(specId),
        result.status === 'completed' ? {} : { operation: result },
      );
      if (result.status === 'completed') {
        closed();
      }
    },
    onError: (error) => {
      // The files changed since the preview listed them: the same plan with the list as it is now.
      const { worktree } = workflowRefusalOf(error);
      if (worktree) {
        queryClient.setQueryData<ClosePreviewResult>(
          previewKey,
          (plan) => plan && { ...plan, worktree },
        );
      }
    },
    // Whatever the answer, the Specification may have changed (closed, archived, partly done).
    onSettled: () => {
      // The answer shows at once; it does not wait for the lists to be read again.
      void invalidateAfterClose(queryClient, specId);
    },
  });
  const continued = useContinueClose(specId, closed);
  const workspace = useSpecificationWorkspace(specId).data;
  const [readClosing, setReadClosing] = useState(workspace?.closing?.operationId);
  if (workspace?.closing && workspace.closing.operationId !== readClosing) {
    setReadClosing(workspace.closing.operationId);
  }

  const checkAgain = () => {
    setRechecksFrom(preview.errorUpdateCount);
    integration.forgetPull();
    close.reset();
    void preview.refetch();
  };

  const previewRefusal = preview.isError ? workflowRefusalOf(preview.error) : undefined;
  const closeRefusal = close.isError ? workflowRefusalOf(close.error) : undefined;
  const recorded = useRecordedClose(specId, {
    enabled: readsRecordedClose(closeRefusal) || readsRecordedClose(previewRefusal),
    ...(closeRefusal && preview.data
      ? { sent: { kind, operationId: preview.data.operationId } }
      : {}),
  });
  // "Check again" reads the preview anew: checking until it answers. The automatic re-reads for
  // document commits keep their own checking line.
  const rereading =
    preview.isFetching && !(previewRefusal && waitsForDocumentCommits(previewRefusal));
  const answered = closeDialogOutcome({
    ...(workflowBlockers ? { workflowBlockers } : {}),
    ...(occupancy.data ? { occupancyBlockers: occupancy.data.blockers } : {}),
    preview: rereading
      ? { status: 'pending' }
      : previewRefusal
        ? {
            status: 'error',
            refusal: previewRefusal,
            documentRechecksExhausted:
              preview.errorUpdateCount - rechecksFrom >= documentCommitRecheck.attempts,
          }
        : preview.data
          ? { status: 'success', merge: preview.data.merge }
          : { status: 'pending' },
    close: closeRefusal
      ? { status: 'error', refusal: closeRefusal }
      : close.isSuccess
        ? { status: 'success', result: close.data }
        : { status: close.isPending ? 'pending' : 'idle' },
    ...(continued.operation || started ? { continued: continued.operation ?? started } : {}),
    recorded:
      recorded.data && !recorded.isFetching
        ? { status: 'success', ...recorded.data }
        : { status: recorded.isError && !recorded.isFetching ? 'error' : 'pending' },
  });
  // The screen reads it again while it goes on.
  const settled = followed(answered, {
    closing: workspace?.closing,
    closedAt: workspace?.closedAt,
    wasRead: answered.kind === 'going-on' && answered.closing.operationId === readClosing,
  });
  const goingOn = settled.kind === 'going-on' ? settled.closing : undefined;
  const closingCommands = useClosingCommands(specId, goingOn);
  // A refused attempt to go on may have changed whether it is merged: what is recorded now.
  const latest = usePendingClose(specId, { enabled: settled.kind === 'unfinished' }).data
    ?.operation;
  const outcome: CloseDialogOutcome =
    settled.kind === 'unfinished' && latest?.operationId === settled.operation.operationId
      ? { ...settled, operation: latest }
      : settled;
  // The check says that a Git operation is in the way, the Git state which one.
  const git = useCheckoutGitState(specId, {
    onlyDuringOperation: true,
    enabled:
      'repository' in outcome &&
      outcome.repository.some(({ kind: of }) => of === 'git-operation-in-progress'),
  });
  // What is slow is said about the part that runs.
  const slow = useIsSlow(
    outcome.kind === 'checking' ? (integration.ready ? 'check' : 'fetch') : undefined,
  );
  const files = outcome.kind === 'cleanup-pending' ? outcome.cleanup.files : preview.data?.worktree;
  const choice = useWorktreeChoice(files);
  const position = projection?.position;
  const abandonment =
    position?.kind === 'terminal' && position.abandonment ? position.abandonment : undefined;
  const archivedMeanwhile = useIsArchived(specId, {
    enabled: outcome.kind === 'unfinished' && onArchived !== undefined,
  });
  const archived =
    merging ||
    outcome.kind === 'cleanup-pending' ||
    outcome.kind === 'not-merged' ||
    (outcome.kind === 'going-on' && goingOn?.closedAt !== undefined) ||
    (outcome.kind === 'agent-working' && outcome.archived === true) ||
    (outcome.kind === 'unfinished' && archivedMeanwhile);
  const dismiss = () => {
    onOpenChange(false);
    if (outcome.kind === 'closed') {
      onClosed?.();
    } else if (archived) {
      onArchived?.();
    }
  };

  // Repository is where the person goes, not the Overview a dismissed dialog leads to.
  const openRepository = onOpenRepository && {
    onOpenRepository: () => {
      onOpenChange(false);
      onOpenRepository(archived);
    },
  };
  /** Merges the branch of the archived Specification: a Worktree Close, which checks first. */
  const planMerge = () => {
    integration.forgetPull();
    close.reset();
    continued.reset();
    setSubject({
      kind: 'worktree-close',
      onlyWorktree: onlyWorktree || (outcome.kind === 'not-merged' && outcome.merged === true),
    });
  };

  const merge = preview.data?.merge;
  // What the preview read is newer than what the dialog was opened on.
  const removesOnly = merging && (merge ? mergesNothing(merge) : onlyWorktree);
  const targetBranch = merge?.status === 'integrates' ? merge.targetBranch : integrationBranch;
  /** What the texts about the repository name. */
  const about = {
    archived,
    specTitle,
    ...(targetBranch !== undefined ? { targetBranch } : {}),
    operation: git.state?.operation,
  };

  const pullFor = (repository: readonly RepositoryBlocker[]) => {
    const behind = repository.find(({ kind: of }) => of === 'target-behind-upstream');

    return behind?.kind === 'target-behind-upstream'
      ? integration.pullOf(behind.branch)
      : undefined;
  };

  const go = (action: () => void) => () => {
    dismiss();
    action();
  };

  const isThroughRequest = preview.data?.via === 'pull-request';
  // The answer takes a while: until then the dialog says already what goes on.
  const starting: SpecificationClosing | undefined =
    outcome.kind === 'closing' && isThroughRequest && close.variables
      ? {
          operationId: close.variables.plan.operationId,
          step: 'request',
          startedAt: new Date(close.submittedAt).toISOString(),
        }
      : undefined;
  const title = starting
    ? t('git.next.closing.title')
    : titleOf(t, outcome, { archived, onlyWorktree: removesOnly });

  const leave = () => onOpenChange(false);
  const footerOf = (action: ReactNode) => (
    <>
      <DialogDismiss data-initial-focus="" onClick={dismiss}>
        {t('workflowExecution.exit.dismiss')}
      </DialogDismiss>
      {action}
    </>
  );
  const checkAgainFooter = () =>
    footerOf(<Button onClick={checkAgain}>{t('workflowExecution.close.checkAgain')}</Button>);
  /** One status: `detail` is what to do about it, or what follows from it. */
  const attention = ({ how, ...status }: PendingStatus): DialogStatus => ({
    ...status,
    show: t('workflowExecution.close.whatToDo'),
    behind: how,
  });
  const agentWorking: DialogStatus = {
    title: t('workflowExecution.close.agent.title'),
    detail: t('workflowExecution.close.agent.line'),
  };

  // Set-aside work blocks the Close (ADR 0037): a Close never deletes it, so the owner restores or
  // drops it first, from its Task (or the Specification's workflow).
  const setAsideWork = outcome.kind === 'ready' ? (preview.data?.setAsideWork ?? []) : [];
  const view = ((): {
    /** What is going on, first under the title. */
    status: DialogStatus | JSX.Element;
    body?: ReactNode;
    footer: ReactNode;
  } => {
    if (setAsideWork.length > 0) {
      return {
        status: {
          title: t('workflowExecution.close.setAsideTitle', { count: setAsideWork.length }),
          detail: t('workflowExecution.close.setAsideDescription'),
        },
        body: (
          <SetAsideBlockers
            items={setAsideWork}
            tasks={tasks}
            onOpenTask={(id) => go(() => onOpenTask(id))()}
            onSeeWorkflow={go(onSeeWorkflow)}
          />
        ),
        footer: checkAgainFooter(),
      };
    }

    if (
      (outcome.kind === 'unfinished' || outcome.kind === 'cleanup-pending') &&
      continued.refusal?.closeReason === 'agent-working'
    ) {
      return {
        status: agentWorking,
        body: (
          <AgentWorking
            specId={specId}
            sessionIds={workingSessions(continued.refusal)}
            sessions={sessions}
            overviewRefreshes={!archived}
            onlyWorktree={continued.refusal.code === 'CLOSE_BLOCKED'}
            onLeave={leave}
            onFinished={continued.forgetRefusal}
          />
        ),
        footer: footerOf(
          <Button variant="secondary" onClick={continued.retry}>
            {t('workflowExecution.close.tryAgain')}
          </Button>,
        ),
      };
    }

    switch (outcome.kind) {
      case 'agent-working':
        return {
          status: agentWorking,
          body: (
            <AgentWorking
              specId={specId}
              sessionIds={outcome.sessionIds}
              sessions={sessions}
              overviewRefreshes={!archived}
              onlyWorktree={outcome.onlyWorktree}
              onLeave={leave}
              onFinished={outcome.archived ? planMerge : checkAgain}
            />
          ),
          // It checks again by itself: nothing here is the way on.
          footer: footerOf(
            <Button variant="secondary" onClick={outcome.archived ? planMerge : checkAgain}>
              {t('workflowExecution.close.checkAgain')}
            </Button>,
          ),
        };
      case 'blocked': {
        const { blockers, repository, branchUpdate } = outcome;

        return {
          // A refusal names workflow blockers or repository preconditions, never both.
          status:
            blockers.length === 0 && branchUpdate
              ? { title: t('workflowExecution.close.refusal.branchUpdate') }
              : blockers.length === 0 && repository.length > 0
                ? repositoryStatus(
                    t,
                    repository,
                    !archived
                      ? t('workflowExecution.close.cannotClose')
                      : removesOnly
                        ? t('workflowExecution.close.pending.worktreeLeft')
                        : t('workflowExecution.close.notMerged'),
                    about,
                  )
                : { title: t('workflowExecution.close.cannotClose') },
          body:
            blockers.length > 0 ? (
              <WorkflowBlockers
                blockers={blockers}
                tasks={blockerTasks}
                workflowAt={position && workflowAtOf(position)}
                onOpenTask={(id) => go(() => onOpenTask(id))()}
                onSeeWorkflow={go(onSeeWorkflow)}
                onSeeTasks={go(onSeeTasks)}
                onAbandonInstead={onAbandonInstead}
              />
            ) : repository.length > 0 ? (
              <RepositoryBlockers
                {...about}
                repository={repository}
                pull={pullFor(repository)}
                onRetried={checkAgain}
                {...openRepository}
              />
            ) : undefined,
          // The projection's blockers end elsewhere; what the check found is checked again here.
          footer:
            workflowBlockers !== undefined ? (
              <Button data-initial-focus="" onClick={dismiss}>
                {t('workflowExecution.exit.dismiss')}
              </Button>
            ) : merging &&
              repository.length > 0 &&
              repository.every(({ kind: of }) => of === 'already-merged') ? (
              <>
                <DialogDismiss data-initial-focus="" onClick={dismiss}>
                  {t('workflowExecution.exit.dismiss')}
                </DialogDismiss>
                <Button
                  onClick={() =>
                    setSubject({
                      kind: 'worktree-close',
                      mergedElsewhere: true,
                      onlyWorktree: true,
                    })
                  }
                >
                  {t('workflowExecution.close.unfinished.finish')}
                </Button>
              </>
            ) : (
              <RepositoryActions
                repository={repository}
                updateUnfinished={branchUpdate === true}
                pull={pullFor(repository)}
                onDismiss={dismiss}
                onCheckAgain={checkAgain}
                {...openRepository}
              />
            ),
        };
      }

      case 'checking':
        return {
          status:
            outcome.waitingFor === 'documents'
              ? {
                  tone: 'busy',
                  title: t('workflowExecution.close.documentsCheckingTitle'),
                  detail: t('workflowExecution.close.documentsCheckingBody'),
                }
              : {
                  tone: 'busy',
                  title: integration.fetching ?? t('workflowExecution.close.checking'),
                  detail:
                    slow && integration.fetching === undefined
                      ? t('workflowExecution.close.checkingSlow')
                      : undefined,
                },
          footer: (
            <DialogDismiss data-initial-focus="" onClick={dismiss}>
              {t('common.cancel')}
            </DialogDismiss>
          ),
        };
      case 'held': {
        const { uncommitted, reasonKey } = outcome;
        // Agent work is committed at its row; how the others are is then said behind theirs.
        const retries = (uncommitted?.attempts?.length ?? 0) > 0;

        // An explained blocking state, not a failed check: whose files, and how to resolve it.
        return {
          status: attention({
            title: t('workflowExecution.close.uncommitted.title'),
            ...(retries ? {} : { detail: t(reasonKey) }),
          }),
          body: uncommitted ? (
            <UncommittedOwners
              hold={uncommitted}
              specId={specId}
              onRetried={checkAgain}
              {...openRepository}
              {...(outcome.ownersReasonKey ? { ownerLead: t(outcome.ownersReasonKey) } : {})}
              {...(onOpenSpecification
                ? { onOpenSpecification: (id: string) => go(() => onOpenSpecification(id))() }
                : {})}
            />
          ) : undefined,
          footer: checkAgainFooter(),
        };
      }

      case 'cannot-start':
      case 'not-closed': {
        const refused = closeRefusal ?? previewRefusal;
        if (refused?.unfinishedMerge) {
          return {
            status: attention(unprovenMerge(t, refused.unfinishedMerge)),
            footer: footerOf(
              <Button onClick={checkAgain}>{t('workflowExecution.close.tryAgain')}</Button>,
            ),
          };
        }

        // It may have closed all the same: nothing has failed for certain. An answer that was lost, and
        // then looked up, is known.
        if (
          outcome.kind === 'not-closed' &&
          outcome.reasonKey === 'workflowExecution.refusal.outcomeUnknown'
        ) {
          return {
            status: attention({
              title: t('workflowExecution.close.unknown.title'),
              detail: t('workflowExecution.close.unknown.line'),
            }),
            footer: checkAgainFooter(),
          };
        }

        const reason = t(outcome.reasonKey);
        // Failed document commits are a refusal the check made, not a check that failed.
        if (outcome.reasonKey === 'workflowExecution.close.refusal.documentsFailed') {
          const { operations, operationCount = operations?.length ?? 0 } = outcome;

          return {
            status: attention({
              title: t('workflowExecution.close.documentCommitFailed'),
              // The rows lead there.
              ...(operations && onOpenDocuments ? {} : { detail: reason }),
            }),
            body: operations ? (
              <FailedCommitHolds
                operations={operations}
                total={operationCount}
                specId={specId}
                {...(onOpenDocuments
                  ? { onOpenDocuments: (id: string) => go(() => onOpenDocuments(id))() }
                  : {})}
              />
            ) : undefined,
            footer: checkAgainFooter(),
          };
        }

        return {
          status: {
            tone: 'danger',
            title:
              outcome.kind === 'cannot-start'
                ? t('workflowExecution.close.checkFailed')
                : removesOnly
                  ? t('workflowExecution.close.pending.removeFailed')
                  : merging
                    ? t('workflowExecution.close.merge.failed')
                    : t('workflowExecution.close.failed'),
            detail: reason,
            show: t('workflowExecution.close.whatToDo'),
            behind:
              refused &&
              howToResolve(t, refused, {
                specId,
                operationId: closeRefusal && preview.data?.operationId,
              }),
          },
          footer: checkAgainFooter(),
        };
      }

      // Only when the answer of the Close was lost: an answered one leaves the dialog.
      case 'closed':
        return {
          status: { tone: 'success', title: t('workflowExecution.close.closed') },
          footer: (
            <Button data-initial-focus="" onClick={dismiss}>
              {t('workflowExecution.exit.dismiss')}
            </Button>
          ),
        };
      case 'not-integrated':
        return {
          status: <RefusedCloseStatus specId={specId} refusal={outcome.refusal} />,
          footer: (
            <>
              <DialogDismiss data-initial-focus="" onClick={dismiss}>
                {t('common.cancel')}
              </DialogDismiss>
              <RefusedCloseAction
                specId={specId}
                refusal={outcome.refusal}
                title={specTitle}
                onCheckAgain={checkAgain}
              />
            </>
          ),
        };
      case 'going-on': {
        const { closing } = outcome;

        return {
          status: <GoingOn specId={specId} closing={closing} isAccepted />,
          body: <ClosingRefusal refusal={closingCommands.refusal} />,
          footer: footerOf(
            closing.closedAt === undefined ? (
              <ClosingAction
                specId={specId}
                title={specTitle}
                closing={closing}
                commands={closingCommands}
              />
            ) : null,
          ),
        };
      }

      case 'cleanup-pending': {
        const { operation, cleanup } = outcome;
        const left = pendingStatus(t, operation, continued);

        return {
          status: attention({ detail: t('workflowExecution.close.closedLine'), ...left }),
          ...(cleanup.files
            ? {
                body: (
                  <WorktreeFilesChoice
                    files={cleanup.files}
                    choice={choice}
                    changed={continued.filesChanged}
                    disabled={continued.isPending}
                  />
                ),
              }
            : {}),
          footer: <CleanupActions operation={operation} choice={choice} continued={continued} />,
        };
      }

      case 'not-merged': {
        const { repository, reasonKey } = outcome;
        const explained = repository.length > 0 || reasonKey !== undefined;

        const notDone = outcome.merged
          ? t('workflowExecution.close.pending.worktreeLeft')
          : t('workflowExecution.close.notMerged');

        return {
          status:
            repository.length > 0
              ? repositoryStatus(t, repository, notDone, { ...about, archived: true })
              : { title: notDone, detail: reasonKey && t(reasonKey) },
          body:
            repository.length > 0 ? (
              <RepositoryBlockers
                {...about}
                archived
                repository={repository}
                pull={pullFor(repository)}
                onRetried={planMerge}
                {...openRepository}
              />
            ) : undefined,
          footer: explained ? (
            <RepositoryActions
              repository={repository}
              pull={pullFor(repository)}
              onDismiss={dismiss}
              onCheckAgain={planMerge}
              {...openRepository}
            />
          ) : (
            <>
              <DialogDismiss data-initial-focus="" onClick={dismiss}>
                {t('workflowExecution.exit.dismiss')}
              </DialogDismiss>
              <Button onClick={planMerge}>{title}</Button>
            </>
          ),
        };
      }

      case 'unfinished': {
        const { operation } = outcome;
        // A Close whose merge is not proven says so itself, also before it is continued.
        const refusal =
          continued.refusal ??
          [closeRefusal, previewRefusal].find((refused) => refused?.unfinishedMerge);

        return {
          status: attention(pendingStatus(t, operation, continued, refusal)),
          footer: (
            <>
              <DialogDismiss data-initial-focus="" onClick={dismiss}>
                {t('workflowExecution.exit.dismiss')}
              </DialogDismiss>
              <Button
                disabled={continued.isPending}
                aria-busy={continued.isPending || undefined}
                onClick={() => continued.send(operation)}
              >
                {refusal?.unfinishedMerge
                  ? t('workflowExecution.close.tryAgain')
                  : continued.removes && pendingStateOf(operation) === 'worktree-left'
                    ? t('workflowExecution.close.pending.removing')
                    : title}
              </Button>
            </>
          ),
        };
      }

      case 'ready':
      case 'closing': {
        if (starting) {
          return {
            status: <GoingOn specId={specId} closing={starting} isAccepted={false} />,
            // Dismissed now, the dialog could not say that the Close was refused.
            footer: <DialogDismiss disabled>{t('workflowExecution.exit.dismiss')}</DialogDismiss>,
          };
        }

        const closing = outcome.kind === 'closing';
        // Then the worktree is what the status is about, and has no row of its own.
        const removes = removesOnly && !choice.keeps && files?.keepOnly === undefined;
        // A Close through a pull request brings the local branch up to date itself.
        const pull =
          removesOnly || isThroughRequest ? undefined : integration.pullOf(targetOf(outcome.merge));

        return {
          status: isThroughRequest ? (
            <ThroughRequestStatus
              specId={specId}
              branch={targetOf(outcome.merge) || (integrationBranch ?? '')}
              merged={preview.data?.mergedRequest?.reference}
            />
          ) : (
            readyStatus(t, {
              merge: outcome.merge,
              archives: !merging,
              removes: removes ? files : undefined,
            })
          ),
          body: (
            <>
              {/* The discarded work is named by the preview: Close is offered only once it was read. */}
              <ReadyRows
                behind={
                  pull && {
                    branch: targetOf(outcome.merge),
                    pull,
                    disabled: closing,
                    onPulled: checkAgain,
                  }
                }
                openRequest={preview.data?.openChangeRequest}
                abandoned={position?.kind === 'terminal' && position.outcome === 'abandoned'}
                reason={abandonment?.reason}
                documents={documents}
                worktree={removes ? undefined : files}
                keepsWorktree={choice.keeps}
                tasks={merging ? undefined : tasks}
                securedWork={preview.data?.securedWork ?? []}
                onSeeTasks={go(onSeeTasks)}
              />
              {files ? (
                <WorktreeFilesChoice
                  files={files}
                  choice={choice}
                  changed={outcome.kind === 'ready' && outcome.filesChanged}
                  disabled={closing}
                />
              ) : null}
            </>
          ),
          footer: (
            <>
              <DialogDismiss data-initial-focus="" disabled={closing} onClick={dismiss}>
                {t('common.cancel')}
              </DialogDismiss>
              <Button
                aria-busy={closing || undefined}
                disabled={closing || pull?.pending}
                onClick={() =>
                  preview.data &&
                  close.mutate({
                    plan: preview.data,
                    ...(choice.request ? { files: choice.request } : {}),
                  })
                }
              >
                {!closing
                  ? title
                  : removesOnly
                    ? t('workflowExecution.close.pending.removing')
                    : t('workflowExecution.close.submitting')}
              </Button>
            </>
          ),
        };
      }
    }
  })();

  // Only beside what was read from the integration branch.
  const aboutIntegration =
    setAsideWork.length === 0 &&
    starting === undefined &&
    (outcome.kind === 'ready' ||
      outcome.kind === 'closing' ||
      (outcome.kind === 'blocked' && outcome.repository.length > 0));

  return (
    // A request that runs is waited for: its answer is what the dialog is for.
    <Dialog
      open
      onOpenChange={(open) =>
        !open && outcome.kind !== 'closing' && !continued.isPending ? dismiss() : undefined
      }
    >
      <DialogContent
        closeLabel={t('common.close')}
        onOpenAutoFocus={focusInitial}
        data-close-outcome={outcome.kind}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid gap-4">
          {/* Its text is announced, also when it changes by itself: the same element in every state. */}
          <DialogDescription asChild className="text-content-primary">
            <div>{'title' in view.status ? <StatusFact {...view.status} /> : view.status}</div>
          </DialogDescription>
          {/* How old what stops the branch says is comes after it. */}
          {outcome.kind === 'blocked' ? view.body : null}
          {aboutIntegration ? integration.notice : null}
          {outcome.kind === 'blocked' ? null : view.body}
        </DialogBody>
        <DialogFooter>{view.footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The branch that gets the commits of the Close; none without a commit. */
const targetOf = (merge: CloseMerge): string =>
  merge.status === 'integrates'
    ? merge.targetBranch
    : merge.reason === 'primary-checkout'
      ? merge.sourceBranch
      : '';

/** The operation, whatever its state: to close, to finish a Close, or to remove its worktree. */
function titleOf(
  t: TFunction,
  outcome: CloseDialogOutcome,
  { archived, onlyWorktree }: { readonly archived: boolean; readonly onlyWorktree: boolean },
): string {
  if (
    outcome.kind === 'not-merged' ? outcome.merged : onlyWorktree && outcome.kind !== 'unfinished'
  ) {
    return t('workflowExecution.close.pending.remove');
  }

  if (outcome.kind === 'going-on') {
    return t(
      outcome.closing.closedAt === undefined
        ? 'git.next.closing.title'
        : 'workflowExecution.close.closed',
    );
  }

  const left =
    outcome.kind === 'cleanup-pending' || outcome.kind === 'unfinished'
      ? pendingStateOf(outcome.operation)
      : undefined;

  switch (left) {
    case 'worktree-stays':
      return t('workflowExecution.close.files.keep');
    case 'worktree-left':
    case 'worktree-in-use':
      return t('workflowExecution.close.pending.remove');
    case undefined:
      return archived
        ? t('workflowExecution.close.unfinished.finish')
        : t('workflowExecution.close.title');
    default:
      return t('workflowExecution.close.unfinished.finish');
  }
}

/** Whether `part` of the check runs for longer than {@link SLOW_CHECK_MS}. */
function useIsSlow(part: string | undefined): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (part === undefined) {
      return undefined;
    }

    const timer = window.setTimeout(() => setSlow(true), SLOW_CHECK_MS);

    return () => {
      window.clearTimeout(timer);
      setSlow(false);
    };
  }, [part]);

  return slow;
}
