import { useEffect, useEffectEvent, useState } from 'react';
import type {
  BranchUpdatePreview,
  ContinueReadiness,
  TakenBackChoice,
} from '@nevo/specflow-contracts/specs';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { newId } from '../../../shared/ids/newId';
import {
  branchUpdateKeys,
  readCheckoutAgain,
  useAwaitedRead,
  useCheckoutGitState,
} from '../read-model';
import { branchUpdateRefusal, branchUpdateRefusalText, type BranchUpdateAbortReport } from './api';
import type { OutdatedPreview, OutsideChange, StartPointConsent } from './BranchUpdateDialogs';
import { editedPaths, refusedView } from './branchUpdateView';
import {
  TRANSIENT_STAGES,
  useBranchUpdateCommands,
  useBranchUpdateProgress,
  useBranchUpdateStatus,
} from './queries';
import type { ResolverSessionOption } from './ResolveWithAgentDialog';
import { sourceName, targetName } from './source';
import type {
  BranchUpdateEnded,
  BranchUpdateView,
  CheckoutLinks,
  MergeActions,
} from './statusView';
import { useEndedUpdate } from './useEndedUpdate';
import { useMergeReview } from './useMergeReview';
import { useUpdateResolver } from './useUpdateResolver';

interface Refusal {
  readonly text: string;
  /** The merge is not the reviewed one any more, and the Engine names no file of it. */
  readonly isOldReview: boolean;
}

/** Refusals of Continue that say only that the merge changed since the page read it. */
const OUTDATED_REASONS: ReadonlySet<string> = new Set([
  'turn-running',
  'markers-remaining',
  'choice-required',
  'outside-changes',
  'index-changed',
]);

export type UpdateDialog = 'preview' | 'start-point' | 'resolve' | 'abort' | 'stop-and-abort';

/** What an open dialog of the update needs beyond the preview itself. */
export interface UpdateDialogState {
  readonly dialog: UpdateDialog | undefined;
  readonly specId: string;
  readonly preview: BranchUpdatePreview | undefined;
  readonly conflicts: number;
  readonly sessions: readonly ResolverSessionOption[];
  readonly resolverSession: string | undefined;
  readonly outdated: OutdatedPreview;
  /** The branch is read again: the dialog asks about it as it is now. */
  readonly isReading: boolean;
  readonly isUpdating: boolean;
  readonly isStartingAgent: boolean;
  readonly isAborting: boolean;
  readonly resolveRefusal: string | undefined;
  /** What Abort discards. */
  readonly discarded: {
    readonly resolved: readonly string[];
    readonly outside: readonly OutsideChange[];
    readonly isKnown: boolean;
  };
  readonly onClose: () => void;
  readonly onRefresh: () => void;
  readonly onUpdate: (choice: {
    readonly consent?: StartPointConsent;
    readonly takenBack?: TakenBackChoice;
  }) => void;
  readonly onStartAgent: (
    input: Omit<
      Parameters<ReturnType<typeof useBranchUpdateCommands>['resolver']['mutate']>[0],
      'operationId' | 'requestId'
    >,
  ) => void;
  readonly onAbort: () => void;
  readonly onStopAndAbort: () => void;
}

export interface BranchUpdate {
  /** An update that is open, or why there can be none; absent while the branch only stands behind. */
  readonly view: BranchUpdateView | undefined;
  /** What is merged: `origin/main`. */
  readonly integration: string;
  /** The same as the page's sentences say it: `main`. */
  readonly target: string;
  /** The request of this page waits for its answer. */
  readonly isRunning: boolean;
  readonly stage: string | undefined;
  readonly isReadOnly: boolean;
  readonly ended: BranchUpdateEnded | undefined;
  /** The owner has read it. */
  readonly onEndedRead: () => void;
  readonly refusal: string | undefined;
  /** What the owner's review of the merge confirms, once it is read for the last choice. */
  readonly confirmed: ContinueReadiness | undefined;
  readonly actions: MergeActions & CheckoutLinks;
  readonly onUpdate: () => void;
  /** Offered where the branch began from commits the integration branch has by now. */
  readonly onStartPoint: (() => void) | undefined;
  readonly dialogs: UpdateDialogState;
}

/**
 * The branch update of a Specification (#264): asking for it, following it, solving its conflicts and
 * how it ended. Every command invalidates what it changed; the status is read again on focus and
 * polled only while the update or its agent is active.
 */
export function useBranchUpdate(
  specId: string,
  {
    sessions,
    links,
    canStillFindMore,
    onAsk,
    onDialogChange,
    updateRequested,
    onUpdateAnswered,
  }: {
    /** This Specification's Sessions: the ones Resolve with agent may continue in. */
    readonly sessions: readonly ResolverSessionOption[];
    readonly links: Omit<CheckoutLinks, 'gitOperation'>;
    /** The page's own fetch runs: a branch that is up to date may be behind after it. */
    readonly canStillFindMore: boolean;
    /** The owner is about to confirm an update: the branch it merges is fetched first. */
    readonly onAsk: () => void;
    /** Nothing is fetched on its own under an open dialog. */
    readonly onDialogChange: (isOpen: boolean) => void;
    /** Another page asked for the update: its dialog opens once the branch is read and behind. */
    readonly updateRequested: boolean;
    /** That request was answered, with the dialog or because there is nothing to update. */
    readonly onUpdateAnswered: () => void;
  },
): BranchUpdate {
  const { t } = useTranslation();
  const client = useQueryClient();
  const status = useBranchUpdateStatus(specId);
  // What is shown is older than this page's last operation: no action starts from it.
  const awaited = useAwaitedRead(specId, branchUpdateKeys.status(specId));
  const isWaiting = awaited?.holds === true;
  // It is about the update that ended, or the branch before it.
  const isReplaced = awaited?.after.includes('update') === true;
  const gitOperation = useCheckoutGitState(specId).state?.operation;
  const commands = useBranchUpdateCommands(specId);
  const [dialog, showDialog] = useState<UpdateDialog | undefined>(undefined);
  // One id per update the owner confirms: a retry of the same confirmation replays it.
  const [updateId, setUpdateId] = useState<string | undefined>(undefined);
  const [isStale, setStale] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | undefined>(undefined);
  const [resolveRefusal, setResolveRefusal] = useState<string | undefined>(undefined);
  const [isChecking, setChecking] = useState(false);
  // The record a Check again left in recovery: its answer is said until the record moves.
  const [stillFor, setStillFor] = useState<string | undefined>(undefined);
  const [abortDetails, setAbortDetails] = useState<
    { readonly resolved: readonly string[]; readonly outside: readonly OutsideChange[] } | undefined
  >(undefined);

  const { data } = status;
  const opened = data?.kind === 'operation' ? data : undefined;
  const operation = opened?.operation;
  const operationId = operation?.operationId;
  const preview = data?.kind === 'preview' ? data.preview : undefined;
  const isMerging = operation?.stage === 'conflicts' && opened?.observed === undefined;
  const review = useMergeReview(specId, isMerging ? operationId : undefined, opened?.readiness);
  const { readiness, choice } = review;
  const resolver = useUpdateResolver(specId, {
    operation,
    isMerging,
    readiness: opened?.readiness,
    sessions,
    readAgain: () => status.refetch(),
  });
  const ended = useEndedUpdate({
    operationId,
    fingerprint: preview?.fingerprint,
    isAwaited: awaited !== undefined,
  });
  const source = operation?.integration ?? preview?.integration;
  const integration = source ? sourceName(source) : '';
  const target = source ? targetName(source) : '';
  const isRunning = commands.update.isPending;
  const stage = useBranchUpdateProgress(
    specId,
    isRunning ? commands.update.variables?.operationId : undefined,
    isRunning,
  );

  const setDialog = (next: UpdateDialog | undefined) => {
    showDialog(next);
    onDialogChange(next !== undefined);
  };

  const openDialog = (next: UpdateDialog) => {
    setRefusal(undefined);
    setResolveRefusal(undefined);
    if (next === 'preview' || next === 'start-point') {
      setUpdateId(newId());
      setStale(false);
      onAsk();
    }

    setDialog(next);
  };

  const refusalOf = (error: unknown) =>
    branchUpdateRefusalText(error, t) ?? t('git.branchUpdate.requestFailed');
  const refuse = (error: unknown, isOldReview = false) =>
    setRefusal({ text: refusalOf(error), isOldReview });

  // What an open dialog asked about is gone with an update that another window started, and once
  // nothing is left to update. While this page's own runs, its dialog stays until that answers.
  const isNothingToUpdate = preview?.relation?.upToDate === true && !isRunning && !awaited;
  const closeDialog = useEffectEvent((found: string | undefined) => {
    if (dialog !== undefined && found !== updateId) {
      setDialog(undefined);
    }
  });
  useEffect(() => {
    if (operationId !== undefined || isNothingToUpdate) {
      closeDialog(operationId);
    }
  }, [operationId, isNothingToUpdate]);

  // What else stands in the way (a blocker, no permission, an open update) the page says itself.
  const isBehind = (preview?.relation?.behind ?? 0) > 0;
  const answer =
    !updateRequested || data === undefined || awaited
      ? undefined
      : isBehind && preview?.blockers.length === 0 && data.canUpdate !== false
        ? 'open'
        : preview?.relation && !isBehind && canStillFindMore
          ? undefined
          : 'nothing';
  const answerRequest = useEffectEvent((found: 'open' | 'nothing') => {
    onUpdateAnswered();
    if (found === 'open') {
      openDialog('preview');
    }
  });
  useEffect(() => {
    if (answer) {
      answerRequest(answer);
    }
  }, [answer]);

  function viewOf(): BranchUpdateView | undefined {
    if (isReplaced || data === undefined) {
      return undefined;
    }

    if (preview) {
      return refusedView(preview);
    }

    if (!operation) {
      return undefined;
    }

    if (TRANSIENT_STAGES.has(operation.stage)) {
      return { kind: 'working', stage: operation.stage };
    }

    if (!isMerging) {
      const observed = opened?.observed;

      return {
        kind: 'recovery',
        operationId: operation.operationId,
        checking: isChecking || isWaiting,
        observed:
          observed === 'concluded-outside' || observed === 'aborted-outside' ? observed : undefined,
        stillUnresolved: stillFor === operation.updatedAt,
      };
    }

    return {
      kind: 'merge',
      operationId: operation.operationId,
      readiness,
      resolver: resolver.view,
      stop: resolver.stop,
      stoppedByOwner: resolver.isStoppedByOwner,
      agentStopped: resolver.agentStopped,
      included: new Set(choice.include),
      accepted: new Set(choice.accept),
      rechecking: review.isRechecking,
      isUnread: review.isUnread,
      reviewed: review.reviewed,
      changed: review.changed,
      isFinishing: commands.continue.isPending,
      busy: commands.abort.isPending || commands.stopAndAbort.isPending || isWaiting,
    };
  }

  const closeAbort = () => {
    setDialog(undefined);
    setAbortDetails(undefined);
  };

  const onAborted = (report: BranchUpdateAbortReport) => {
    closeAbort();
    resolver.forget();
    ended.end({ kind: 'aborted', report }, operationId);
  };

  const onAbortRefused = (error: unknown) => {
    const body = branchUpdateRefusal(error);
    if (body?.reason === 'confirmation-required') {
      // Changed since the dialog read it: show the Engine's lists; the next confirm covers them.
      setAbortDetails({ resolved: body.resolved ?? [], outside: body.outside ?? [] });

      return;
    }

    closeAbort();
    refuse(error);
  };

  // What Abort discards: the Engine's own lists after a `confirmation-required` refusal, else what the
  // status says, whatever was chosen since (the Engine asks for a confirmation on edited conflicts or any outside change).
  const discarded = {
    resolved: abortDetails?.resolved ?? editedPaths(opened?.readiness),
    outside: abortDetails?.outside ?? opened?.readiness?.outsideChanges ?? [],
    isKnown: opened?.readiness !== undefined || abortDetails !== undefined,
  };
  const outdated = isStale ? 'changed' : awaited?.state === 'failed' ? 'unread' : undefined;

  return {
    view: viewOf(),
    integration,
    target,
    isRunning,
    stage,
    isReadOnly: data?.canUpdate === false,
    ended: isReplaced || !operation ? ended.how : undefined,
    onEndedRead: ended.forget,
    // The files that the next read finds changed say it better.
    refusal: refusal?.isOldReview && review.changed ? undefined : refusal?.text,
    confirmed: review.isRechecking ? undefined : readiness,
    actions: {
      ...links,
      gitOperation,
      onResolveWithAgent: () => openDialog('resolve'),
      onContinue: () => {
        const { confirmation: reviewed } = review;
        if (!operationId || !readiness || review.isRechecking || !reviewed) {
          return;
        }

        setRefusal(undefined);
        commands.continue.mutate(
          {
            operationId,
            reviewFingerprint: readiness.reviewFingerprint,
            include: choice.include,
            acceptedAsIs: choice.accept,
            reviewed,
          },
          {
            onSuccess: (result) => {
              if (result.stage === 'completed') {
                ended.end({ kind: 'completed', target }, operationId);
              }
            },
            onError: (error) => {
              const { reason, paths } = branchUpdateRefusal(error) ?? {};
              // What is there is not what the page showed: it is read again after every answer, and
              // the page then says itself what is left to do.
              const isOldReview = reason === 'review-stale';
              if (isOldReview && paths && paths.length > 0) {
                review.onRefused(paths);
              } else if (reason === undefined || !OUTDATED_REASONS.has(reason)) {
                refuse(error, isOldReview);
              }
            },
          },
        );
      },
      onAbort: () => openDialog('abort'),
      onStopAgent: resolver.onStop,
      onStopAndAbort: () => openDialog('stop-and-abort'),
      onCheckAgain: () => {
        if (!operationId) {
          return;
        }

        setChecking(true);
        setRefusal(undefined);
        commands.recover.mutate(
          { operationId },
          {
            onSuccess: (result) =>
              setStillFor(result.stage === 'recovery-required' ? result.updatedAt : undefined),
            onError: (error) => refuse(error),
            onSettled: () => setChecking(false),
          },
        );
      },
      onInclude: review.onInclude,
      onAccept: review.onAccept,
      onReview: review.onReview,
      onUndoReview: review.onUndoReview,
      onReadAgain: () => {
        void status.refetch();
        review.readAgain();
      },
    },
    onUpdate: () => openDialog('preview'),
    onStartPoint:
      preview?.startPoint?.status === 'available' && data?.canUpdate !== false
        ? () => openDialog('start-point')
        : undefined,
    dialogs: {
      dialog,
      specId,
      preview,
      conflicts: operation?.conflicts.length ?? 0,
      sessions,
      resolverSession: resolver.sessionId,
      outdated,
      isReading: awaited !== undefined && !outdated,
      isUpdating: isRunning,
      isStartingAgent: commands.resolver.isPending,
      isAborting: commands.abort.isPending || commands.stopAndAbort.isPending,
      resolveRefusal,
      discarded,
      onClose: closeAbort,
      onRefresh: () => {
        setStale(false);
        setUpdateId(newId());
        // The read after the refusal is the one it asks for.
        if (awaited?.state !== 'reading') {
          void (awaited ? readCheckoutAgain(client, specId) : status.refetch());
        }
      },
      onUpdate: ({ consent, takenBack }) => {
        if (!preview) {
          return;
        }

        const consequences =
          (takenBack === 'remove' ? preview.merged?.takenBack?.remove.consequences : undefined) ??
          preview.consequences;
        commands.update.mutate(
          {
            operationId: updateId ?? newId(),
            base: consent ? 'start-point' : 'git',
            // The preview the owner confirmed; for the start point, the one it was asserted for.
            previewFingerprint: consent?.previewFingerprint ?? preview.fingerprint,
            ...(consent || consequences.some(({ requiresConfirmation }) => requiresConfirmation)
              ? { confirmConsequences: true }
              : {}),
            ...(consent ? { confirmStartPointIntegrated: consent.startCommit } : {}),
            ...(takenBack ? { takenBack } : {}),
          },
          {
            onSuccess: (result) => {
              setDialog(undefined);
              ended.forget();
              resolver.forget();
              if (result.kind === 'operation' && result.operation.stage === 'completed') {
                ended.end({ kind: 'completed', target }, result.operation.operationId);
              }
            },
            onError: (error) => {
              if (branchUpdateRefusal(error)?.code === 'BRANCH_UPDATE_STALE') {
                setStale(true);

                return;
              }

              setDialog(undefined);
              refuse(error);
            },
          },
        );
      },
      onStartAgent: (input) => {
        if (!operationId) {
          return;
        }

        commands.resolver.mutate(
          { operationId, requestId: newId(), ...input },
          {
            onSuccess: () => {
              setDialog(undefined);
              resolver.forget();
            },
            onError: (error) => setResolveRefusal(refusalOf(error)),
          },
        );
      },
      onAbort: () => {
        if (operationId) {
          const isDestructive =
            abortDetails !== undefined ||
            discarded.resolved.length > 0 ||
            discarded.outside.length > 0;
          commands.abort.mutate(
            { operationId, confirmDestructive: isDestructive },
            { onSuccess: onAborted, onError: onAbortRefused },
          );
        }
      },
      onStopAndAbort: () => {
        if (operationId) {
          commands.stopAndAbort.mutate(
            // The agent keeps editing until it stops: what it discards is confirmed as a whole.
            { operationId, requestId: newId(), confirmDestructive: true },
            { onSuccess: onAborted, onError: onAbortRefused },
          );
        }
      },
    },
  };
}
