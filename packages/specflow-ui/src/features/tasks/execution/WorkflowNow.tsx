import { useEffect, useState, type ReactNode } from 'react';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button, InlineNote, Typography } from '@nevo/ui';
import { TextAction } from '../../../shared/actions';
import { productIcons } from '../../../shared/product-icons';
import { writeOutcomeUnknown } from '../../../shared/http/apiErrorCode';
import { taskAuthoringKeys } from '../authoring/queries';
import { specificationActionsKey } from '../read-model';
import { useDocumentsApi } from '../../documents';
import { documentTreeKeys } from '../../documents/read-model';
import { subscribeTaskAttention } from '../overview/attentionRequests';
import { NowOperationsMenu } from './NowOperationsMenu';
import { FINDING_TEXT_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import type { GateStatus, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { WorkflowSubjectRef } from './api';
import {
  attemptKeyOf,
  FinishStepDialog,
  type ArtifactOption,
  type FinishDraft,
  type FinishTransition,
} from './FinishStepDialog';
import { useFinishArtifactCreation } from './useFinishArtifactCreation';
import { closableInFinishDialog } from './FinishTasksOpen';
import { answerSummaryOf } from './findings/answersModel';
import { findingAnswersOf, outcomeEntries } from './findings/findingsModel';
import type { GateAction, GateTaskLink } from './GateList';
import { NowBlock, type NowBlockProps } from './NowBlock';
import { useNowStale, useStaleReason } from './now/nowStale';
import { AgentStartDialog } from './agent/AgentStartDialog';
import { agentUnavailableWhy, blockerKeyOf } from './agent/agentBlockerKey';
import { useAgentAttemptNow } from './agent/AgentAttemptNow';
import { ExecutionSplitButton } from './agent/ExecutionSplitButton';
import { ExecutionTargetLine } from './agent/ExecutionTargetLine';
import { resolveExecutionTarget } from './agent/executionTarget';
import { SecuredWorkNote } from './secured-work/SecuredWorkNote';
import { CheckoutHoldNote } from './agent/CheckoutHoldNote';
import { gitOperationOf, offersAgent } from './agent/agentOption';
import type { GitOperation } from '@nevo/specflow-contracts/documents';
import type { SessionSelection } from '@nevo/specflow-contracts/workflow';
import type { AgentStartOutcome } from './agent/useAgentStart';
import { useOpenSession } from './agent/useOpenSession';
import { useStartedSessionIntent } from './agent/startedSessionIntent';
import { ReturnStepDialog } from './ReturnStepDialog';
import { StartTaskDialog, type PinPreview } from './StartTaskDialog';
import type { NowLinks } from './StartBlockerLines';
import { nowActionPlan, personLabel, transitionLabel } from './presentation';
import { useFindingsHistory } from './findings/useFindingsHistory';
import { useWorkflowCommands } from './useWorkflowCommands';
import { CommitResultNote } from './CommitResultNote';
import { useLatestCommitResult } from './commitResult';
import { useViewer } from './useViewer';
import { WorkflowRefusalAlert } from './WorkflowRefusalAlert';
import { CommitPanel, GitOperationLine } from '../../git';
import {
  gitOperationHolding,
  uncommittedArtifacts,
  useCheckoutGitState,
} from '../../git/read-model';

export interface WorkflowNowProps {
  readonly subject: WorkflowSubjectRef;
  readonly projection: WorkflowActionProjection;
  readonly headingId: string;
  readonly status?: ReactNode;
  readonly links: NowLinks;
  /** A lifecycle primary (Approve, Resume) or Close: it replaces the workflow actions. */
  readonly primaryAction?: ReactNode;
  /** A Task's first start confirms its binding; absent: a start acts directly. */
  readonly firstStart?: {
    readonly taskId: string;
    readonly typeTitle: string;
    readonly onCancelTask?: () => void;
    readonly onRemoveTask?: () => void;
  };
  readonly artifactOptions: readonly ArtifactOption[];
  /** What resolves an unmet gate here (Create findings document). */
  readonly gateAction?: (gate: GateStatus) => GateAction | undefined;
  /** The file name of a gate's document (`findings.md`). */
  readonly gateDocument?: (gate: GateStatus) => string | undefined;
  /** Opens a draft Task an unmet `drafts` gate names ("Done when" and the Finish dialog). */
  readonly gateTask?: GateTaskLink;
  /** Under the position: a terminal Specification's Tasks. */
  readonly summary?: ReactNode;
  /** The subject is on hold (a Task): Now leads with it and its reason. */
  readonly hold?: { readonly reason?: string };
  /**
   * Opens the subject's Workflow inspector: the header's named "Workflow" entry (spec §5.3). Return,
   * the step id and the workflow revision are there, not in the ⋯ menu.
   */
  readonly onOpenWorkflow?: () => void;
  /** The phase bar heading (Specification, O4 = D). */
  readonly phase?: NowBlockProps['phase'];
  /** Last completed (B1), in place of the latest hand-off. */
  readonly lastCompleted?: ReactNode;
  /** The Task's compact NOW: the step heading with its place ("2 / 3"); see {@link NowBlockProps}. */
  readonly stepHeading?: NowBlockProps['stepHeading'];
  /**
   * The Specification Overview's own parts: Start workflow, New task beside Finish step at a step
   * that produces Tasks, the wait step's Task progress, and a Requires attention "return" that
   * opens the Return dialog. Its Now leaves the latest hand-off to the history.
   */
  readonly specification?: {
    readonly specId: string;
    /** Opens New task; offered beside Finish step at a step that produces Tasks. */
    readonly onNewTask?: () => void;
    readonly waitingContent?: NowBlockProps['waitingContent'];
    /** A Task's agent outcome is unknown (its title): every agent start waits for it (SD5). */
    readonly agentHeldBy?: string;
    /** A row of the page shows the agent that holds the checkout: no note repeats it. */
    readonly holdShown?: boolean;
    /** The Tasks' active works, when the Now is not at its wait step (there they follow the progress). */
    readonly activeWorks?: ReactNode;
    /** The notes its Needs you rows show, which the block names once. */
    readonly notesInNeedsYou?: NowBlockProps['notesInNeedsYou'];
    readonly titleNote?: ReactNode;
    readonly state?: ReactNode;
  };
}

/** The note that says why Run with agent waits (an unknown outcome elsewhere in the checkout). */
const AGENT_HELD_ID = 'now-agent-held';

/**
 * A new draft with the result a finish takes when it names none already chosen (`withoutResult`:
 * the step's one ordinary result, however many escalating ones it has). An escalation is never
 * preselected.
 */
const emptyDraft = (
  attemptKey: string,
  transitions: readonly {
    readonly id: string;
    readonly withoutResult?: true;
    readonly escalates?: true;
  }[] = [],
): FinishDraft => {
  const [only] = transitions;
  const preselected =
    transitions.find((entry) => entry.withoutResult) ??
    (transitions.length === 1 && !only?.escalates ? only : undefined);

  return {
    attemptKey,
    ...(preselected ? { transitionId: preselected.id } : {}),
    feedback: '',
    artifacts: [],
    droppedDrafts: [],
    findings: {},
  };
};

function previewOf(position: WorkflowActionProjection['position']): PinPreview | undefined {
  return position.kind === 'not-started' || position.kind === 'blocked'
    ? position.preview
    : undefined;
}

/**
 * The Now block with its workflow actions: Start (a Task's first start confirms its binding) and
 * Finish step, each from the projection. Only the main action is a button (an unmet gate's fix when
 * every result needs it, with Finish step beside it); an unavailable Finish step and Hand to agent
 * beside another secondary are in the ⋯ menu. "Workflow" beside it opens the inspector, where Return,
 * the step id and the revision are (spec §5.3); the Workflow history is the page header's. The
 * finish draft lives here, so a gate action can close the Finish dialog and the owner can come back
 * to it unchanged. Return also opens here from a NOW attention row ("return to an earlier step").
 */
export function WorkflowNow({
  subject,
  projection,
  headingId,
  status,
  links,
  primaryAction,
  firstStart,
  artifactOptions,
  gateAction,
  gateDocument,
  gateTask,
  summary,
  onOpenWorkflow,
  hold,
  specification,
  phase,
  lastCompleted,
  stepHeading,
}: WorkflowNowProps) {
  const { t, i18n } = useTranslation();
  // A stale page changes nothing and has no primary; navigation stays live (F6).
  const stale = useNowStale();
  const staleReason = useStaleReason();
  const demote = stale ? { variant: 'secondary' as const, ...staleReason } : {};
  const viewer = useViewer();
  const commands = useWorkflowCommands(subject);
  const { actions, position } = projection;
  // The Commit panel over the page: Finish's "Commit first" (the Finish draft stays as it was) and
  // an interrupted attempt's Commit as owner… (ADR 0029's recovery, after its own commit failed).
  // Neither is offered while the owner can commit nothing (`waits.commit`).
  const [committing, setCommitting] = useState(false);
  const git = useCheckoutGitState(subject.specId);
  const canCommit = git.state?.waits.commit === undefined;
  // An attempt's commit that waits says the operation itself, in place of its retry.
  const gitHolds = {
    agent: gitOperationHolding(git.state, 'runWithAgent'),
    anyone: projection.attemptCommit ? undefined : gitOperationHolding(git.state, 'confirm'),
  };
  const gitLine = (operation: Partial<GitOperation>) => (
    <GitOperationLine specId={subject.specId} operation={operation} size="md" />
  );
  const agentNow = useAgentAttemptNow({
    subject,
    projection,
    links,
    headingId,
    ...(canCommit ? { openCommit: () => setCommitting(true) } : {}),
  });
  // A start the owner sent opens the agent's Session; an earlier attempt it turned out to be (no
  // Session named) stays here, where the Now block shows that attempt and its Session. Closing the
  // dialog while it is sent, leaving or switching the subject withdraws it.
  const openSession = useOpenSession();
  const startIntent = useStartedSessionIntent<AgentStartOutcome>(
    `${subject.specId}:${subject.taskId ?? ''}`,
    (result) => {
      if (result.kind !== 'earlier-attempt') {
        openSession?.(result.sessionId);
      }
    },
  );

  const finish = actions.finish;
  const attemptKey = finish ? attemptKeyOf(finish) : '';
  const [dialog, setDialog] = useState<'start' | 'finish' | 'return' | 'agent' | 'hand'>();
  const [agentSessionSelection, setAgentSessionSelection] = useState<
    SessionSelection | undefined
  >();
  const openAgentDialog = (selection?: SessionSelection) => {
    setAgentSessionSelection(selection);
    setDialog('agent');
  };

  // The attempt the Finish dialog was opened for. When the projection moves on (the finish was
  // recorded although its answer was lost, or someone else finished it), the dialog closes and
  // never offers a retry for an attempt nobody worked on.
  const [finishFor, setFinishFor] = useState<string>();
  const finishOpen = dialog === 'finish' && finishFor === attemptKey;
  // Not while or after this dialog's own finish runs: the refresh it triggers may land before the
  // finish settles and the dialog closes. A refused finish (isError) still says so.
  const finishMovedOn =
    dialog === 'finish' &&
    finishFor !== attemptKey &&
    !commands.finish.isPending &&
    !commands.finish.isSuccess;
  const [storedDraft, setDraft] = useState<FinishDraft>();
  const artifactCreation = useFinishArtifactCreation({
    specId: subject.specId,
    taskId: subject.taskId,
    stepId: finish?.step ?? '',
    attemptKey,
    onImported: (paths) =>
      setDraft((prev) => {
        const base =
          prev?.attemptKey === attemptKey ? prev : emptyDraft(attemptKey, finish?.transitions);
        const merged = [...base.artifacts];
        for (const path of paths) {
          if (!merged.includes(path)) {
            merged.push(path);
          }
        }

        return { ...base, artifacts: merged };
      }),
    onFeedbackSaved: (path, savedContent) =>
      setDraft((prev) => {
        const base =
          prev?.attemptKey === attemptKey ? prev : emptyDraft(attemptKey, finish?.transitions);
        const merged = base.artifacts.includes(path) ? base.artifacts : [...base.artifacts, path];

        return {
          ...base,
          artifacts: merged,
          feedback:
            base.feedback === savedContent
              ? t('workflowExecution.finish.savedFeedbackInline', { path })
              : base.feedback,
        };
      }),
  });
  const { api: documentsApi } = useDocumentsApi();
  const specDocumentTree = useQuery({
    queryKey: documentTreeKeys.tree(subject.specId),
    queryFn: ({ signal }) => documentsApi.documentTree(subject.specId, signal),
    enabled: finishOpen && !subject.taskId,
  });
  const enrichedArtifactOptions: readonly ArtifactOption[] = (() => {
    const treeDocs = specDocumentTree.data?.documents;
    if (!treeDocs || subject.taskId) {
      return artifactOptions;
    }

    const byPath = new Map(treeDocs.map((doc) => [doc.path, doc]));
    const merged = artifactOptions.map((option) => {
      const authoring = byPath.get(option.value)?.authoring?.state;

      return authoring && option.authoring === undefined ? { ...option, authoring } : option;
    });
    for (const doc of treeDocs) {
      if (!merged.some((option) => option.value === doc.path)) {
        const authoring = doc.authoring?.state;
        merged.push({
          value: doc.path,
          label: doc.path,
          ...(authoring ? { authoring } : {}),
        });
      }
    }

    return merged;
  })();
  // A draft of another attempt (the run moved on) is not this attempt's draft.
  const draft =
    storedDraft?.attemptKey === attemptKey
      ? storedDraft
      : emptyDraft(attemptKey, finish?.transitions);
  const [kept, setKept] = useState(false);
  const [confirmed, setConfirmed] = useState<PinPreview>();
  // The commit result of the subject's latest Finish, Return, Confirm, Reject or Retry commit
  // (`commitResultKey`): shown for that subject until its next attempt is active (Finish is offered
  // again), never carried into another subject's Now.
  const latestCommit = useLatestCommitResult(subject);
  const shownCommitNote = finish === undefined ? latestCommit : undefined;
  const preview = previewOf(position);
  const next =
    position.kind === 'not-started' || position.kind === 'ready' ? position.next : undefined;
  const step = position.kind === 'active' ? position.step : undefined;
  // While an agent attempt's commit holds the specification, every workflow action waits for it;
  // the block's notice (`useAgentAttemptNow`) says why and offers Retry commit.
  const busy =
    commands.start.isPending ||
    commands.finish.isPending ||
    commands.returnTo.isPending ||
    commands.reevaluateWait.isPending ||
    projection.attemptCommit !== undefined ||
    stale;
  const waitAttempt = subject.taskId === undefined ? projection.attention?.waitAttempt : undefined;
  // The read may already show a journaled transition whose publication still needs retrying.
  const submittedWait = commands.reevaluateWait.variables;
  const attemptedWait = subject.taskId === undefined && submittedWait?.specId === subject.specId;
  const { isError: waitFailed, isPending: waitPending, error: waitError } = commands.reevaluateWait;
  const retryWait =
    attemptedWait && (waitPending || (waitFailed && writeOutcomeUnknown(waitError)))
      ? submittedWait
      : undefined;
  const retryEarlierWait =
    retryWait && (retryWait.step !== waitAttempt?.step || retryWait.attempt !== waitAttempt.attempt)
      ? retryWait
      : undefined;

  const endWait = (step: string, attempt: number) => {
    commands.reevaluateWait.mutate({ specId: subject.specId, step, attempt });
  };

  const startNow = () => {
    if (busy) {
      return;
    }

    commands.start.reset();
    if (actions.start?.firstStart && firstStart && preview) {
      setConfirmed(undefined);
      setDialog('start');

      return;
    }

    commands.start.mutate({});
  };

  const confirmStart = () => {
    if (!preview || busy) {
      return;
    }

    setConfirmed(preview);
    commands.start.mutate(
      {
        expectedWorkflowRevision: actions.start?.expectedWorkflowRevision ?? preview.revision,
      },
      { onSuccess: () => setDialog(undefined) },
    );
  };

  const openFinish = () => {
    commands.finish.reset();
    setFinishFor(attemptKey);
    setDialog('finish');
  };

  // Who answered the findings a result waits for, read only while the dialog shows them.
  const findingsHistory = useFindingsHistory(
    subject,
    projection,
    finishOpen && (finish?.transitions ?? []).some(({ openFindings }) => openFindings?.length),
  );
  // The page's own read of this projection, which the dialog repeats when a finding came without its
  // data.
  const queryClient = useQueryClient();
  const projectionRead = {
    exact: true,
    queryKey:
      subject.taskId === undefined
        ? specificationActionsKey(subject.specId)
        : taskAuthoringKeys.taskActions(subject.specId, subject.taskId),
  };
  const readingProjection = useIsFetching(projectionRead) > 0;
  const submitFinish = () => {
    const selected = finish?.transitions.find((transition) => transition.id === draft.transitionId);
    if (
      !finish ||
      !selected ||
      finishFor !== attemptKey ||
      artifactCreation.importing ||
      artifactCreation.savingFeedback ||
      artifactCreation.importCanRetry ||
      artifactCreation.saveFeedbackCanRetry
    ) {
      return;
    }

    const feedback = draft.feedback.trim();
    commands.finish.mutate(
      {
        step: finish.step,
        attempt: finish.attempt,
        ...(selected.result !== undefined ? { result: selected.result } : {}),
        ...(feedback ? { feedback } : {}),
        ...(draft.artifacts.length > 0 ? { artifacts: [...draft.artifacts] } : {}),
        // Only a result that waits for findings says what became of them.
        ...(selected.openFindings && selected.openFindings.length > 0
          ? {
              findings: outcomeEntries(
                findingAnswersOf(
                  selected.openFindings,
                  projection.findings?.open ?? [],
                  draft.findings,
                  FINDING_TEXT_MAX_LENGTH,
                ),
              ),
            }
          : {}),
        // A step that produces Tasks keeps the drafts it produced earlier unless the owner unticked
        // them (D06); Tasks created by hand are never part of the list and stay as they are.
        ...(step?.produces === 'tasks'
          ? {
              tasks: (finish.drafts ?? [])
                .filter((proposal) => !draft.droppedDrafts.includes(proposal.id))
                .map((proposal) => ({
                  ...proposal,
                  ...(proposal.dependsOn ? { dependsOn: [...proposal.dependsOn] } : {}),
                })),
            }
          : {}),
      },
      {
        onSuccess: () => {
          setDialog(undefined);
          setDraft(undefined);
          setKept(false);
        },
      },
    );
  };

  const finishGateAction = (gate: GateStatus): GateAction | undefined => {
    const action = gateAction?.(gate);

    return action
      ? {
          label: action.label,
          ...(action.hint !== undefined ? { hint: action.hint } : {}),
          onSelect: () => {
            // The draft stays; Finish step reopens it and the gates are read again.
            setDialog(undefined);
            setKept(true);
            action.onSelect();
          },
        }
      : undefined;
  };

  // A draft Task opened from the Finish dialog's gate: as a gate action, the draft stays.
  const finishGateTask: GateTaskLink | undefined = gateTask
    ? {
        href: gateTask.href,
        onOpen: (taskId) => {
          setDialog(undefined);
          setKept(true);
          gateTask.onOpen(taskId);
        },
        ...(gateTask.note
          ? {
              note: {
                href: gateTask.note.href,
                onOpen: (noteId: string) => {
                  setDialog(undefined);
                  setKept(true);
                  gateTask.note?.onOpen(noteId);
                },
              },
            }
          : {}),
      }
    : undefined;

  const startLabel =
    specification && position.kind === 'not-started'
      ? t('workflowExecution.now.startWorkflow')
      : next
        ? t('workflowExecution.now.start', { step: next.step.title || next.step.id })
        : undefined;
  // Finish step is the main action only while some result can be taken now. Otherwise it
  // waits in the menu, unavailable, with why; the main action is the action of an unmet gate, and
  // only of a gate whose result meeting it would make available (`gate-unsatisfied`; open Tasks
  // win over gates in the projection, so meeting the gate of a `tasks-open` result would not help).
  // A `tasks-open` or `tasks-undecided` result the dialog settles itself (its own drafts, unticked)
  // can be taken there, and so can one that waits for open findings (the dialog asks for them).
  const finishBlocked =
    finish !== undefined &&
    finish.transitions.length > 0 &&
    finish.transitions.every(
      (transition) =>
        transition.unavailable !== undefined &&
        transition.unavailable !== 'findings-open' &&
        !closableInFinishDialog(transition),
    );
  const blockedBy = (reason: FinishTransition['unavailable']) =>
    finishBlocked &&
    (finish?.transitions ?? []).some((transition) => transition.unavailable === reason);
  const gateBlocksFinish = blockedBy('gate-unsatisfied');
  const tasksBlockFinish = blockedBy('tasks-open');
  const undecidedBlockFinish = blockedBy('tasks-undecided');
  // Judged per result, as `tasks-open`: only results that would complete the Specification.
  const heldByNotes = (reason: 'decisions-open' | 'notes-unreadable' | 'notes-open') =>
    finishBlocked
      ? (finish?.transitions ?? []).filter((transition) => transition.unavailable === reason)
      : [];
  const decisionsBlockFinish = heldByNotes('decisions-open');
  const unreadableNotesBlockFinish = heldByNotes('notes-unreadable');
  const openNotesBlockFinish = heldByNotes('notes-open');
  const mainGateAction =
    gateBlocksFinish && finish
      ? finish.transitions
          .filter((transition) => transition.unavailable === 'gate-unsatisfied')
          .flatMap((transition) => transition.gates ?? [])
          .filter((gate) => gate.status === 'unsatisfied')
          .map(finishGateAction)
          .find((action) => action !== undefined)
      : undefined;
  const starting = commands.start.isPending;
  const showStart = actions.start !== undefined && startLabel !== undefined;
  // An agent that can do the step now leads; the manual start stays in the alternatives menu.
  const heldBy = specification?.agentHeldBy;
  const executionTarget = showStart
    ? resolveExecutionTarget(projection, {
        gitOperation: gitHolds,
        agentHeld: heldBy !== undefined,
        ...(heldBy !== undefined
          ? {
              agentHeldReason: t('workflowExecution.nowGrammar.waitsForOutcome', {
                subject: heldBy,
              }),
            }
          : {}),
      })
    : undefined;
  // Nothing can start: the operation stands in place of the button, and who runs the step stays said.
  const startHeldByGit =
    executionTarget?.manualAvailable || executionTarget?.commitWait
      ? undefined
      : executionTarget?.gitOperation;
  const shownTarget =
    executionTarget && startHeldByGit
      ? { ...executionTarget, gitOperation: undefined }
      : executionTarget;
  const showFinish = finish !== undefined && !finishBlocked;
  // The actions around the main one, from projection facts (never a step id).
  const plan = nowActionPlan(
    projection,
    primaryAction
      ? 'other'
      : showStart
        ? 'start'
        : showFinish
          ? 'finish'
          : mainGateAction
            ? 'gate'
            : 'none',
    (gate) => gateAction?.(gate) !== undefined,
  );
  const secondary = plan.secondary;
  const onNewTask = specification?.onNewTask;
  // New task beside an unmet gate's action and Finish step: one tap, quieter than a third button.
  const quietNewTask =
    plan.newTask === 'quiet' && onNewTask ? (
      <Button variant="ghost" leadingIcon="plus" onClick={onNewTask}>
        {t('workflowExecution.now.newTask')}
      </Button>
    ) : undefined;
  const secondaryGateStatus = secondary?.kind === 'gate' ? secondary.gate : undefined;
  const secondaryGate = secondaryGateStatus ? finishGateAction(secondaryGateStatus) : undefined;
  const secondaryButton =
    secondary?.kind === 'finish' && gitHolds.anyone ? (
      gitLine(gitHolds.anyone)
    ) : secondary?.kind === 'finish' ? (
      // The main action is the fix; Finish step stays reachable and its dialog says what is missing.
      <Button key="finish" variant="secondary" onClick={openFinish} disabled={busy}>
        {t('workflowExecution.now.finish')}
      </Button>
    ) : secondary?.kind === 'new-task' && onNewTask ? (
      <Button variant="secondary" leadingIcon="plus" onClick={onNewTask}>
        {t('workflowExecution.now.newTask')}
      </Button>
    ) : secondaryGate ? (
      <Button variant="secondary" onClick={secondaryGate.onSelect}>
        {secondaryGate.label}
      </Button>
    ) : undefined;
  const finishIsSecondary = secondary?.kind === 'finish';
  // Hand to agent: from the owner's own attempt of a step an agent may do. An unavailable agent
  // stays offered; its dialog explains why before anything is sent. It is the row's one secondary,
  // or a ⋯ operation when the row has another secondary already (never three buttons).
  const hand =
    actions.handToAgent && offersAgent(actions.handToAgent.agent) ? actions.handToAgent : undefined;
  const handInRow =
    hand !== undefined && secondaryButton === undefined && primaryAction === undefined;
  const handHeldByGit = hand && (gitHolds.agent ?? gitOperationOf(hand.agent));
  const handButton = !handInRow ? undefined : handHeldByGit ? (
    gitLine(handHeldByGit)
  ) : (
    <Button
      key="hand-to-agent"
      variant="secondary"
      leadingIcon="circle-play"
      onClick={() => setDialog('hand')}
      disabled={busy}
    >
      {t('workflowExecution.now.handToAgent')}
    </Button>
  );

  const offeredActions =
    (waitAttempt && gitHolds.anyone ? (
      // The line above the Overview's groups says the operation.
      false
    ) : waitAttempt ? (
      <Button
        key="reevaluate-wait"
        {...demote}
        onClick={() => endWait(waitAttempt.step, waitAttempt.attempt)}
        disabled={busy}
      >
        {t('workflowExecution.now.reevaluateWait')}
      </Button>
    ) : undefined) ??
    primaryAction ??
    // The agent's attempt (or its result waiting for the owner) has its own actions.
    agentNow?.actions ??
    // Distinct keys: the button that opened Finish must never become Start. When a finish whose
    // answer was lost closes its dialog, the dialog returns focus to its opener; a reused element
    // would then be the next step's Start, and one Enter or Space would start a step nobody chose.
    (startHeldByGit ? (
      gitLine(startHeldByGit)
    ) : showStart && executionTarget?.gitOperation && !executionTarget.manualAvailable ? (
      // The commit of the step before waits; its own note says the operation.
      false
    ) : showStart && executionTarget ? (
      // One recommended primary action as SplitButton; execution alternatives live in its menu.
      <>
        <ExecutionSplitButton
          key={executionTarget.mode === 'agent' ? 'run-with-agent' : 'start'}
          specId={subject.specId}
          target={executionTarget}
          hasAgentOption={
            next !== undefined && offersAgent(next.agent) && !executionTarget.gitOperation
          }
          size="md"
          primaryVariant={
            heldBy !== undefined ||
            stale ||
            executionTarget.commitWait ||
            executionTarget.gitOperation
              ? 'secondary'
              : 'primary'
          }
          primaryDescribedBy={heldBy !== undefined ? AGENT_HELD_ID : undefined}
          agentDisabled={busy || heldBy !== undefined}
          manualDisabled={busy}
          manualBusy={starting}
          onSelectAgent={(selection) => openAgentDialog(selection)}
          onExecuteManual={startNow}
        />
        {next && heldBy !== undefined && offersAgent(next.agent) ? (
          <Typography
            as="span"
            variant="body-sm"
            id={AGENT_HELD_ID}
            className="text-status-attention"
          >
            {t('workflowExecution.nowGrammar.waitsForOutcome', { subject: heldBy })}
          </Typography>
        ) : null}
      </>
    ) : showFinish && gitHolds.anyone ? (
      <>
        {gitLine(gitHolds.anyone)}
        {secondaryButton}
      </>
    ) : showFinish ? (
      <>
        <Button key="finish" {...demote} onClick={openFinish} disabled={busy}>
          {t('workflowExecution.now.finish')}
        </Button>
        {secondaryButton ?? handButton}
      </>
    ) : mainGateAction ? (
      <>
        <Button key="gate" {...demote} onClick={mainGateAction.onSelect}>
          {mainGateAction.label}
        </Button>
        {secondaryButton ?? handButton}
        {quietNewTask}
      </>
    ) : plan.newTask === 'primary' && onNewTask ? (
      // No main workflow action (Finish step is unavailable): New task is the only action.
      <Button key="new-task" {...demote} leadingIcon="plus" onClick={onNewTask}>
        {t('workflowExecution.now.newTask')}
      </Button>
    ) : undefined);

  const menu = (
    <NowOperationsMenu
      operations={[
        ...(hand && !handInRow
          ? [
              {
                id: 'hand-to-agent',
                label: t('workflowExecution.now.handToAgent'),
                onSelect: () => setDialog('hand'),
                disabled: busy || handHeldByGit !== undefined,
              },
            ]
          : []),
        ...(finishBlocked && !finishIsSecondary
          ? [
              {
                id: 'finish',
                label: t('workflowExecution.now.finish'),
                onSelect: openFinish,
                disabled: true,
              },
            ]
          : []),
      ]}
      note={[
        ...(gateBlocksFinish && !finishIsSecondary
          ? [t('workflowExecution.now.finishAfterGate')]
          : []),
        ...(tasksBlockFinish ? [t('workflowExecution.now.finishAfterTasks')] : []),
        ...(undecidedBlockFinish ? [t('workflowExecution.now.finishAfterTaskDecisions')] : []),
        ...decisionsBlockFinish.map((transition) =>
          t('agentNotes.decision.now.finishAfterDecisions', {
            result: transitionLabel(transition),
          }),
        ),
        ...unreadableNotesBlockFinish.map((transition) =>
          t('agentNotes.completion.finishAfterReadable', { result: transitionLabel(transition) }),
        ),
        ...openNotesBlockFinish.map((transition) =>
          t('agentNotes.completion.finishAfterNotes', { result: transitionLabel(transition) }),
        ),
      ]}
    />
  );
  // The named Workflow entry (inspection and Return): a quiet link beside the step title of the
  // phase heading, a ghost button beside "Now" (the accepted mock's two headings).
  const workflowEntry = onOpenWorkflow ? (
    phase || stepHeading ? (
      <TextAction
        chevron="navigate"
        className="text-body-sm"
        onClick={onOpenWorkflow}
        data-now-workflow-entry=""
      >
        {t('workflowExecution.inspector.open')}
      </TextAction>
    ) : (
      <Button
        variant="ghost"
        size="sm"
        leadingIcon={productIcons.workflowStep}
        onClick={onOpenWorkflow}
        data-now-workflow-entry=""
      >
        {t('workflowExecution.inspector.open')}
      </Button>
    )
  ) : undefined;
  const headerActions =
    agentNow?.keepsMenu === false ? (
      workflowEntry
    ) : (
      <>
        {workflowEntry}
        {menu}
      </>
    );

  // The Overview's Return also opens from Requires attention (a "return to an earlier step" item).
  const canReturn = actions.return !== undefined;
  const resetReturn = commands.returnTo.reset;
  const overviewSpecId = specification?.specId;
  useEffect(() => {
    if (!overviewSpecId) {
      return undefined;
    }

    return subscribeTaskAttention(overviewSpecId, (request) => {
      if (request.kind !== 'return-to-step' || !canReturn) {
        return false;
      }

      resetReturn();
      setDialog('return');

      return true;
    });
  }, [overviewSpecId, canReturn, resetReturn]);

  // Another subject's agent holds the project: while its outcome is unknown nothing here can be
  // written, so no action is offered and the note says where to check it. The owner's answer to a
  // result does not wait for that agent: it is saved, and can be withdrawn (ADR 0049).
  const checkoutHold = projection.checkoutHold;
  const answersResult = position.kind === 'awaiting-confirmation';
  const workflowActions =
    checkoutHold?.kind === 'agent-outcome-unknown' && !answersResult ? undefined : offeredActions;
  // Who acts on the step now and what the owner is expected to do, in one sentence. An agent's
  // attempt says it in its own note.
  const personActor =
    position.kind === 'active' && position.attempt.actor.class === 'human'
      ? position.attempt.actor
      : undefined;
  const actorName = personActor ? personLabel(t, personActor.details.actorId, viewer) : undefined;
  // The compact Task NOW says who works in its state line (owner, 2026-12-11).
  const whoActs = !personActor
    ? undefined
    : stepHeading
      ? undefined
      : actorName !== t('workflowExecution.actor.you')
        ? t('workflowExecution.now.personActs', { actor: actorName })
        : position.kind === 'active' && position.attempt.takenOverFrom
          ? t(
              hand
                ? 'workflowExecution.now.youActTakenOverCanHand'
                : 'workflowExecution.now.youActTakenOver',
            )
          : t(hand ? 'workflowExecution.now.youActCanHand' : 'workflowExecution.now.youAct');
  // Hand to agent cannot run now: one line says why, before the click (its dialog says the rest),
  // also on the compact Task NOW, which has no who-acts line.
  const handBlocked =
    personActor !== undefined &&
    actorName === t('workflowExecution.actor.you') &&
    hand?.agent.kind === 'unavailable' &&
    !handHeldByGit
      ? t('workflowExecution.now.handUnavailable', {
          why: t(
            `workflowExecution.agent.blocker.${blockerKeyOf(hand.agent)}.title` as 'workflowExecution.agent.blocker.dirty.title',
            {
              step: step ? step.title || step.id : '',
              role: t('workflowExecution.agent.roleFallback'),
            },
          ),
        })
      : undefined;
  // Create was asked to start the first step with an agent and the start was refused: said until
  // the run starts, with why; Run with agent (offered below) tries again.
  const refusedFirstStep = projection.firstStepNotStarted;
  // Why, in the UI's own words when the refusal names an agent reason (the blocker's title, as
  // Run with agent says it, or the provider's own check result); the Runtime's sentence only for
  // a refusal without one.
  const refusedAgent =
    refusedFirstStep?.agent?.kind === 'unavailable' ? refusedFirstStep.agent : undefined;
  const agentWhy =
    refusedFirstStep && refusedAgent
      ? agentUnavailableWhy(
          refusedAgent,
          t,
          refusedFirstStep.step.title || refusedFirstStep.step.id,
          i18n.language,
        )
      : undefined;
  // A provider's own sentence ends itself; a blocker title becomes one.
  const refusedWhy =
    agentWhy === undefined
      ? refusedFirstStep?.detail
      : /[.!?]$/u.test(agentWhy)
        ? agentWhy
        : t('workflowExecution.now.firstStepNotStartedWhy', { why: agentWhy });
  const compactTarget =
    stepHeading && shownTarget && !agentNow?.executor ? (
      <ExecutionTargetLine specId={subject.specId} target={shownTarget} layout="stacked" />
    ) : undefined;
  const note = (
    <>
      {!stepHeading && shownTarget ? (
        <ExecutionTargetLine specId={subject.specId} target={shownTarget} />
      ) : null}
      {refusedFirstStep ? (
        <InlineNote tone="attention" data-now-first-step-not-started="">
          {t('workflowExecution.now.firstStepNotStarted', {
            step: refusedFirstStep.step.title || refusedFirstStep.step.id,
          })}
          {refusedWhy ? ` ${refusedWhy}` : null}{' '}
          {t('workflowExecution.now.firstStepNotStartedNext')}
        </InlineNote>
      ) : null}
      {whoActs || handBlocked ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary" data-now-who="">
          {[whoActs, handBlocked].filter(Boolean).join(' ')}
        </Typography>
      ) : null}
      {checkoutHold && !specification?.holdShown ? (
        <CheckoutHoldNote
          hold={checkoutHold}
          hasAction={offeredActions !== undefined && !answersResult}
        />
      ) : null}
      {agentNow?.note}
      <SecuredWorkNote subject={subject} />
      {attemptedWait && commands.reevaluateWait.isError ? (
        <WorkflowRefusalAlert
          error={commands.reevaluateWait.error}
          specId={projection.subject.specId}
        />
      ) : null}
      {mainGateAction ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {mainGateAction.hint ?? t('workflowExecution.now.finishAfterGate')}
        </Typography>
      ) : null}
      {finishMovedOn ? (
        <InlineNote tone="info" role="status">
          {t('workflowExecution.now.alreadyFinished')}
        </InlineNote>
      ) : null}
      {kept && finish && draft.transitionId ? (
        <InlineNote tone="info">{t('workflowExecution.now.finishKept')}</InlineNote>
      ) : null}
      {shownCommitNote ? <CommitResultNote result={shownCommitNote} /> : null}
      {dialog !== 'start' && commands.start.isError ? (
        <WorkflowRefusalAlert error={commands.start.error} specId={subject.specId} />
      ) : null}
    </>
  );

  return (
    <>
      <NowBlock
        projection={projection}
        specId={subject.specId}
        headingId={headingId}
        status={status}
        links={links}
        // A gate's action is not repeated in the list when it is a button of the action row.
        gateActionFor={
          gateAction && !mainGateAction
            ? (gate) => (gate.id === secondaryGateStatus?.id ? undefined : finishGateAction(gate))
            : undefined
        }
        {...(gateDocument ? { gateDocument } : {})}
        {...(gateTask ? { gateTask } : {})}
        note={note}
        actions={
          retryEarlierWait ? (
            <>
              {workflowActions}
              <Button
                key="retry-wait"
                variant="secondary"
                onClick={() => endWait(retryEarlierWait.step, retryEarlierWait.attempt)}
                disabled={busy}
              >
                {t('workflowExecution.now.retryWait')}
              </Button>
            </>
          ) : (
            workflowActions
          )
        }
        starting={starting}
        // The agent's attempt names its own state; a stop that waits for proof locks the menu (the
        // inspector stays reachable and says why Return waits).
        menu={headerActions}
        summary={summary}
        {...(agentNow?.executor
          ? { executor: agentNow.executor }
          : compactTarget
            ? { executor: compactTarget }
            : {})}
        {...(agentNow?.activity ? { activity: agentNow.activity } : {})}
        // The last hand-off is always said (its feedback collapsed unless it must be acted on); an
        // agent's attempt that names its own state leaves it out.
        showHandoff={agentNow?.showHandoff !== false}
        {...(agentNow?.handoffCommit ? { handoffCommit: agentNow.handoffCommit } : {})}
        {...(hold ? { hold } : {})}
        {...(phase ? { phase } : {})}
        {...(lastCompleted ? { lastCompleted } : {})}
        {...(stepHeading ? { stepHeading } : {})}
        {...(specification
          ? {
              waitingContent: specification.waitingContent,
              activeWorks: specification.activeWorks,
              notesInNeedsYou: specification.notesInNeedsYou,
              titleNote: specification.titleNote,
              state: specification.state,
            }
          : {})}
      />
      {agentNow?.dialogs}
      {firstStart && preview ? (
        <StartTaskDialog
          open={dialog === 'start'}
          onOpenChange={(open) => !open && setDialog(undefined)}
          taskId={firstStart.taskId}
          typeTitle={firstStart.typeTitle}
          preview={preview}
          {...(confirmed ? { confirmed } : {})}
          pending={commands.start.isPending}
          error={commands.start.error}
          specId={subject.specId}
          onConfirm={confirmStart}
          {...(firstStart.onCancelTask
            ? {
                onCancelTask: () => {
                  setDialog(undefined);
                  firstStart.onCancelTask?.();
                },
              }
            : {})}
          {...(firstStart.onRemoveTask
            ? {
                onRemoveTask: () => {
                  setDialog(undefined);
                  firstStart.onRemoveTask?.();
                },
              }
            : {})}
        />
      ) : null}
      {next && dialog === 'agent' ? (
        <AgentStartDialog
          subject={subject}
          step={{ id: next.step.id, title: next.step.title }}
          archetype={next.agent.launch?.archetype}
          {...(agentSessionSelection ? { initialSession: agentSessionSelection } : {})}
          shown={next.agent}
          open
          intent={startIntent}
          onOpenChange={(open) => !open && setDialog(undefined)}
        />
      ) : null}
      {hand && step && dialog === 'hand' ? (
        <AgentStartDialog
          subject={subject}
          step={{ id: step.id, title: step.title }}
          archetype={hand.agent.launch?.archetype}
          handOver={{
            attempt: hand.attempt,
            answers: answerSummaryOf(projection.findings?.open ?? [], hand),
          }}
          open
          intent={startIntent}
          onOpenChange={(open) => !open && setDialog(undefined)}
        />
      ) : null}
      {finish && step ? (
        // Lookup and focus bookkeeping belong to one opening; the draft is owned above.
        <FinishStepDialog
          specId={subject.specId}
          key={`${attemptKey}:${finishOpen}`}
          open={finishOpen}
          onOpenChange={(open) => {
            if (!open) {
              setDialog(undefined);
            }
          }}
          stepTitle={step.title || step.id}
          finish={finish}
          draft={draft}
          onDraftChange={setDraft}
          findings={projection.findings?.open ?? []}
          findingsRead={{
            reading: readingProjection,
            retry: () => void queryClient.refetchQueries(projectionRead),
          }}
          history={findingsHistory.data}
          rechecked={kept}
          artifactOptions={enrichedArtifactOptions}
          artifactCreation={artifactCreation}
          gateActionFor={gateAction ? finishGateAction : undefined}
          {...(gateDocument ? { gateDocument } : {})}
          {...(finishGateTask ? { gateTask: finishGateTask } : {})}
          producesTasks={step.produces === 'tasks'}
          pending={commands.finish.isPending}
          error={commands.finish.error}
          onSubmit={submitFinish}
          uncommitted={uncommittedArtifacts(git.state, draft.artifacts)}
          {...(canCommit
            ? {
                onCommitFirst: () => {
                  setDialog(undefined);
                  setCommitting(true);
                },
              }
            : {})}
          {...(links.findings
            ? {
                onOpenFindings: (ids: readonly string[]) => {
                  setDialog(undefined);
                  links.findings?.(ids.length > 0 ? [ids] : undefined);
                },
              }
            : {})}
        />
      ) : null}
      <CommitPanel
        specId={subject.specId}
        open={committing}
        onOpenChange={setCommitting}
        defaultMessage={(count) =>
          t('git.commit.defaultMessage', {
            title: [step?.title, subject.specId].find(Boolean),
            count,
          })
        }
      />
      {actions.return ? (
        <ReturnStepDialog
          open={dialog === 'return'}
          onOpenChange={(open) => !open && setDialog(undefined)}
          {...(step ? { currentTitle: step.title || step.id } : {})}
          targets={actions.return.targets}
          pending={commands.returnTo.isPending}
          error={commands.returnTo.error}
          specId={subject.specId}
          onSubmit={({ step: target, reason }) =>
            commands.returnTo.mutate(
              { step: target, ...(reason ? { reason } : {}) },
              { onSuccess: () => setDialog(undefined) },
            )
          }
        />
      ) : null}
    </>
  );
}
