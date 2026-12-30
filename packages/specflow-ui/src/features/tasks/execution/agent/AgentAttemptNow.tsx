import { useEffect, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { ArrowLeftRight, CircleStop } from 'lucide-react';
import { Button, Collapsible, InlineNote, Typography } from '@nevo/ui';
import type { ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';
import type {
  AgentAttemptView,
  AgentStepExecutionResult,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import { COMMIT_STALLED_MS, GitOperationLine, UnlessGitOperation, useStalled } from '../../../git';
import { useCheckoutGitState, useGitOperationHolding } from '../../../git/read-model';
import type { WorkflowSubjectRef } from '../api';
import { actorLabel, agentOfActor, formatWhen, humanizeId, transitionLabel } from '../presentation';
import { gitOperationOf } from './agentOption';
import { useAgentTitles } from './modelTitles';
import type { NowLinks } from '../StartBlockerLines';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import { workflowRefusalKey, workflowRefusalOf } from '../refusal';
import { TextAction } from '../../../../shared/actions';
import { KeptDocuments } from './KeptDocuments';
import { LimitCheck, SessionLink, providerLimitsSource } from '../../../sessions';
import { useCheckContinueAgain } from './useCheckContinueAgain';
import {
  agentStageOf,
  continueRefusal,
  openTaskChangeOf,
  continuableAttemptOf,
  needsPolling,
  ownRefusal,
  providerChecking,
  shownContinueRefusal,
  waitsForAnswer,
} from './agentAttempt';
import { OPERATION_POLL_MS, usePolling } from './usePolling';
import { useSessionFacts } from './useSessionFacts';
import { AttemptCommitNote } from './AttemptCommitNote';
import { mayNotCheckOutcome } from './checkTurnOutcome';
import { TakeOverDialog } from './TakeOverDialog';
import { ContinueDialog } from './ContinueDialog';
import { ContinueRefused } from './ContinueRefused';
import { useOpenSession } from './useOpenSession';
import { useStartedSessionIntent } from './startedSessionIntent';
import { useNowStale, useStaleReason } from '../now/nowStale';
import {
  useConfirmationAttemptCommit,
  useFinishedAttemptCommit,
  useHeldAttemptCommit,
  type AttemptCommitHold,
} from './useAttemptCommit';
import {
  ConfirmApplies,
  NotDeliveredMessages,
  SavedFeedback,
  SeeCurrentContent,
} from './ConfirmationParts';
import { ResultArtifactsList } from './ResultArtifactsList';
import { useResultConfirmation } from './useResultConfirmation';
import { useHeldSuspension } from './useHeldSuspension';
import { LastHandoff } from '../progress/LastHandoff';
import { handoffCommitOf, type HandoffCommit } from '../progress/handoffView';
import { useAgentAttemptCommands } from './useAgentAttemptCommands';
import { NowExecutor } from '../NowExecutor';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { stopCauseText } from './stopCause';
import { agentNameParts } from '../../../../shared/agents/agentDisplayName';
import { productIcons } from '../../../../shared/product-icons';
import { RowCommands, type RowCommand } from '../now/TaskWorkRow';
import { StateHint } from '../now/StateHint';
import { UnknownStatusLine } from '../now/UnknownStatusLine';
import {
  interruptUnavailableHint,
  limitHint,
  ownLimitHold,
  resumeRefused as refusedResume,
  stoppedLead,
  useExhaustedLimit,
} from './switchAgent';
import { useSwitchAgentDialog, type SwitchRequest } from './SwitchAgentDialog';

const MONO = 'font-mono text-content-primary [overflow-wrap:anywhere]';
const STRONG = 'font-medium text-content-primary';
const CODE = <span className={MONO} />;

/** What the agent's working Turn waits for from the owner (`turn.waitingForOwner`). */
interface WaitingForOwner {
  readonly kind?: 'question' | 'permission';
}

/**
 * The Turn waits for the owner: the projection's `waitingForOwner`, else the Session's own state
 * (`attention`: a question or permission is pending) while the projection does not carry it.
 */
function waitingForOwnerOf(
  view: AgentAttemptView,
  sessionStatus: string | undefined,
): WaitingForOwner | undefined {
  const projected = view.turn.waitingForOwner;
  if (projected) {
    return { kind: projected.kind };
  }

  return sessionStatus === 'attention' ? {} : undefined;
}

/** What an agent's attempt (or its result waiting for the owner) adds to the Now block. */
export interface AgentNow {
  /** Who works on the step: the shared executor row (agent, the state of its work, its Session). */
  readonly executor?: ReactNode;
  readonly note: ReactNode;
  readonly actions?: ReactNode;
  readonly dialogs?: ReactNode;
  /** The ⋯ menu stays only while the agent works or has stopped; a stop waiting for proof locks it. */
  readonly keepsMenu: boolean;
  /** The proposal replaces the last hand-off while the owner decides. */
  readonly showHandoff: boolean;
  /** What the attempt that handed over committed, said in the Last hand-off row. */
  readonly handoffCommit?: HandoffCommit;
  /**
   * The agent's process runs (working, or stopping): the Now's state line leads with the
   * in-progress status mark, as a Task in progress does everywhere.
   */
  readonly activity?: 'agent-working' | 'agent-stopping';
}

/**
 * The take-over dialog with the title of the agent's Session and the agent's uncommitted work as
 * the checkout's Git state names it now (the attempt's `paths`, the same files the Repository block
 * counts as the agent's work). Opening the dialog reads that state again; until a read made since
 * it opened answers (browser clock only), and while it cannot tell the files apart (`incompleteCause`),
 * the dialog names no files.
 */
function TakeOverDialogFor({
  specId,
  attemptId,
  recorded,
  openedAt,
  sessionId,
  gone,
  ...dialog
}: Omit<
  React.ComponentProps<typeof TakeOverDialog>,
  'session' | 'sessionNamed' | 'sessionGone' | 'paths' | 'open'
> & {
  readonly specId: string;
  readonly attemptId: string;
  /** This Project has the record of the attempt, which its files are told apart by. */
  readonly recorded: boolean;
  /** When the owner opened the dialog (`Date.now()`); `undefined` while it is closed. */
  readonly openedAt: number | undefined;
  readonly sessionId: string;
  readonly gone: boolean;
}) {
  const { t } = useTranslation();
  const { specificationApi } = useAppServices();
  const workspace = useSpecificationWorkspace(specId, specificationApi).data;
  const git = useCheckoutGitState(specId);
  const open = openedAt !== undefined;
  const { refetch } = git;
  useEffect(() => {
    if (open) {
      void refetch();
    }
  }, [open, refetch]);
  // An incomplete state cannot tell the attempt's files apart: as unknown as an unread one.
  const current =
    recorded &&
    git.state !== undefined &&
    !git.state.incompleteCause &&
    open &&
    git.dataUpdatedAt >= openedAt;
  const paths = current
    ? (git.state?.attempts.find((entry) => entry.attemptId === attemptId)?.paths ?? [])
    : undefined;
  const named = workspace?.sessions.find((session) => session.id === sessionId)?.title;
  const sessionTitle = named ?? t('workflowExecution.agentAttempt.takeOverDialog.agentSession');

  return (
    <TakeOverDialog
      {...dialog}
      open={open}
      paths={paths}
      mayRunElsewhere={!recorded}
      specId={specId}
      sessionGone={gone}
      sessionNamed={named !== undefined}
      session={
        gone ? (
          <span className="text-content-muted line-through">{sessionTitle}</span>
        ) : (
          <SessionLink sessionId={sessionId} title={sessionTitle} />
        )
      }
    />
  );
}

/** The note of a commit from when it stalls, which it counts itself from when it was mounted. */
function OnceStalled({ children }: { readonly children: ReactNode }) {
  return <div hidden={!useStalled(COMMIT_STALLED_MS)}>{children}</div>;
}

/** Why SpecFlow did not accept the agent's result, one reason per line in plain words. */
function RefusalReasons({
  refusal,
}: {
  readonly refusal: NonNullable<NonNullable<AgentAttemptView['proposal']>['refusal']>;
}) {
  const { t } = useTranslation();
  const paths = refusal.paths ?? [];
  const key = (
    {
      WORKFLOW_UNDECLARED_CHANGES: 'undeclared',
      WORKFLOW_UNREGISTERED_DOCUMENTS: 'unregistered',
      WORKFLOW_ENGINE_FILE_EDITED: 'engineFile',
      WORKFLOW_PROJECT_CONFIG_EDITED: 'projectConfig',
      WORKFLOW_NESTED_REPOSITORY: 'nested',
    } as const
  )[refusal.code as 'WORKFLOW_UNDECLARED_CHANGES'];
  const general = (
    {
      WORKFLOW_GATE_UNSATISFIED: 'gate',
      WORKFLOW_TASKS_OPEN: 'tasksOpen',
      WORKFLOW_TASKS_UNDECIDED: 'tasksUndecided',
      WORKFLOW_NOTES_OPEN: 'notesOpen',
    } as const
  )[refusal.code as 'WORKFLOW_GATE_UNSATISFIED'];

  return (
    <ul className="mt-1 grid list-disc gap-0.5 pl-5">
      {key && paths.length > 0 ? (
        paths.map((path) => (
          <li key={path}>
            <Trans
              i18nKey={`workflowExecution.agentAttempt.refused.${key}`}
              values={{ path }}
              components={{ code: CODE }}
            />
          </li>
        ))
      ) : (
        <li>
          {general ? (
            t(`workflowExecution.agentAttempt.refused.${general}`)
          ) : (
            <>
              {t('workflowExecution.agentAttempt.refused.other')}{' '}
              <span className={MONO}>({refusal.code})</span>
            </>
          )}
        </li>
      )}
    </ul>
  );
}

/**
 * The Now block of a step an agent runs (workflow-execution.md "While the agent works", "After the
 * agent stops" and "Pending owner confirmation"): the position line with the agent's Session, the
 * note that explains the state, and the actions the owner has: Stop agent, Check outcome, Continue
 * or Retry start, Confirm and Reject. The note puts what resolves a blocker inside it; the action row
 * holds the main action and at most one secondary.
 *
 * A Return during the attempt is a request (`returnRequest`): the step goes back once the agent's
 * process is proven ended. Take over (`takeOver`) joins Continue once it is.
 */
export function useAgentAttemptNow(input: {
  readonly headingId: string;
  readonly subject: WorkflowSubjectRef;
  readonly projection: WorkflowActionProjection;
  readonly links: NowLinks;
  /** Opens the owner's Commit panel: Commit as owner… after an interrupted attempt's commit failed. */
  readonly openCommit?: () => void;
}): AgentNow | undefined {
  const { t } = useTranslation();
  // Switch agent… outlives the stopped state that opens it (its interrupt ends that state).
  const switching = useSwitchAgentDialog(input.subject);
  const parts = useAgentAttemptNowParts({ ...input, openSwitch: switching.open });
  const now =
    switching.dialog && parts
      ? {
          ...parts,
          dialogs: (
            <>
              {parts.dialogs}
              {switching.dialog}
            </>
          ),
        }
      : switching.dialog
        ? { note: null, keepsMenu: true, showHandoff: true, dialogs: switching.dialog }
        : parts;
  // The Last hand-off keeps the commit of the attempt that handed over, also while the next step
  // runs: one line in every state ("Work committed · 4bd0b9e").
  const handoffCommit = handoffCommitOf(
    t,
    useFinishedAttemptCommit(input.subject, input.projection),
  );
  if (now?.showHandoff === false || now?.handoffCommit || !handoffCommit) {
    return now;
  }

  return now
    ? { ...now, handoffCommit }
    : { note: null, keepsMenu: true, showHandoff: true, handoffCommit };
}

function useAgentAttemptNowParts({
  subject,
  projection,
  links,
  headingId,
  openSwitch,
  openCommit,
}: {
  readonly headingId: string;
  readonly subject: WorkflowSubjectRef;
  readonly projection: WorkflowActionProjection;
  readonly links: NowLinks;
  readonly openSwitch: (request: SwitchRequest) => void;
  readonly openCommit?: () => void;
}): AgentNow | undefined {
  const { position, agentAttempt: view, actions } = projection;
  // A stale page changes nothing: Stop, Continue, Take over and Check outcome wait for a read (F6).
  const stale = useNowStale();
  const staleReason = useStaleReason();
  const attemptCommit = useFinishedAttemptCommit(subject, projection);
  const confirmationCommit = useConfirmationAttemptCommit(subject, projection);
  // A Continue or Retry start that went through opens the Session the agent now works in. Closing
  // the Continue dialog while it is sent, leaving or switching the subject withdraws it.
  const openSession = useOpenSession();
  const continueIntent = useStartedSessionIntent<AgentStepExecutionResult>(
    `${subject.specId}:${subject.taskId ?? ''}`,
    (result) => openSession?.(result.sessionId),
  );
  const { t, i18n } = useTranslation();
  const { managedSessionsApi } = useAppServices();
  const now = useNow();
  const commands = useAgentAttemptCommands(subject, headingId, continueIntent);
  const checkAgain = useCheckContinueAgain(commands);
  const limitsSource = providerLimitsSource(managedSessionsApi, subject.specId, checkAgain.check);
  const titles = useAgentTitles(subject.specId);
  const sessionFacts = useSessionFacts(subject.specId, view?.sessionId ?? '');
  // A stop at the provider's limit: whether that limit is still exhausted now (the picker's reading).
  const exhausted = useExhaustedLimit(subject.specId, view?.turn.end, view?.provider, now);
  // Task titles for the kept documents ("Kept so far: Sign-in screen: task.md"): the Tasks of the
  // Specification, and the drafts this attempt produced.
  const { specificationApi } = useAppServices();
  const specTasks = useSpecificationWorkspace(subject.specId, specificationApi).data?.taskGroups;
  const taskTitle = (taskId: string): string | undefined =>
    [
      view?.work.changes?.tasks.find((task) => task.id === taskId)?.title,
      specTasks?.flatMap((group) => group.tasks).find((task) => task.id === taskId)?.title,
    ].find((title) => title !== undefined && title !== '');
  // The attempt whose commit holds the specification's workflow: this subject's or another's.
  const heldStepTitle = (hold: AttemptCommitHold) =>
    hold.subject.taskId !== undefined && hold.subject.taskId !== subject.taskId
      ? t('workflowExecution.attemptCommit.stepOfTask', {
          step: hold.stepTitle || hold.step,
          task: taskTitle(hold.subject.taskId) ?? hold.subject.taskId,
        })
      : hold.stepTitle || hold.step;
  const held = useHeldAttemptCommit(projection, heldStepTitle);
  const holdTarget: WorkflowSubjectRef = held
    ? {
        specId: held.hold.subject.specId,
        ...(held.hold.subject.taskId !== undefined ? { taskId: held.hold.subject.taskId } : {}),
      }
    : subject;
  const holdCommands = useAgentAttemptCommands(holdTarget, headingId);
  const heldNote = held ? (
    <AttemptCommitNote
      specId={holdTarget.specId}
      commit={held.view}
      retrying={holdCommands.retryCommit.isPending}
      error={holdCommands.retryCommit.error}
      onRetry={() =>
        holdCommands.retryCommit.mutate({ step: held.hold.step, attempt: held.hold.attempt })
      }
    />
  ) : null;
  // The confirmation's own note already speaks for its attempt's commit.
  const heldElsewhere =
    held !== undefined &&
    !(
      position.kind === 'awaiting-confirmation' &&
      held.hold.subject.taskId === subject.taskId &&
      held.hold.step === position.step.id &&
      held.hold.attempt === position.attempt.number
    );
  // A Continue refused only because the Runtime was still checking the provider passes by itself:
  // the block reads again, and the refusal gives way to what the new read says (the projection
  // carries the provider's readiness itself, `checking` included).
  const continueChecking =
    commands.continueAttempt.isError &&
    providerChecking(workflowRefusalOf(commands.continueAttempt.error).agent);
  usePolling(needsPolling(projection) || continueChecking, async () => {
    await commands.refresh();
    if (continueChecking) {
      commands.continueAttempt.reset();
    }
  });
  // Git holds every start alike: the operation is said once, in place of what it refuses. The
  // projection may have met an operation the Git state never saw: it is read until both agree.
  const operationNow = useGitOperationHolding(subject.specId, 'runWithAgent');
  const operationRead = gitOperationOf(view?.continue);
  const nextAgent =
    position.kind === 'ready' || position.kind === 'not-started' ? position.next.agent : undefined;
  const operation = operationNow ?? operationRead;
  const takeOverHeld = useGitOperationHolding(subject.specId, 'confirm') !== undefined;
  usePolling(
    operationNow === undefined &&
      [view?.continue, nextAgent, actions.handToAgent?.agent].some(
        (option) => gitOperationOf(option) !== undefined,
      ),
    commands.refresh,
    OPERATION_POLL_MS,
  );
  // Confirm and Reject, the same in the agent's Session (its notice reuses this owner).
  const confirmation = useResultConfirmation({ projection, commands, size: 'sm' });
  // A suspension the agent proposed with unfinished work waits for the same decision (#328).
  const suspension = useHeldSuspension({ subject, projection, commands });
  /** When the owner opened the take-over dialog; `undefined` while it is closed. */
  const [takeOverOpenedAt, setTakeOverOpenedAt] = useState<number | undefined>();
  const setTakingOver = (open: boolean) => setTakeOverOpenedAt(open ? Date.now() : undefined);
  const [continuingWithNote, setContinuingWithNote] = useState(false);
  const when = (at: string, timeOnlyToday = false) =>
    formatWhen(t, at, i18n.language, { timeOnlyToday });
  // The agent as every screen names it: its Session's titles, else the catalogue's.
  const agentOf = (provider: string, sessionId: string, model?: string) => {
    const session = titles.session?.(sessionId);

    return {
      provider,
      model,
      providerTitle: session?.providerTitle,
      modelTitle: session?.modelTitle,
      effort: session?.effort,
      catalogue: titles.catalogue,
    };
  };

  // The Task, so the row's `⋯` is named after it ("More for ‹title›"), as on the Specification.
  const subjectTitle = subject.taskId ? taskTitle(subject.taskId) : undefined;
  // Who works on the step and how its work stands: the Specification NOW's agent-work row, its
  // state named as the Specification's `activeWorks` names it (owner, 2026-12-11). The attempt's
  // decisions are the row's commands, never a second action row.
  const row = (
    state: ActiveWorkState,
    at: string,
    view: AgentAttemptView,
    options: Omit<
      React.ComponentProps<typeof NowExecutor>,
      'agent' | 'state' | 'at' | 'sessionId' | 'sessionGone' | 'subject' | 'primary'
    > & { readonly primary?: boolean } = {},
  ) => (
    <NowExecutor
      // The attempt's recorded titles first ("Claude Code"), as the Specification's row reads them.
      agent={{
        ...agentOf(view.provider, view.sessionId, view.model),
        ...(position.kind === 'active' && position.attempt.actor.class === 'agent'
          ? agentOfActor(position.attempt.actor, titles)
          : {}),
        provider: view.provider,
      }}
      state={state}
      at={at}
      sessionId={view.sessionId}
      sessionGone={ownRefusal(view.continue) === 'session-gone'}
      subject={subjectTitle}
      {...options}
      primary={options.primary ?? false}
    />
  );
  // Stop acts on this agent's attempt in its Session: the row's `⋯`, as on the Specification.
  const stopOf = (attemptId: string) => ({
    onPress: () => commands.stop.mutate(attemptId),
    busy: commands.stop.isPending,
  });

  if (position.kind === 'awaiting-confirmation' && confirmation) {
    const { attempt, proposal } = position;
    const sessionId = attempt.actor.class === 'agent' ? attempt.actor.details.sessionId : undefined;
    const provider = attempt.actor.class === 'agent' ? attempt.actor.details.provider : undefined;
    const finished = when(attempt.endedAt ?? attempt.startedAt);
    // Confirm and Reject wait while the commit of the agent's work runs or failed; the one note below
    // says why for both.
    const { result, failed } = confirmation;
    // A made commit is one line of the result; a running or failed one keeps its own note.
    const committed = handoffCommitOf(t, confirmationCommit);
    const committedLine = committed?.line;
    const committedChanges = committed?.changes;
    const decisions = confirmation.actions;
    const reviewResult = links.reviewResult
      ? () => links.reviewResult?.({ step: position.step.id, attempt: attempt.number, result })
      : undefined;
    // An answer that came back leads to what is decided now, beside the reason.
    const line =
      confirmation.decideAgain && reviewResult ? (
        <>
          {confirmation.line} <SeeCurrentContent onOpen={reviewResult} />
        </>
      ) : (
        confirmation.line
      );
    const inRow = Boolean(sessionId && provider);

    return {
      executor:
        sessionId && provider ? (
          <NowExecutor
            agent={{
              ...agentOf(provider, sessionId),
              ...(attempt.actor.class === 'agent' ? agentOfActor(attempt.actor, titles) : {}),
            }}
            state={confirmation.saved ? 'answer-saved' : 'awaiting-confirmation'}
            title={confirmation.status}
            line={line}
            at={attempt.endedAt ?? attempt.startedAt}
            sessionId={sessionId}
            // Confirm and Reject lead; the Session is the row's `⋯`.
            sessionInMenu
            actions={decisions}
            primary={false}
            subject={subjectTitle}
          />
        ) : (
          // No Session to name: the quiet position line, as for a person's attempt.
          <Typography as="p" variant="body-sm" className="text-content-muted">
            {line ? (
              <>
                {confirmation.status} · {line}
              </>
            ) : (
              t('workflowExecution.confirmation.line', { at: finished })
            )}
          </Typography>
        ),
      note: (
        <div className="grid gap-3">
          {confirmation.savedFeedback ? (
            <SavedFeedback feedback={confirmation.savedFeedback} />
          ) : null}
          {/* The agent's result is the hand-off waiting for the owner, until they answered it. */}
          <LastHandoff
            heading={t('workflowExecution.confirmation.resultHeading')}
            outcome={result}
            lines={[
              attempt.actor.class === 'agent' ? actorLabel(t, attempt.actor, {}, titles) : '',
              finished,
            ].filter(Boolean)}
            {...(proposal.feedback?.trim() && links.feedback
              ? {
                  onOpenFeedback: () =>
                    links.feedback?.({ step: position.step.id, attempt: attempt.number }),
                }
              : {})}
            {...(committedLine ? { commit: committedLine } : {})}
            {...(committedChanges && links.changes
              ? {
                  onViewChanges: {
                    sha: committedChanges.source.sha,
                    open: () => links.changes?.(committedChanges),
                  },
                }
              : {})}
            tone={confirmation.saved ? 'answered' : 'waiting'}
          />
          <ResultArtifactsList
            artifacts={proposal.artifacts}
            openDocumentFor={
              links.document
                ? (path) =>
                    links.canOpenDocument?.(path) ? () => links.document?.(path) : undefined
                : undefined
            }
          />
          {reviewResult && !confirmation.decideAgain ? (
            <TextAction chevron="navigate" className="w-fit text-body-sm" onClick={reviewResult}>
              {t('workflowExecution.sessionNotice.result.reviewFullResult')}
            </TextAction>
          ) : null}
          {confirmation.onlyReject || confirmation.saved ? null : (
            <ConfirmApplies confirmation={position} links={links} />
          )}
          {position.notDelivered?.length ? (
            <NotDeliveredMessages
              messages={position.notDelivered}
              {...(confirmation.rejectWith
                ? {
                    onSendBack: () =>
                      confirmation.rejectWith?.(position.notDelivered!.join('\n\n')),
                  }
                : {})}
            />
          ) : null}
          {heldElsewhere ? (
            confirmation.saved && held.view.state === 'pending' ? (
              // The row says that the answer waits for this commit; Retry commit once it stalls.
              <OnceStalled key={held.hold.attemptId}>{heldNote}</OnceStalled>
            ) : (
              heldNote
            )
          ) : null}
          {confirmationCommit && !committedLine ? (
            <AttemptCommitNote
              specId={subject.specId}
              commit={confirmationCommit}
              retrying={commands.retryCommit.isPending}
              error={commands.retryCommit.error}
              onRetry={() =>
                commands.retryCommit.mutate({ step: position.step.id, attempt: attempt.number })
              }
            />
          ) : null}
          {confirmation.confirmRefused ? (
            <InlineNote tone="attention">{confirmation.confirmRefused}</InlineNote>
          ) : null}
          {failed ? <WorkflowRefusalAlert error={failed} specId={subject.specId} /> : null}
        </div>
      ),
      // In the row when there is one; else the Now's action row.
      actions: inRow ? false : decisions,
      dialogs: confirmation.dialog,
      keepsMenu: true,
      showHandoff: false,
    };
  }

  // The owner interrupted the step's last attempt (ADR 0036): the step waits, ready to continue, and
  // Run with agent (the Now's own primary) continues it in a new Session once its work is committed.
  const interruptedAttempt = projection.interrupted;
  if (
    interruptedAttempt &&
    position.kind !== 'active' &&
    position.kind !== 'awaiting-confirmation'
  ) {
    const { commit } = interruptedAttempt;
    const by = agentNameParts(
      agentOf(interruptedAttempt.provider, '', interruptedAttempt.model),
    ).provider;
    const sha = commit.sha?.slice(0, 7) ?? '';
    // A set-aside or discard (ADR 0037): the agent's files are secured (recoverable), SpecFlow's
    // records committed. Its snapshot runs first: while that waits, its retry secures again.
    const secured =
      interruptedAttempt.work === 'set-aside' || interruptedAttempt.work === 'discard'
        ? interruptedAttempt.work
        : undefined;
    const setAside = secured === 'set-aside';
    const securedDone = setAside
      ? t('switchAgent.ready.setAside')
      : t('switchAgent.ready.discarded');
    const secureWaits =
      secured !== undefined &&
      (commit.action === 'work-set-aside' || commit.action === 'work-discard');
    const workLine = secureWaits ? (
      commit.state === 'pending' ? (
        setAside ? (
          t('switchAgent.ready.setAsidePending')
        ) : (
          t('switchAgent.ready.discardPending')
        )
      ) : commit.state === 'failed' ? (
        <Trans
          i18nKey={
            setAside ? 'switchAgent.ready.setAsideFailed' : 'switchAgent.ready.discardFailed'
          }
          values={{ code: commit.code ?? '' }}
          components={{ code: CODE }}
        />
      ) : (
        securedDone
      )
    ) : secured !== undefined && commit.state === 'committed' ? (
      securedDone
    ) : secured !== undefined && commit.state === 'failed' ? (
      <Trans
        i18nKey={
          setAside
            ? 'switchAgent.ready.recordsCommitFailedSetAside'
            : 'switchAgent.ready.recordsCommitFailed'
        }
        values={{ code: commit.code ?? '' }}
        components={{ code: CODE }}
      />
    ) : secured !== undefined && commit.state === 'pending' ? (
      setAside ? (
        t('switchAgent.ready.recordsPendingSetAside')
      ) : (
        t('switchAgent.ready.recordsPending')
      )
    ) : commit.state === 'committed' && commit.by === 'owner' ? (
      <Trans
        i18nKey="switchAgent.ready.committedByOwner"
        values={{ sha }}
        components={{ code: CODE }}
      />
    ) : commit.state === 'committed' ? (
      commit.files !== undefined ? (
        <Trans
          i18nKey="switchAgent.ready.committed"
          values={{ sha, count: commit.files }}
          components={{ code: CODE }}
        />
      ) : (
        <Trans
          i18nKey="switchAgent.ready.committedNoCount"
          values={{ sha }}
          components={{ code: CODE }}
        />
      )
    ) : commit.state === 'pending' ? (
      t('switchAgent.ready.pending')
    ) : commit.state === 'failed' ? (
      <Trans
        i18nKey="switchAgent.ready.commitFailed"
        values={{ code: commit.code ?? '' }}
        components={{ code: CODE }}
      />
    ) : (
      t('switchAgent.ready.none')
    );

    // Retry commit leads; the owner's own commit (ADR 0029's recovery) is in the ⋯.
    const retry = (
      <div className="flex flex-wrap items-center gap-2" data-now-interrupted-actions="">
        <RowCommands
          commands={[
            {
              id: 'retry-commit',
              label: secureWaits
                ? setAside
                  ? t('switchAgent.ready.retrySetAside')
                  : t('switchAgent.ready.retryDiscard')
                : t('switchAgent.ready.retryCommit'),
              icon: productIcons.commit,
              onPress: () =>
                commands.retryCommit.mutate({
                  step: interruptedAttempt.step,
                  attempt: interruptedAttempt.attempt,
                }),
              act: true,
              busy: commands.retryCommit.isPending,
            },
            // Committing the files yourself would contradict a set-aside or discard: only its retry.
            ...(openCommit && secured === undefined
              ? [
                  {
                    id: 'commit-as-owner',
                    label: t('switchAgent.ready.commitAsOwner'),
                    icon: productIcons.commit,
                    onPress: openCommit,
                    act: true,
                    inMenu: true,
                  } satisfies RowCommand,
                ]
              : []),
          ]}
          primary
          stale={stale}
        />
      </div>
    );

    return {
      note: (
        <div className="grid gap-2" data-now-interrupted={commit.state}>
          <InlineNote
            tone={commit.state === 'failed' ? 'danger' : 'info'}
            icon={commit.state === 'pending' ? 'loader' : productIcons.commit}
            {...(commit.state === 'failed' ? { role: 'alert' } : {})}
          >
            <span className={STRONG}>
              {t('switchAgent.ready.title', { attempt: interruptedAttempt.attempt, agent: by })}
            </span>{' '}
            {workLine}{' '}
            {commit.state === 'failed' || commit.state === 'pending'
              ? secureWaits
                ? setAside
                  ? t('switchAgent.ready.runWaitsSetAside', { attempt: interruptedAttempt.attempt })
                  : t('switchAgent.ready.runWaitsDiscard', { attempt: interruptedAttempt.attempt })
                : secured !== undefined
                  ? t('switchAgent.ready.runWaitsRecords', { attempt: interruptedAttempt.attempt })
                  : t(
                      // Commit as owner… is named only where it is offered.
                      openCommit ? 'switchAgent.ready.runWaits' : 'switchAgent.ready.runWaitsRetry',
                      { attempt: interruptedAttempt.attempt },
                    )
              : t('switchAgent.ready.next')}
          </InlineNote>
          {commit.state !== 'failed' ? null : secureWaits ? (
            retry
          ) : (
            <UnlessGitOperation specId={subject.specId}>{retry}</UnlessGitOperation>
          )}
          {commands.retryCommit.isError ? (
            <WorkflowRefusalAlert error={commands.retryCommit.error} specId={subject.specId} />
          ) : null}
        </div>
      ),
      keepsMenu: true,
      showHandoff: true,
    };
  }

  if (heldElsewhere && (!view || position.kind !== 'active')) {
    // One notice for the whole block: nothing of the workflow changes until the commit ran.
    return { note: heldNote, keepsMenu: true, showHandoff: true };
  }

  if (!view || position.kind !== 'active') {
    // A made commit is a line of the Last hand-off; a failed one keeps its note and Retry commit.
    const handoffCommit = handoffCommitOf(t, attemptCommit);
    if (handoffCommit) {
      return { note: null, keepsMenu: true, showHandoff: true, handoffCommit };
    }

    return attemptCommit
      ? {
          note: (
            <AttemptCommitNote
              specId={subject.specId}
              commit={attemptCommit}
              retrying={commands.retryCommit.isPending}
              error={commands.retryCommit.error}
              onRetry={() =>
                attemptCommit.state === 'failed'
                  ? commands.retryCommit.mutate({
                      step: attemptCommit.step,
                      attempt: attemptCommit.attempt,
                    })
                  : undefined
              }
            />
          ),
          keepsMenu: true,
          showHandoff: true,
        }
      : undefined;
  }

  const stepTitle = position.step.title;
  const stage = agentStageOf(view);
  const attempt = position.attempt.number;
  const sent = { step: view.step, attempt: view.attempt };
  const failed = commands.stop.isError
    ? commands.stop.error
    : commands.continueAttempt.isError
      ? commands.continueAttempt.error
      : commands.checkOutcome.isError &&
          // "Still unknown" is not true any more once the attempt shows another state.
          (stage.stage === 'unknown' ||
            !workflowRefusalOf(commands.checkOutcome.error).stillUnknown)
        ? commands.checkOutcome.error
        : undefined;
  const failedStillUnknown = workflowRefusalOf(failed).stillUnknown === true;
  const canTakeOver = view.takeOver.kind === 'available';
  const takeOverDialog = canTakeOver ? (
    <TakeOverDialogFor
      specId={subject.specId}
      attemptId={view.attemptId}
      recorded={view.turn.state !== 'unrecorded'}
      sessionId={view.sessionId}
      gone={ownRefusal(view.continue) === 'session-gone'}
      openedAt={takeOverOpenedAt}
      onOpenChange={setTakingOver}
      stepTitle={stepTitle}
      nextAttempt={attempt + 1}
      pending={commands.takeOver.isPending}
      error={commands.takeOver.error}
      onConfirm={() => commands.takeOver.mutate(sent, { onSuccess: () => setTakingOver(false) })}
    />
  ) : null;
  const returnRequest = view.returnRequest;
  // The target's title, never its id; the Return menu is gone while the request waits.
  const returnTarget =
    actions.return?.targets.find((target) => target.step === returnRequest?.to)?.title ??
    t('workflowExecution.agentAttempt.earlierStep');

  if (returnRequest?.state === 'requested') {
    // The Return waits for proof that the agent's process ended; Stop again only when stopping failed.
    const stopFailed = returnRequest.stop === 'failed';
    const applies = returnRequest.appliesOn === 'next-action';

    return {
      // Stopping for the return, as the Specification's row says it; once stopped, interrupted
      // (the owner's next action applies the return). The note under the block says the return.
      executor: row(
        applies ? 'stopped' : 'stopping',
        applies ? (view.turn.endedAt ?? view.turn.boundAt) : view.turn.boundAt,
        view,
        {
          actions: stopFailed ? (
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={CircleStop}
              onClick={() => commands.stop.mutate(view.attemptId)}
              disabled={commands.stop.isPending || stale}
              {...staleReason}
              aria-busy={commands.stop.isPending}
            >
              {t('workflowExecution.agentAttempt.stopAgain')}
            </Button>
          ) : applies ? undefined : (
            <Button variant="secondary" size="sm" disabled aria-busy>
              {t('workflowExecution.agentAttempt.returning')}
            </Button>
          ),
        },
      ),
      note: (
        <div className="grid gap-2">
          {stopFailed ? (
            <InlineNote tone="attention" role="alert">
              {t('workflowExecution.agentAttempt.returnStopFailed', { target: returnTarget })}
            </InlineNote>
          ) : (
            <InlineNote tone="info" icon={applies ? undefined : 'loader'}>
              {t(
                applies
                  ? 'workflowExecution.agentAttempt.returnNextAction'
                  : 'workflowExecution.agentAttempt.returnNote',
                { target: returnTarget },
              )}
            </InlineNote>
          )}
          {failed ? <WorkflowRefusalAlert error={failed} specId={subject.specId} /> : null}
        </div>
      ),
      // Stop again and Returning… are the row's; once the agent stopped the Now's actions return.
      actions: stopFailed || !applies ? false : undefined,
      // Once the agent stopped, the owner's next action applies the return: Return in the Workflow
      // inspector, the ⋯ menu kept for the other operations.
      keepsMenu: applies,
      showHandoff: true,
    };
  }

  // The agent proposes to suspend the step with unfinished work (#328): Confirm commits it as work
  // in progress and suspends the step, Reject continues the same attempt with the owner's reason.
  if (suspension && view.proposal?.state === 'held') {
    const { held } = suspension;
    // What a proposed stash or discard takes, once checked; the unfinished work until then.
    const files = suspension.proposalFiles;

    return {
      executor: row('awaiting-confirmation', view.turn.endedAt ?? view.turn.boundAt, view, {
        actions: suspension.actions,
        commands: [...suspension.secure],
        sessionInMenu: true,
      }),
      note: (
        <div className="grid gap-2">
          {suspension.proposed === 'commit' ? (
            <>
              <InlineNote tone="attention" role="status">
                <span className={STRONG}>
                  {t('workflowExecution.suspension.title', { result: suspension.result })}
                </span>{' '}
                {t('workflowExecution.suspension.body', { count: held.count })}
                {held.feedback?.trim() ? (
                  <span className="mt-1 block">
                    {t('workflowExecution.suspension.reason', { reason: held.feedback.trim() })}
                  </span>
                ) : null}
              </InlineNote>
              {held.paths.length > 0 ? (
                <Typography as="p" variant="body-sm" className="text-content-secondary">
                  {t('workflowExecution.suspension.files', { count: held.count })}{' '}
                  <span className={MONO}>{held.paths.slice(0, 3).join(', ')}</span>
                  {held.count > 3
                    ? ` ${t('workflowExecution.suspension.more', { count: held.count - 3 })}`
                    : null}
                  {links.attempt ? (
                    <>
                      <span aria-hidden="true" className="text-content-muted">
                        {' · '}
                      </span>
                      <TextAction onClick={links.attempt}>
                        {t('workflowExecution.agentAttempt.seeAttempt')}
                      </TextAction>
                    </>
                  ) : null}
                </Typography>
              ) : null}
            </>
          ) : (
            // The agent proposed to stash or discard (#328): its reason, then one line with the
            // proposal (preselected as the primary, the others in `⋯`); the files folded.
            <>
              <InlineNote tone="attention" role="status">
                <span className={STRONG}>
                  {t('workflowExecution.suspension.title', { result: suspension.result })}
                </span>
                {held.feedback?.trim() ? ` ${held.feedback.trim()}` : null}
                <span className="mt-1 block" data-proposed-work={suspension.proposed}>
                  {suspension.proposed === 'set-aside'
                    ? t('workflowExecution.suspension.proposedSetAside', { count: files.count })
                    : t('workflowExecution.suspension.proposedDiscard', { count: files.count })}
                </span>
                {suspension.proposalUnavailable !== undefined ? (
                  <span className="mt-1 block">
                    {t('workflowExecution.suspension.proposalUnavailable', {
                      reason: suspension.proposalUnavailable,
                    })}
                  </span>
                ) : null}
              </InlineNote>
              {files.paths.length > 0 ? (
                <Collapsible density="inline" className="text-body-sm text-content-secondary">
                  <Collapsible.Trigger>
                    {t('workflowExecution.work.viewFiles', { count: files.count })}
                  </Collapsible.Trigger>
                  <Collapsible.Content>
                    <ul className="grid gap-0.5 font-mono text-body-sm text-content-secondary">
                      {files.paths.slice(0, 10).map((path) => (
                        <li key={path} className="break-all">
                          {path}
                        </li>
                      ))}
                      {files.count > Math.min(files.paths.length, 10) ? (
                        <li className="font-sans text-content-muted">
                          {t('workflowExecution.work.more', {
                            count: files.count - Math.min(files.paths.length, 10),
                          })}
                        </li>
                      ) : null}
                    </ul>
                    {links.attempt ? (
                      <TextAction onClick={links.attempt}>
                        {t('workflowExecution.agentAttempt.seeAttempt')}
                      </TextAction>
                    ) : null}
                  </Collapsible.Content>
                </Collapsible>
              ) : null}
            </>
          )}
          {suspension.failed ? (
            <WorkflowRefusalAlert error={suspension.failed} specId={subject.specId} />
          ) : null}
        </div>
      ),
      actions: false,
      dialogs: suspension.dialog,
      keepsMenu: true,
      showHandoff: true,
    };
  }

  // The agent asks to change its Task: it waits for the answer in its Session, also once its Turn
  // ended, so nothing here says that it stopped.
  const taskChange = openTaskChangeOf(view);
  if (taskChange && !(failed && stage.stage === 'working')) {
    return {
      executor: row('waiting-for-owner', taskChange.proposedAt, view, {
        asks: t('workflowExecution.agentAttempt.waiting.asks.taskChange'),
        ...(stage.stage === 'working' ? { stop: stopOf(view.attemptId) } : {}),
        primary: !stale,
      }),
      note: null,
      actions: false,
      dialogs: null,
      keepsMenu: true,
      showHandoff: true,
    };
  }

  // The agent stopped or never got its Turn: Continue or Retry start, as the agent's Session offers it.
  const continuable = continuableAttemptOf(projection);
  if (continuable) {
    const missing = continuable.stage.stage === 'session-missing';
    // The agent ended its Turn without a result: the owner answers in its Session.
    const waits =
      openSession !== undefined &&
      waitsForAnswer(continuable, shownContinueRefusal(view, commands.continueAttempt.error).shown);
    const proposal = continuable.stage.stage === 'stopped' ? continuable.stage.proposal : undefined;
    const exit = position.exits.find((candidate) => candidate.id === proposal?.transition);
    const result = exit ? transitionLabel(exit) : proposal ? humanizeId(proposal.transition) : '';
    // As the Specification's row names it: a result being applied is the agent still working;
    // stopped, refused or never started is interrupted, its note under the block says which.
    const applying = proposal?.state === 'pending';
    const rowState: ActiveWorkState = applying ? 'working' : 'stopped';
    const rowAt = missing ? view.turn.boundAt : (view.turn.endedAt ?? view.turn.boundAt);
    const stopped =
      !missing && view.turn.end
        ? stopCauseText(
            t,
            view.turn.end,
            i18n.language,
            now,
            agentNameParts(agentOf(view.provider, view.sessionId, view.model)).provider,
          )
        : undefined;
    // The projection does not read the checkout: a Continue the start refused (its baseline)
    // answers with the reason, shown here in place of a generic refusal.
    const { shown, answered: answeredRefusal } = shownContinueRefusal(
      view,
      commands.continueAttempt.error,
    );
    // Still held by the limit it stopped at: why it stopped is then the whole reason.
    const limitHold = missing ? undefined : ownLimitHold(view.turn.end, shown);
    const explanation = missing ? (
      <InlineNote tone="attention">
        <span className={STRONG}>{t('workflowExecution.agentAttempt.missing.title')}</span>{' '}
        {t('workflowExecution.agentAttempt.missing.body')}
      </InlineNote>
    ) : proposal?.state === 'refused' && proposal.refusal ? (
      <InlineNote tone="danger" role="alert">
        <span className={STRONG}>
          {t('workflowExecution.agentAttempt.refused.title', { result })}
        </span>
        <RefusalReasons refusal={proposal.refusal} />
      </InlineNote>
    ) : proposal?.state === 'pending' ? (
      <InlineNote tone="info" icon="loader">
        {t('workflowExecution.agentAttempt.applying', { result })}
      </InlineNote>
    ) : (!operation && !limitHold && continueRefusal(view)) ||
      waits ? null : view.ownerMessageWaits && view.turn.end?.cause === 'no-result' ? (
      // The agent ended its Turn itself before it got what the owner wrote or answered.
      <InlineNote tone="info">{t('workflowExecution.agentAttempt.messageWaits')}</InlineNote>
    ) : (
      <InlineNote tone="attention">
        {/* Why it stopped, from the Session's record of its Turn; the generic line without one. */}
        <span className={STRONG}>
          {stopped ? stopped.text : t('workflowExecution.agentAttempt.noResult.title')}
        </span>
        {stopped?.reset ? ` ${stopped.reset}` : null}
        {view.ownerMessageWaits ? ` ${t('workflowExecution.agentAttempt.messageWaits')}` : null}
      </InlineNote>
    );
    const continuing = commands.continueAttempt.isPending;
    const shownRefusal = ownLimitHold(view.turn.end, shown) ? undefined : shown;
    // Any limit that holds it can be checked at the provider, by whoever may see until when it holds.
    const limitCheck =
      shown?.cause === 'provider-limit' && shown.until !== undefined && view.provider !== undefined;
    const { work } = view;
    const docNames = work.documents.map((path) => path.split('/').at(-1) ?? path);
    const filePaths = [...new Set([...(work.changed?.paths ?? []), ...work.declared])].filter(
      (path) => !work.documents.includes(path) && !work.mixed.includes(path),
    );
    const kept =
      docNames.length > 0 || filePaths.length > 0 ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('workflowExecution.agentAttempt.keptLead')}{' '}
          <KeptDocuments
            paths={work.documents}
            openDocument={links.document}
            taskTitle={taskTitle}
          />
          {filePaths.length > 0
            ? t(
                docNames.length > 0
                  ? 'workflowExecution.agentAttempt.keptFiles'
                  : 'workflowExecution.agentAttempt.keptFilesOnly',
                { count: filePaths.length },
              )
            : null}
          {links.attempt ? (
            <>
              {/* A separator, so the last kept file name and the link never read as one. */}
              <span aria-hidden="true" className="text-content-muted">
                {' · '}
              </span>
              <TextAction onClick={links.attempt}>
                {t('workflowExecution.agentAttempt.seeAttempt')}
              </TextAction>
            </>
          ) : null}
        </Typography>
      ) : null;
    // The one button follows what can run now (owner, 2026-12-15 round 4): Resume agent unless it
    // is blocked (the Runtime refuses to start the agent); then Switch agent….
    // A provider the Runtime is still checking passes by itself: Resume agent keeps leading.
    const resumeRefused = shownRefusal !== undefined && !providerChecking(shownRefusal);
    const limitBlocks = limitHold !== undefined;
    // The provider refused to resume the conversation at the last Turn (ADR 0036): Switch agent…
    // leads; Resume agent stays available in the ⋯ with why (owner, #218 PR 2 option a).
    const nativeRefusal = !missing && refusedResume(view.turn.end);
    // The limit it stopped at still reads 100%: the same, as the Runtime alone refuses a start.
    const behindHint = exhausted
      ? limitHint(t, view.turn.end, exhausted, i18n.language, now)
      : nativeRefusal
        ? t('switchAgent.resumeRefusedHint')
        : undefined;
    // Waiting for an answer, the Session leads and every other command is in the ⋯.
    const lead =
      applying || waits || operation
        ? undefined
        : missing
          ? 'resume'
          : stoppedLead({
              resumeBlocked: resumeRefused || limitBlocks,
              preferSwitch: behindHint !== undefined,
              interrupt: view.interrupt,
            });
    const agentName = agentNameParts(agentOf(view.provider, view.sessionId, view.model));
    const switchRequest: SwitchRequest = {
      step: view.step,
      stepTitle,
      attempt: view.attempt,
      attemptId: view.attemptId,
      agent: [agentName.provider, agentName.model].filter(Boolean).join(' · '),
      provider: view.provider,
      ...(stopped ? { cause: stopped.text } : {}),
      ...(view.turn.end?.limit ? { limit: view.turn.end.limit.kind } : {}),
    };
    const resumeCommand: RowCommand | undefined =
      applying || operation || (resumeRefused && lead !== 'resume')
        ? undefined
        : {
            id: 'resume',
            label: continuing
              ? t('workflowExecution.agent.submitting')
              : missing
                ? t('workflowExecution.agentAttempt.retryStart')
                : waits
                  ? t('workflowExecution.agentAttempt.continueWithoutAnswer')
                  : t('workflowExecution.agentAttempt.continue'),
            // Play: the agent resumes (as every agent start and resume).
            icon: 'circle-play',
            onPress: () => {
              // A missing Turn is retried as it was; a Continue asks for an optional note first, which
              // would be the answer this one goes without.
              if (missing || waits) {
                commands.continueAttempt.mutate(sent);
              } else {
                commands.continueAttempt.reset();
                setContinuingWithNote(true);
              }
            },
            act: true,
            disabled: shownRefusal !== undefined || limitBlocks,
            busy: continuing,
            ...(limitBlocks
              ? { hint: limitHint(t, view.turn.end, limitHold, i18n.language, now) }
              : // Why it is not the lead, when it waits in the ⋯ behind Switch agent….
                behindHint && lead === 'switch' && shownRefusal === undefined
                ? { hint: behindHint }
                : {}),
            ...(lead === 'resume' ? {} : { inMenu: true }),
          };
    const switchCommand: RowCommand | undefined =
      applying || operation
        ? undefined
        : {
            id: 'switch',
            label: t('switchAgent.action'),
            icon: ArrowLeftRight,
            onPress: () => openSwitch(switchRequest),
            act: true,
            ...(view.interrupt.kind === 'unavailable'
              ? { disabled: true, hint: interruptUnavailableHint(t, view.interrupt.reason) }
              : {}),
            ...(lead === 'switch' ? {} : { inMenu: true }),
          };
    // Switch agent, set work aside… / discard work… (ADR 0037): the same switch, A's files set back
    // and kept recoverable instead of committed; only when A left work. Why it cannot run is said
    // in the dialog, read from the interrupt's check (the projection does not read the files).
    const withWork =
      !applying &&
      !operation &&
      view.interrupt.kind === 'available' &&
      view.interrupt.work === 'commit';
    const switchSecureCommands: RowCommand[] = withWork
      ? [
          {
            id: 'switch-set-aside',
            label: t('switchAgent.setAsideAction'),
            icon: 'archive',
            onPress: () => openSwitch({ ...switchRequest, secure: 'set-aside' }),
            act: true,
            inMenu: true,
          },
          {
            id: 'switch-discard',
            label: t('switchAgent.discardAction'),
            icon: 'trash',
            onPress: () => openSwitch({ ...switchRequest, secure: 'discard' }),
            act: true,
            inMenu: true,
          },
        ]
      : [];
    const checkAgainCommand: RowCommand | undefined =
      resumeRefused && !operation && !limitCheck && lead !== 'resume'
        ? {
            id: 'check-again',
            label: t('workflowExecution.agent.checkAgain'),
            icon: 'refresh',
            onPress: checkAgain.check,
            act: true,
            busy: checkAgain.checking,
            inMenu: true,
          }
        : undefined;
    const takeOverCommand: RowCommand | undefined =
      canTakeOver && !(operation && takeOverHeld)
        ? {
            id: 'take-over',
            label: t('workflowExecution.nowGrammar.takeOver'),
            icon: productIcons.ownerWorking,
            onPress: () => setTakingOver(true),
            act: true,
            inMenu: true,
          }
        : undefined;
    const leading = [resumeCommand, switchCommand].find(
      (command) => command !== undefined && command.inMenu !== true,
    );
    const rowCommands = [
      leading,
      ...[resumeCommand, switchCommand].filter((command) => command !== leading),
      ...switchSecureCommands,
      checkAgainCommand,
      takeOverCommand,
    ].filter((command): command is RowCommand => command !== undefined);

    return {
      // One button: Answer in the session while it waits for that; else Resume agent, or Switch
      // agent… while resuming is blocked; the other legal decisions and the Session in the row's
      // `⋯`. While the result is applied, the row is the working agent's: Open session.
      executor: waits
        ? row('waiting-for-owner', rowAt, view, {
            commands: rowCommands,
            sessionLabel: t('workflowExecution.agentAttempt.waiting.open.answer'),
            turnEnd: view.turn.end,
            detail: t('workflowExecution.agentAttempt.waiting.answer'),
            primary: !stale,
          })
        : row(rowState, rowAt, view, {
            commands: rowCommands,
            sessionInMenu: !applying,
            ...(operation && !applying
              ? {
                  actions: (
                    <GitOperationLine specId={subject.specId} operation={operation} size="sm" />
                  ),
                }
              : {}),
            primary: applying || leading !== undefined,
          }),
      note: (
        <div className="grid gap-2">
          {explanation}
          {returnRequest?.state === 'refused' ? (
            <InlineNote tone="attention">
              {t('workflowExecution.agentAttempt.returnRefused', {
                target: returnTarget,
                reason: returnRequest.refusal?.message ?? '',
                code: returnRequest.refusal?.code ?? '',
              })}
            </InlineNote>
          ) : null}
          {shownRefusal ? (
            <ContinueRefused
              refusal={shownRefusal}
              specId={subject.specId}
              step={stepTitle}
              // Check again is the row's `⋯` item while Switch agent… leads.
              {...(checkAgainCommand || limitCheck
                ? {}
                : { onCheckAgain: checkAgain.check, checking: checkAgain.checking })}
            />
          ) : null}
          {limitCheck ? (
            // Belongs to the reason above it, apart from the kept work.
            <div className="pb-2">
              <LimitCheck
                providerId={view.provider}
                name={agentName.provider ?? view.provider}
                limits={limitsSource}
              />
            </div>
          ) : null}
          {kept}
          {failed && !answeredRefusal ? (
            <WorkflowRefusalAlert error={failed} specId={subject.specId} />
          ) : null}
        </div>
      ),
      actions: false,
      dialogs: (
        <>
          <ContinueDialog
            open={continuingWithNote}
            onOpenChange={(open) => {
              // The owner closed it while the Continue is sent: it is not followed.
              if (!open) {
                continueIntent.cancel();
              }

              setContinuingWithNote(open);
            }}
            stepTitle={stepTitle}
            attempt={attempt}
            {...(sessionFacts.providerModeTitle
              ? { workMode: sessionFacts.providerModeTitle }
              : {})}
            pending={continuing}
            // Answered or refused, the Now block says what happened, as for a Continue without a
            // note (a refusal's reason is shown there, with Check again).
            onContinue={(note) =>
              commands.continueAttempt.mutate(
                { ...sent, ...(note !== undefined ? { note } : {}) },
                { onSettled: () => setContinuingWithNote(false) },
              )
            }
          />
          {takeOverDialog}
        </>
      ),
      keepsMenu: true,
      showHandoff: true,
    };
  }

  switch (stage.stage) {
    case 'working': {
      // A pending question or permission: the agent does nothing until the owner answers it, so
      // the row says that it waits, and for what (dogfood #189, N4).
      const waiting = waitingForOwnerOf(view, sessionFacts.status);
      if (waiting && !failed) {
        const what = waiting.kind ?? 'input';

        return {
          // Answer the question opens the Session and leads; Stop agent is the row's `⋯`.
          executor: row('waiting-for-owner', view.turn.boundAt, view, {
            ...(what === 'permission'
              ? { asks: t('workflowExecution.agentAttempt.waiting.asks.permission') }
              : {}),
            sessionLabel: t(`workflowExecution.agentAttempt.waiting.open.${what}`),
            stop: stopOf(view.attemptId),
            primary: !stale,
          }),
          note: null,
          actions: false,
          dialogs: null,
          keepsMenu: true,
          showHandoff: true,
        };
      }

      return {
        // Open session leads (the owner's primary while the agent works); Stop agent is the `⋯`.
        executor: row('working', view.turn.boundAt, view, {
          stop: stopOf(view.attemptId),
          primary: !stale,
        }),
        note: failed ? <WorkflowRefusalAlert error={failed} specId={subject.specId} /> : null,
        actions: false,
        dialogs: null,
        keepsMenu: true,
        showHandoff: true,
        activity: 'agent-working',
      };
    }

    case 'stopping':
      return {
        // As the Specification's row: Open session only while the stop is proven.
        executor: row('stopping', view.turn.boundAt, view),
        note: (
          <InlineNote tone="info" icon="loader">
            {t('workflowExecution.agentAttempt.stoppingNote', { step: stepTitle })}
          </InlineNote>
        ),
        actions: false,
        dialogs: null,
        keepsMenu: false,
        showHandoff: true,
        activity: 'agent-stopping',
      };
    case 'unknown':
      return {
        // Check outcome leads (owner, 2026-12-25), then Open session, as on the Specification's row.
        executor: row('outcome-unknown', view.turn.boundAt, view, {
          hint: <StateHint text={t('workflowExecution.nowGrammar.unknownHint')} />,
          // One line: what to do next, or why the last check did not happen.
          detail:
            failed && !failedStillUnknown ? (
              <span role="alert" className="text-status-danger">
                {t(workflowRefusalKey(workflowRefusalOf(failed)))}
              </span>
            ) : view.turn.turnId ? (
              <UnknownStatusLine checked={failedStillUnknown} />
            ) : (
              t('workflowExecution.agentAttempt.unknown.noSession')
            ),
          // Without its Session there is no Turn to ask about.
          actions: view.turn.turnId ? (
            <Button
              size="sm"
              variant={
                stale || mayNotCheckOutcome(commands.checkOutcome.error) ? 'secondary' : 'primary'
              }
              leadingIcon="refresh"
              onClick={() =>
                commands.checkOutcome.mutate({
                  sessionId: view.sessionId,
                  turnId: view.turn.turnId,
                })
              }
              disabled={commands.checkOutcome.isPending || stale}
              {...staleReason}
              aria-busy={commands.checkOutcome.isPending}
            >
              {commands.checkOutcome.isPending
                ? t('workflowExecution.agent.checkingAgain')
                : t('workflowExecution.agentAttempt.checkOutcome')}
            </Button>
          ) : undefined,
        }),
        note: null,
        actions: false,
        dialogs: null,
        keepsMenu: false,
        showHandoff: true,
      };
    case 'unrecorded':
      return {
        // Only the owner can know that no agent works on it elsewhere: Take over… asks first.
        executor: row('outcome-unknown', view.turn.boundAt, view, {
          hint: <StateHint text={t('workflowExecution.nowGrammar.unrecordedHint')} />,
          detail: <UnknownStatusLine unrecorded />,
          commands: canTakeOver
            ? [
                {
                  id: 'take-over',
                  label: t('workflowExecution.nowGrammar.takeOver'),
                  icon: productIcons.ownerWorking,
                  onPress: () => setTakingOver(true),
                  act: true,
                },
              ]
            : [],
          sessionInMenu: canTakeOver,
        }),
        note: null,
        actions: false,
        dialogs: takeOverDialog,
        keepsMenu: true,
        showHandoff: true,
      };
    case 'session-missing':
    case 'stopped':
      // Offered above (`continuableAttemptOf`); unreachable here.
      return undefined;
  }
}
