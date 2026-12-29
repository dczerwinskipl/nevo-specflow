import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  BranchUpdatePreview,
  BranchUpdateStatusView,
  ContinueReadiness,
  TakenBackChoice,
} from '@nevo/specflow-contracts/specs';
import { InlineNote } from '@nevo/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../app/useAppServices';
import { agentDisplayName, agentNameParts } from '../../../shared/agents/agentDisplayName';
import { TextAction } from '../../../shared/actions';
import { newId } from '../../../shared/ids/newId';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { outcomeCause } from '../../sessions';
import { useAgentCatalogue } from '../../sessions';
import {
  branchUpdateKeys,
  readCheckoutAgain,
  useAwaitedRead,
  useCheckoutGitState,
  useUnreadBranch,
} from '../read-model';
import { branchUpdateRefusal, branchUpdateRefusalText, type BranchUpdateAbortReport } from './api';
import { shortSha } from '../changes/identity/identity';
import { BlockerLines } from './BlockerLines';
import { BranchStatus, type BranchComparisons } from './BranchStatus';
import type { OpenBranchCommitChanges } from './CommitHistory';
import { EndedNote } from './StatusResults';
import type {
  BranchUpdateEnded,
  BranchStatusActions,
  BranchStatusRemote,
  BranchStatusView,
  ConflictFile,
  MergeView,
} from './statusView';
import {
  AbortConsequences,
  BranchUpdatePreviewDialog,
  ConfirmDialog,
  StartPointDialog,
  type OutsideChange,
  type StartPointConsent,
} from './BranchUpdateDialogs';
import {
  TRANSIENT_STAGES,
  useBranchUpdateCommands,
  useBranchUpdateProgress,
  useBranchUpdateStatus,
  useContinueReadiness,
  useIncomingCommits,
} from './queries';
import { sourceName } from './source';
import { ResolveWithAgentDialog, type ResolverSessionOption } from './ResolveWithAgentDialog';
import { UpdateProgress } from './UpdateProgress';

type Dialog = 'preview' | 'start-point' | 'resolve' | 'abort' | 'stop-and-abort';
type Operation = Extract<BranchUpdateStatusView, { kind: 'operation' }>['operation'];

/** How long Stop agent waits for the Turn to end before it says it could not confirm the stop. */
const STOP_CONFIRM_MS = 30_000;

/**
 * The files as the Engine's readiness reads them (`resolution`, one rule for every client). Before
 * the readiness is read, nothing is shown resolved.
 */
function conflictFiles(
  operation: Operation,
  readiness: ContinueReadiness | undefined,
): ConflictFile[] {
  const read = new Map(readiness?.conflicts.map((entry) => [entry.path, entry]));

  return operation.conflicts.map((conflict) => {
    const state = read.get(conflict.path);

    return {
      path: conflict.path,
      kind: conflict.kind,
      from: conflict.from,
      state: state?.resolution ?? (conflict.kind === 'content' ? 'open' : 'choice-required'),
      present: state?.present ?? true,
    };
  });
}

/** The edits Abort discards: conflicted files changed since the merge stopped. */
function editedPaths(readiness: ContinueReadiness | undefined): string[] {
  return (readiness?.conflicts ?? []).filter((file) => file.edited).map((file) => file.path);
}

function previewView(preview: BranchUpdatePreview, waiting: boolean): BranchStatusView {
  const missing = preview.blockers.find((blocker) => blocker.kind === 'integration-target-missing');
  if (missing) {
    const candidates =
      missing.repository?.kind === 'integration-target-missing'
        ? missing.repository.candidates.map((candidate) => candidate.branch)
        : [];

    return { kind: 'refused', reason: 'not-configured', candidates };
  }

  if (preview.blockers.some((blocker) => blocker.kind === 'integration-branch-not-found')) {
    return { kind: 'refused', reason: 'missing-ref' };
  }

  if (!preview.relation || preview.relation.behind === 0) {
    return { kind: 'up-to-date' };
  }

  return {
    kind: 'behind',
    bothSides: preview.relation.bothSides.count,
    held: preview,
    startPoint: preview.startPoint?.status === 'available',
    waiting,
  };
}

/**
 * The branch's two comparisons with its integration branch (#428 B4, D7), each pinned to the
 * preview's commits when the owner chooses it: the branch's changes (merge base → the branch's
 * HEAD) when it is ahead, the incoming changes (merge base → the integration branch's HEAD) when it
 * is behind. Two separate diffs from one base, never one; none without a merge base.
 */
export function branchComparisons(
  preview: BranchUpdatePreview,
  open: OpenBranchCommitChanges,
): BranchComparisons | undefined {
  const base = preview.relation?.mergeBase;
  const integration = preview.integration;
  if (base === undefined || preview.relation === undefined || integration === undefined) {
    return undefined;
  }

  const compare = (direction: 'branch' | 'incoming', head: string, headRef: string) => () =>
    open({
      source: { kind: 'range', specId: preview.specId, base, head },
      identity: { kind: 'range', direction, headRef, integration: sourceName(integration) },
    });
  const { head, branch } = preview;

  return {
    ...(preview.relation.ahead > 0 && head !== undefined
      ? { onViewBranchChanges: compare('branch', head, branch ?? shortSha(head)) }
      : {}),
    ...(preview.relation.behind > 0 && integration.commit !== undefined
      ? { onViewIncomingChanges: compare('incoming', integration.commit, sourceName(integration)) }
      : {}),
  };
}

/** What the project's Git remote adds to the branch update (`../remote`); absent: no remote. */
export interface BranchUpdateRemote extends BranchStatusRemote {
  /** The owner reviews an update: the branch it merges is fetched first. */
  readonly onReview: () => void;
  /** That fetch, while it runs ("Fetching from origin…"): the update waits for it. */
  readonly refreshing?: string | undefined;
  /** The screen's own fetch runs: a branch that is up to date may be behind after it. */
  readonly fetchingOnOpen: boolean;
  /** Why that fetch failed, said above what a dialog asks. */
  readonly fetchNotice?: ReactNode;
  /** A dialog opened or closed: nothing is fetched on its own under an open one. */
  readonly onDialogChange: (open: boolean) => void;
  /** The branch and its own upstream have diverged: Pull and merge comes first. */
  readonly diverged: boolean;
}

/**
 * The Branch status section of the Repository screen (#264): the preview with Update branch, the
 * open update with its resolution, review and conclusion, and how it just ended. Reads follow the
 * TanStack conventions of the app: every command invalidates what it changed, the status is read
 * again on focus and polled only while the update or its agent is active.
 */
export function BranchUpdatePanel({
  heading,
  specId,
  sessions,
  onOpenSession,
  onViewChanges,
  onOpenDocuments,
  onOpenComparison,
  remote,
  updateRequested = false,
  onUpdateAnswered,
}: {
  /** The section's heading: Update branch is centred beside it and the lines under it. */
  readonly heading?: ReactNode;
  readonly specId: string;
  /** This Specification's Sessions: the ones Resolve with agent may continue in. */
  readonly sessions: readonly ResolverSessionOption[];
  readonly onOpenSession: (sessionId: string) => void;
  /** Absent where the Changes page is not available (no repository projection). */
  readonly onViewChanges?: (() => void) | undefined;
  readonly onOpenDocuments: () => void;
  /**
   * Opens the Changes viewer on a comparison of the branch with its integration branch (#428 B4),
   * where the screen hosts the viewer; absent: no comparison offered.
   */
  readonly onOpenComparison?: OpenBranchCommitChanges | undefined;
  readonly remote?: BranchUpdateRemote | undefined;
  /** Another page asked for Update branch: its dialog opens once the branch is read and behind. */
  readonly updateRequested?: boolean;
  /** That request was answered, with the dialog or because there is nothing to update. */
  readonly onUpdateAnswered?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const { managedSessionsApi } = useAppServices();
  const queryClient = useQueryClient();
  const catalogue = useAgentCatalogue(specId);
  const status = useBranchUpdateStatus(specId);
  // What is shown is older than this page's last operation: no action starts from it.
  const awaited = useAwaitedRead(specId, branchUpdateKeys.status(specId));
  const waiting = awaited?.holds === true;
  // It is about the update that ended, or the branch before it.
  const replaced = awaited?.after.includes('update') === true;
  const isUnreadAfter = useUnreadBranch(specId);
  const gitOperation = useCheckoutGitState(specId).state?.operation;
  const commands = useBranchUpdateCommands(specId);
  const [dialog, showDialog] = useState<Dialog | undefined>(undefined);
  const setDialog = (next: Dialog | undefined) => {
    showDialog(next);
    remote?.onDialogChange(next !== undefined);
  };

  const [stale, setStale] = useState(false);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const [resolveRefusal, setResolveRefusal] = useState<string | undefined>(undefined);
  const [incomingOpen, setIncomingOpen] = useState(false);
  const [local, setLocal] = useState<string | undefined>(undefined);
  const [included, setIncluded] = useState<ReadonlySet<string>>(new Set());
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  const [reviewedFor, setReviewedFor] = useState<string | undefined>(undefined);
  const [stop, setStop] = useState<'stopping' | 'failed' | undefined>(undefined);
  const [stoppedFor, setStoppedFor] = useState<string | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  // The record a Check again left in recovery: its answer is said until the record moves.
  const [stillFor, setStillFor] = useState<string | undefined>(undefined);
  const [abortDetails, setAbortDetails] = useState<
    { readonly resolved: readonly string[]; readonly outside: readonly OutsideChange[] } | undefined
  >(undefined);
  const [ended, setEnded] = useState<BranchUpdateEnded | undefined>(undefined);
  // One id per update the owner confirms: a retry of the same confirmation replays it.
  const updateId = useRef<string | undefined>(undefined);
  // The counts of the last preview read here: an open update has no preview of its own, and a
  // screen opened during one shows none rather than invented zeros.
  const lastRelation = useRef<{
    counts?: { readonly ahead: number; readonly behind: number };
    integration?: BranchUpdatePreview['integration'];
  }>({});

  const data = status.data;
  const operation = data?.kind === 'operation' ? data.operation : undefined;
  const preview = data?.kind === 'preview' ? data.preview : undefined;
  const merging =
    operation !== undefined &&
    data?.kind === 'operation' &&
    operation.stage === 'conflicts' &&
    data.observed === undefined;
  const statusReadiness = data?.kind === 'operation' ? data.readiness : undefined;
  // Only what the Engine can still take: a file staged since (in the editor, by the agent, by a
  // refused Continue) needs no acceptance, and an outside change undone needs no inclusion. A
  // choice naming one would refuse Continue for good.
  const acceptableKey = JSON.stringify(
    (statusReadiness?.conflicts ?? [])
      .filter((entry) => entry.resolution === 'choice-required' || entry.resolution === 'accepted')
      .map((entry) => entry.path),
  );
  const includableKey = JSON.stringify(
    (statusReadiness?.outsideChanges ?? []).map((entry) => entry.path),
  );
  const choice = useMemo(() => {
    const acceptable = new Set(JSON.parse(acceptableKey) as string[]);
    const includable = new Set(JSON.parse(includableKey) as string[]);

    return {
      include: [...included].filter((path) => includable.has(path)).sort(),
      accept: [...accepted].filter((path) => acceptable.has(path)).sort(),
    };
  }, [included, accepted, acceptableKey, includableKey]);
  const chosen = choice.include.length > 0 || choice.accept.length > 0;
  const readinessQuery = useContinueReadiness(
    specId,
    merging ? operation.operationId : undefined,
    choice,
    statusReadiness?.reviewFingerprint,
  );
  const readiness = chosen ? readinessQuery.data : statusReadiness;
  // The readiness shown predates the owner's last choice or the last status: Continue waits.
  const rechecking = chosen && readinessQuery.isPlaceholderData;
  const incoming = useIncomingCommits(specId, incomingOpen);

  if (preview?.relation) {
    lastRelation.current = {
      counts: { ahead: preview.relation.ahead, behind: preview.relation.behind },
      integration: preview.integration,
    };
  } else if (preview?.integration) {
    lastRelation.current = {
      ...lastRelation.current,
      integration: preview.integration,
    };
  }

  const source =
    (replaced ? lastRelation.current.integration : undefined) ??
    operation?.integration ??
    lastRelation.current.integration;
  const integration = source ? sourceName(source) : '';
  // The Update branch request in flight, followed through the status until it answers.
  const updating = commands.update.isPending ? commands.update.variables?.operationId : undefined;
  const updateStage = useBranchUpdateProgress(specId, updating, updating !== undefined);
  const progress = <UpdateProgress stage={updateStage} integration={integration} />;

  // The note on how the last update ended belongs to the preview read after it: a new
  // update, or a branch that changed since (another update, a commit), clears it.
  const endedFor = useRef<string | undefined>(undefined);
  const endedOperation = useRef<string | undefined>(undefined);
  const previewFingerprint = preview?.fingerprint;
  const end = (how: BranchUpdateEnded, ofOperation: string | undefined) => {
    endedFor.current = undefined;
    endedOperation.current = ofOperation;
    setEnded(how);
  };

  useEffect(() => {
    if (ended === undefined || awaited) {
      return;
    }

    if (operation !== undefined && operation.operationId !== endedOperation.current) {
      setEnded(undefined);
    } else if (previewFingerprint !== undefined) {
      endedFor.current ??= previewFingerprint;
      if (endedFor.current !== previewFingerprint) {
        setEnded(undefined);
      }
    }
  }, [ended, awaited, operation, previewFingerprint]);

  const turnEnded = readiness !== undefined && !readiness.turnRunning;
  // Stop agent: confirmed once the Turn no longer runs, reported as unconfirmed after a while.
  useEffect(() => {
    if (stop === undefined) {
      return undefined;
    }

    if (turnEnded) {
      setStop(undefined);
      setStoppedFor(operation?.operationId);

      return undefined;
    }

    if (stop === 'failed') {
      return undefined;
    }

    // Counted from the request, not from each read of the status that still shows the Turn.
    const timer = setTimeout(() => setStop('failed'), STOP_CONFIRM_MS);

    return () => clearTimeout(timer);
  }, [stop, turnEnded, operation?.operationId]);

  const fail = (error: unknown) => {
    setRefusal(branchUpdateRefusalText(error, t) ?? t('git.branchUpdate.requestFailed'));
  };

  const operationId = operation?.operationId;
  const resolver = operation?.resolvers.at(-1);
  const resolverAgent = resolver?.agents.at(-1);
  const resolverView = resolver
    ? {
        sessionId: resolver.sessionId,
        sessionTitle:
          sessions.find((session) => session.id === resolver.sessionId)?.title ??
          resolver.sessionId.slice(0, 8),
        agent: resolverAgent
          ? agentDisplayName({
              provider: resolverAgent.provider,
              model: resolverAgent.model,
              catalogue,
            })
          : undefined,
      }
    : undefined;

  // How the resolver's last Turn on this update ended (the Turn recorded at its admission), from
  // its Session: read once the Turn no longer runs. A later Turn of the Session is not this one.
  const resolverSessionId = resolver?.sessionId;
  const resolverTurnId = resolver?.turnId;
  const resolverEnded = useQuery({
    queryKey: [
      'git',
      'branch-update',
      specId,
      'resolver-outcome',
      resolverSessionId ?? '',
      resolverTurnId ?? '',
      readiness?.reviewFingerprint ?? '',
    ],
    queryFn: ({ signal }) => managedSessionsApi.snapshot(resolverSessionId!, signal),
    enabled:
      merging &&
      resolverSessionId !== undefined &&
      resolverTurnId !== undefined &&
      readiness !== undefined &&
      !readiness.turnRunning &&
      stoppedFor !== operationId,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const lastOutcome = resolverEnded.data?.entries
    .filter((entry) => entry.kind === 'outcome' && entry.turnId === resolverTurnId)
    .at(-1);
  const endedHow = lastOutcome?.text.text;
  const stoppedProvider = resolverAgent
    ? agentNameParts({ provider: resolverAgent.provider, catalogue }).provider
    : undefined;
  const agentStopped =
    endedHow === 'failed' || endedHow === 'interrupted'
      ? outcomeCause(endedHow, lastOutcome?.error, [], t, {
          locale: i18n.language,
          now,
          ...(stoppedProvider ? { provider: stoppedProvider } : {}),
        })
      : undefined;

  let view: BranchStatusView;
  if (status.isPending || data === undefined) {
    view = { kind: 'loading' };
  } else if (replaced) {
    view = { kind: 'read-again' };
  } else if (preview) {
    view = previewView(preview, waiting);
  } else if (operation && TRANSIENT_STAGES.has(operation.stage)) {
    view = { kind: 'working' };
  } else if (operation && merging) {
    const files = conflictFiles(operation, readiness);
    const ownLocal = local === operation.operationId;
    // Resolved files are read from the checkout: a reload, which forgets the choice of Resolve
    // locally, does not hide Continue. A file without markers that nobody changed is not one
    // resolved here: with nothing resolved yet the owner chooses how first.
    const anyResolved =
      readiness?.conflicts.some(
        ({ edited, resolution }) =>
          edited && (resolution === 'resolved' || resolution === 'accepted'),
      ) === true ||
      (ownLocal && files.every((file) => file.state !== 'open'));
    const turnRunning = readiness?.turnRunning === true;
    const mode: MergeView['mode'] =
      turnRunning || stop !== undefined
        ? 'resolving'
        : operation.resolvers.length > 0 ||
            readiness?.rerereResolved !== undefined ||
            files.length === 0 ||
            anyResolved
          ? 'review'
          : 'conflicts';
    view = {
      kind: 'merge',
      operationId: operation.operationId,
      conflicts: files,
      readiness,
      mode,
      resolver: resolverView,
      stop,
      stoppedByOwner: stoppedFor === operation.operationId,
      agentStopped,
      local: ownLocal,
      included: new Set(choice.include),
      accepted: new Set(choice.accept),
      rechecking,
      reviewed: readiness !== undefined && reviewedFor === readiness.reviewFingerprint,
      busy: commands.abort.isPending || commands.continue.isPending || waiting,
    };
  } else if (operation) {
    const observed = data?.kind === 'operation' ? data.observed : undefined;
    view = {
      kind: 'recovery',
      operationId: operation.operationId,
      checking: checking || waiting,
      observed:
        observed === 'concluded-outside' || observed === 'aborted-outside' ? observed : undefined,
      stillUnresolved: stillFor === operation.updatedAt,
    };
  } else {
    view = { kind: 'loading' };
  }

  const openDialog = (next: Dialog) => {
    setRefusal(undefined);
    setResolveRefusal(undefined);
    if (next === 'preview' || next === 'start-point') {
      updateId.current = newId();
      setStale(false);
      remote?.onReview();
    }

    setDialog(next);
  };

  // What an open dialog asked about is gone with an update that another window started, and once
  // nothing is left to update. While this page's own runs, its dialog stays until that answers.
  const nothingToUpdate =
    preview?.relation?.upToDate === true && !commands.update.isPending && !awaited;
  const closeDialog = useEffectEvent((found: string | undefined) => {
    if (dialog !== undefined && found !== updateId.current) {
      setDialog(undefined);
    }
  });
  useEffect(() => {
    if (operationId !== undefined || nothingToUpdate) {
      closeDialog(operationId);
    }
  }, [operationId, nothingToUpdate]);

  // What else stands in the way (a blocker, no permission, an open update) the section says itself.
  const answer =
    !updateRequested || view.kind === 'loading' || awaited
      ? undefined
      : view.kind === 'behind' && view.held.blockers.length === 0 && data?.canUpdate !== false
        ? 'open'
        : view.kind === 'up-to-date' && (remote === undefined || remote.fetchingOnOpen)
          ? undefined
          : 'nothing';
  const answerRequest = useEffectEvent((found: 'open' | 'nothing') => {
    onUpdateAnswered?.();
    if (found === 'open') {
      openDialog('preview');
    }
  });
  useEffect(() => {
    if (answer) {
      answerRequest(answer);
    }
  }, [answer]);

  const update = (
    base: 'git' | 'start-point',
    { consent, takenBack }: { consent?: StartPointConsent; takenBack?: TakenBackChoice } = {},
  ) => {
    if (!preview || (base === 'start-point' && consent === undefined)) {
      return;
    }

    const consequences =
      (takenBack === 'remove' ? preview.merged?.takenBack?.remove.consequences : undefined) ??
      preview.consequences;
    const confirmations = consequences.some((consequence) => consequence.requiresConfirmation);
    commands.update.mutate(
      {
        operationId: updateId.current ?? newId(),
        base,
        // The preview the owner confirmed; for the start point, the one the assertion was given for.
        previewFingerprint: consent?.previewFingerprint ?? preview.fingerprint,
        ...(confirmations || base === 'start-point' ? { confirmConsequences: true } : {}),
        ...(consent ? { confirmStartPointIntegrated: consent.startCommit } : {}),
        ...(takenBack ? { takenBack } : {}),
      },
      {
        onSuccess: (result) => {
          setDialog(undefined);
          setEnded(undefined);
          setIncluded(new Set());
          setAccepted(new Set());
          setLocal(undefined);
          setStoppedFor(undefined);
          if (result.kind === 'operation' && result.operation.stage === 'completed') {
            end({ kind: 'completed' }, result.operation.operationId);
          }
        },
        onError: (error) => {
          const body = branchUpdateRefusal(error);
          if (body?.code === 'BRANCH_UPDATE_STALE') {
            setStale(true);

            return;
          }

          setDialog(undefined);
          fail(error);
        },
      },
    );
  };

  /** After an operation of the page, everything that waits for a read is read. */
  const readAgain = () =>
    void (isUnreadAfter ? readCheckoutAgain(queryClient, specId) : status.refetch());
  const refreshPreview = () => {
    setStale(false);
    updateId.current = newId();
    // The read after the refusal is the one it asks for.
    if (awaited?.state !== 'reading') {
      readAgain();
    }
  };

  const abortReport = (report: BranchUpdateAbortReport) => {
    setDialog(undefined);
    setAbortDetails(undefined);
    setStop(undefined);
    end({ kind: 'aborted', report }, operationId);
  };

  const actions: BranchStatusActions = {
    onUpdate: () => openDialog('preview'),
    onStartPoint: () => openDialog('start-point'),
    onLoadIncoming: () => setIncomingOpen(true),
    incoming: incoming.data?.commits,
    onResolveWithAgent: () => openDialog('resolve'),
    onResolveLocally: () => setLocal(operationId),
    onContinue: () => {
      if (!operationId || !readiness || rechecking) {
        return;
      }

      setRefusal(undefined);
      commands.continue.mutate(
        {
          operationId,
          reviewFingerprint: readiness.reviewFingerprint,
          include: choice.include,
          acceptedAsIs: choice.accept,
        },
        {
          onSuccess: (result) => {
            if (result.stage === 'completed') {
              end({ kind: 'completed' }, operationId);
            }
          },
          onError: fail,
        },
      );
    },
    onAbort: () => openDialog('abort'),
    onStopAgent: () => {
      const sessionId = resolver?.sessionId;
      if (!sessionId) {
        return;
      }

      setStop('stopping');
      void managedSessionsApi
        .snapshot(sessionId)
        .then((snapshot) =>
          snapshot.activeTurn
            ? managedSessionsApi.cancel(sessionId, snapshot.activeTurn.turnId, newId())
            : undefined,
        )
        .then(() => status.refetch())
        .catch(() => setStop('failed'));
    },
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
          onError: fail,
          onSettled: () => setChecking(false),
        },
      );
    },
    onOpenSession,
    onViewChanges,
    onOpenDocuments,
    gitOperation,
    onInclude: (path, include) =>
      setIncluded((current) => {
        const next = new Set(current);
        if (include) {
          next.add(path);
        } else {
          next.delete(path);
        }

        return next;
      }),
    onAccept: (path, accept) =>
      setAccepted((current) => {
        const next = new Set(current);
        if (accept) {
          next.add(path);
        } else {
          next.delete(path);
        }

        return next;
      }),
    onReviewed: (reviewed) => setReviewedFor(reviewed ? readiness?.reviewFingerprint : undefined),
  };

  // What Abort discards: the Engine's own lists after a `confirmation-required` refusal, else the
  // readiness (the Engine asks for a confirmation on edited conflicts or any outside change).
  const abortResolved = abortDetails?.resolved ?? editedPaths(readiness);
  const abortOutside: readonly OutsideChange[] = abortDetails?.outside ?? [
    ...(readiness?.outsideChanges ?? []),
    ...(readiness?.included ?? []),
  ];
  const abortDestructive =
    abortDetails !== undefined || abortResolved.length > 0 || abortOutside.length > 0;
  const closeAbort = () => {
    setDialog(undefined);
    setAbortDetails(undefined);
  };

  const abortRefused = (error: unknown) => {
    const body = branchUpdateRefusal(error);
    if (body?.reason === 'confirmation-required') {
      // Changed since the dialog read it: show the Engine's lists; the next confirm covers them.
      setAbortDetails({ resolved: body.resolved ?? [], outside: body.outside ?? [] });

      return;
    }

    closeAbort();
    fail(error);
  };

  const startPoint = preview?.startPoint?.status === 'available' ? preview.startPoint : undefined;
  // Only on a preview the screen shows as ahead, behind or up to date, never while an update runs
  // (its HEAD and merge base are moving), and only for a reader the Runtime lets compare. Right
  // after an update the branch's own changes are still those of the preview before it.
  const compared =
    data?.kind === 'preview' &&
    data.canCompare &&
    onOpenComparison !== undefined &&
    !commands.update.isPending &&
    (view.kind === 'behind' || view.kind === 'up-to-date' || view.kind === 'read-again')
      ? branchComparisons(data.preview, onOpenComparison)
      : undefined;
  const comparisons =
    compared && view.kind === 'read-again'
      ? { onViewBranchChanges: compared.onViewBranchChanges }
      : compared;

  // Nothing to show of the branch, in place of it.
  const isUnread =
    (data === undefined && status.isError) || (waiting && awaited?.state === 'failed');
  // The dialog of an update asks about the branch as it is now: it waits for a read that is on.
  const outdated = stale ? 'changed' : awaited?.state === 'failed' ? 'unread' : undefined;
  const refreshing =
    remote?.refreshing ?? (awaited && !outdated ? t('git.branchUpdate.checking') : undefined);

  // In a dialog, under what could not be read again: the reasons are lines of that status.
  const unread = remote?.fetchNotice !== undefined && refreshing === undefined;
  const heldBy = preview ? (
    <BlockerLines held={preview} integration={integration} actions={actions} plain={unread} />
  ) : null;
  const endedShown =
    ended !== undefined && (replaced || data?.kind !== 'operation') ? ended : undefined;
  // What was just answered comes under the heading, before the branch as it is now.
  const answered = refusal !== undefined || endedShown !== undefined;
  // Above the branch, which was read: another part of the page was not.
  const isPartUnread = isUnreadAfter && !isUnread;
  const unreadNote = (
    <div className="grid gap-2" data-branch-status="unread" role="alert">
      <InlineNote
        tone="attention"
        title={t(isPartUnread ? 'git.branchUpdate.partFailed' : 'git.branchUpdate.statusFailed')}
        actions={<TextAction onClick={readAgain}>{t('git.branchUpdate.checkAgain')}</TextAction>}
      >
        {branchUpdateRefusalText(status.error, t)}
      </InlineNote>
    </div>
  );
  const isHeadingAbove = answered || isPartUnread;

  return (
    <>
      {isHeadingAbove ? heading : null}
      {refusal ? (
        <div className="pb-3" role="alert">
          <InlineNote tone="danger" title={refusal} />
        </div>
      ) : null}
      {endedShown ? (
        <div className="pb-3">
          <EndedNote
            ended={endedShown}
            integration={integration}
            pushHint={remote === undefined}
            onDismiss={() => setEnded(undefined)}
          />
        </div>
      ) : null}
      {isPartUnread ? <div className="pb-3">{unreadNote}</div> : null}
      {isUnread ? (
        <>
          {isHeadingAbove ? null : heading}
          {unreadNote}
        </>
      ) : (
        <BranchStatus
          heading={isHeadingAbove ? undefined : heading}
          view={view}
          // The counts compare the branch with its integration branch, never with its own upstream.
          counts={
            operation?.integration.source === 'upstream' ? undefined : lastRelation.current.counts
          }
          integration={integration}
          local={source?.remote === undefined}
          actions={actions}
          comparisons={comparisons}
          remote={remote}
          secondary={remote?.diverged === true}
          readOnly={data?.canUpdate === false}
        />
      )}
      {preview ? (
        <BranchUpdatePreviewDialog
          open={dialog === 'preview'}
          preview={preview}
          pending={commands.update.isPending}
          progress={progress}
          outdated={outdated}
          refreshing={refreshing}
          notice={remote?.fetchNotice}
          blockers={heldBy}
          onCancel={() => setDialog(undefined)}
          onConfirm={(takenBack) => update('git', takenBack ? { takenBack } : {})}
          onRefresh={refreshPreview}
        />
      ) : null}
      {preview && startPoint ? (
        <StartPointDialog
          open={dialog === 'start-point'}
          preview={preview}
          startPoint={startPoint}
          pending={commands.update.isPending}
          progress={progress}
          outdated={outdated}
          refreshing={refreshing}
          notice={remote?.fetchNotice}
          blockers={heldBy}
          onCancel={() => setDialog(undefined)}
          onConfirm={(consent) => update('start-point', { consent })}
          onRefresh={refreshPreview}
        />
      ) : null}
      {operation ? (
        <ResolveWithAgentDialog
          open={dialog === 'resolve'}
          specId={specId}
          count={operation.conflicts.length}
          sessions={sessions}
          current={resolver?.sessionId}
          pending={commands.resolver.isPending}
          refusal={resolveRefusal}
          onCancel={() => setDialog(undefined)}
          onStart={(input) =>
            commands.resolver.mutate(
              { operationId: operation.operationId, requestId: newId(), ...input },
              {
                onSuccess: () => {
                  setDialog(undefined);
                  setStoppedFor(undefined);
                },
                onError: (error) => {
                  setResolveRefusal(
                    branchUpdateRefusalText(error, t) ?? t('git.branchUpdate.requestFailed'),
                  );
                },
              },
            )
          }
        />
      ) : null}
      <ConfirmDialog
        open={dialog === 'abort'}
        title={t('git.branchUpdate.abortTitle')}
        body={<AbortConsequences resolved={abortResolved} outside={abortOutside} />}
        confirm={t('git.branchUpdate.abortConfirm')}
        pending={commands.abort.isPending}
        ready={readiness !== undefined || abortDetails !== undefined}
        onCancel={closeAbort}
        onConfirm={() =>
          operationId
            ? commands.abort.mutate(
                { operationId, confirmDestructive: abortDestructive },
                { onSuccess: abortReport, onError: abortRefused },
              )
            : undefined
        }
      />
      <ConfirmDialog
        open={dialog === 'stop-and-abort'}
        title={t('git.branchUpdate.stopAndAbortTitle')}
        body={<AbortConsequences resolved={abortResolved} outside={abortOutside} stopsAgent />}
        confirm={t('git.branchUpdate.stopAndAbortConfirm')}
        pending={commands.stopAndAbort.isPending}
        onCancel={closeAbort}
        onConfirm={() =>
          operationId
            ? commands.stopAndAbort.mutate(
                // The agent keeps editing until it stops: what it discards is confirmed as a whole.
                { operationId, requestId: newId(), confirmDestructive: true },
                { onSuccess: abortReport, onError: abortRefused },
              )
            : undefined
        }
      />
    </>
  );
}
