import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Icon, Spinner, useSecondaryNavigation, useWorkspaceCapabilities } from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { SessionWorkflowNoticeContext } from '../../../sessions';
import { changesStack } from '../../../git';
import { useAppServices } from '../../../../app/useAppServices';
import { TextAction } from '../../../../shared/actions';
import type { WorkflowSubjectRef } from '../../execution/api';
import { WorkflowRefusalAlert } from '../../execution/WorkflowRefusalAlert';
import { useAgentAttemptCommands } from '../../execution/agent/useAgentAttemptCommands';
import { useResultConfirmation } from '../../execution/agent/useResultConfirmation';
import { confirmGoesToLine } from '../../execution/agent/ConfirmationParts';
import { workflowHistoryKey } from '../../execution/agent/useAttemptCommit';
import { attemptChangesIn } from '../../execution/changes/commitChanges';
import { useChangesViewerOffered } from '../../execution/changes/ViewChangesAction';
import { nextStepOffer, whoLine, type NextStepStart } from './nextStep';
import { nextStepPreviewStack, type NextStepPreviewRoot } from './NextStepPreview';
import { NextStepStartButtons } from './NextStepStartButtons';
import { resultPreviewStack, type ResultPreviewRoot } from './ResultPreview';
import { SessionNoticeLayout } from './SessionNoticeLayout';
import { sessionAttemptEnd, type NoticePlacement } from './sessionStepState';
import { SubjectRoutes } from './SubjectRoutes';

/**
 * What already happened, in one line where it fits ("Implementation · Done"): a long step name is
 * cut to its own line so the result after it stays readable on a narrow screen; the whole of both on
 * hover, and in the next step's preview (a touch screen has no hover). In the quiet colour: a result
 * the project configured says nothing of success ("Changes required" is one too).
 */
export function StepLead({ step, what }: { readonly step: string; readonly what: string }) {
  return (
    <span className="flex min-w-0 flex-wrap gap-x-1" title={`${step} · ${what}`}>
      <span className="flex min-w-0 max-w-full">
        <span className="truncate">{step}</span>
        <span className="shrink-0">&nbsp;·</span>
      </span>{' '}
      <span className="max-w-full truncate">{what}</span>
    </span>
  );
}

/**
 * A label and the name that opens a preview beside it ("Next: Review ›", "Result to confirm:
 * Design approved ›"): the label keeps its place, a long name wraps beside it, to two lines at most
 * (its whole name in the preview, the tooltip and the accessible name).
 */
function LabelledPreviewLink({
  label,
  name,
  accessibleName,
  onOpen,
}: {
  readonly label: string;
  readonly name: string;
  readonly accessibleName: string;
  readonly onOpen: () => void;
}) {
  return (
    <span className="flex min-w-0 items-baseline gap-1">
      <span className="shrink-0">{label}</span>{' '}
      <TextAction
        className="min-w-0 text-left text-label-md"
        title={name}
        aria-label={accessibleName}
        onClick={onOpen}
      >
        <span className="line-clamp-2 [overflow-wrap:anywhere]">{nameWithChevron(name)}</span>
      </TextAction>
    </span>
  );
}

/**
 * A name and its chevron, which keeps to the name's last word; a word too long for a line (an
 * identifier without spaces) breaks anywhere instead, the chevron after it.
 */
function nameWithChevron(name: string) {
  const words = name.split(' ');
  const last = words.at(-1) ?? '';
  const chevron = (
    <Icon
      name="chevron-right"
      size="sm"
      aria-hidden="true"
      className="ml-0.5 inline align-[-0.2em]"
    />
  );

  return (
    <>
      {words.slice(0, -1).join(' ')}
      {words.length > 1 ? ' ' : ''}
      {last.length <= 24 ? (
        <span className="whitespace-nowrap">
          {last}
          {chevron}
        </span>
      ) : (
        <>
          {last}
          {chevron}
        </>
      )}
    </>
  );
}

/**
 * What Confirm does besides moving the run on, from the projection's `confirms` (what the Now
 * block's note says in full): "It also approves 3 tasks." and the agent's Task decisions it records,
 * as one line; none when Confirm does nothing more.
 */
function confirmAlsoLines(
  t: TFunction,
  confirmation: Extract<WorkflowActionProjection['position'], { kind: 'awaiting-confirmation' }>,
): string[] {
  const drafts = confirmation.confirms.approvesDrafts?.length ?? 0;
  const decisions = confirmation.confirms.taskDecisions?.length ?? 0;
  const parts = [
    drafts > 0 ? t('workflowExecution.sessionNotice.next.alsoApproves', { count: drafts }) : '',
    decisions > 0
      ? t('workflowExecution.sessionNotice.next.alsoRecords', { count: decisions })
      : '',
  ].filter(Boolean);

  return parts.length > 0 ? [parts.join(' ')] : [];
}

/**
 * View changes of the attempt the hand-off finished (#418): its commit as the subject's workflow
 * history records it (the hand-off record's own source), only for a committed sha and where the
 * viewer is offered. The viewer opens as the commit's tab beside the Session from the split width
 * (the same tab again on a second press), else over the Session, Back returning to it.
 */
function useHandedOffChanges(
  context: SessionWorkflowNoticeContext,
  projection: WorkflowActionProjection,
  handedOff: boolean,
): { readonly sha: string; readonly open: () => void } | undefined {
  const { workflowExecutionApi } = useAppServices();
  const navigation = useSecondaryNavigation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const offered = useChangesViewerOffered();
  const { specId, collection, step } = context;
  const { taskId } = step;
  const from = projection.handoff?.kind === 'transition' ? projection.handoff.from : undefined;
  const history = useQuery({
    queryKey: workflowHistoryKey(specId, taskId),
    queryFn: ({ signal }) =>
      workflowExecutionApi.history(taskId === undefined ? { specId } : { specId, taskId }, signal),
    // An archived Specification's workflow is not read.
    enabled: handedOff && offered && from !== undefined && collection === 'current',
    retry: false,
  });
  const changes =
    offered && from && history.data
      ? attemptChangesIn(specId, history.data, from.step, from.attempt)
      : undefined;
  if (!changes) {
    return undefined;
  }

  return {
    sha: changes.source.sha,
    open: () => {
      const params = {
        ...changes,
        ...(context.openWorkspaceFile ? { onOpenCurrentVersion: context.openWorkspaceFile } : {}),
      };
      void (supportsSplit
        ? navigation.openTab(changesStack, params)
        : navigation.open(changesStack, params));
    },
  };
}

/**
 * Where an outcome notice belongs (workflow-execution.md "Continue from the agent's Session"):
 * above the Composer (`composer`) while the owner can act on it here or it settles by itself (a
 * result to confirm, the attempt's commit, a next step to start here); else (`history`) a flat
 * entry at the end of the Turn that finished the attempt: what became of it, read on demand.
 * `undefined`: nothing to say.
 */
export function outcomePlacement(
  projection: WorkflowActionProjection,
  end: ReturnType<typeof sessionAttemptEnd>,
  canManage: boolean,
): NoticePlacement | undefined {
  if (end === 'confirmation' || end === 'commit') {
    return 'composer';
  }

  if (end !== 'handoff' || projection.handoff?.kind !== 'transition') {
    return undefined;
  }

  const offer = nextStepOffer(projection);
  if (offer) {
    return offer.held !== undefined || (canManage && offer.canRun) ? 'composer' : 'history';
  }

  return projection.position.kind === 'ready' || projection.position.kind === 'not-started'
    ? undefined
    : 'history';
}

/**
 * Above the Composer of a Session whose step attempt is over while the owner can act on it here or
 * it settles by itself (workflow-execution.md "Continue from the agent's Session", What comes
 * next), from the projection alone, short:
 * - the agent finished, its work is being saved (or was not saved): nothing to do yet here;
 * - the agent finished and its result waits for the owner's confirmation: "Result to confirm:
 *   Design approved ›" (its name opens the result's preview: its feedback, files, commit, and where
 *   Confirm and Reject lead), where Confirm leads, and Confirm and Reject themselves, the Now block's
 *   own (same rules, dialog and stale protection);
 * - the step is done: "Next: Review ›" (its name opens the step's preview, where its purpose, how it
 *   runs and the previous step's whole result are), who does it and where ("Reviewer · Independent
 *   review · New session"), and Run agent when an agent may start it now, or why not.
 * Nothing starts without the owner's click; what the owner does themselves is in the Now block.
 */
export function StepOutcomeNotice({
  context,
  projection,
  onRun,
}: {
  readonly context: SessionWorkflowNoticeContext;
  readonly projection: WorkflowActionProjection;
  /** Run with agent: the Session's notice opens the start dialog for this step (and keeps it). */
  readonly onRun: (next: NextStepStart) => void;
}) {
  const { t } = useTranslation();
  const { sessionId, specId, collection, step: session, canManage } = context;
  const { taskId } = session;
  const navigation = useSecondaryNavigation();
  const { supportsSplit } = useWorkspaceCapabilities();
  const subject: WorkflowSubjectRef = taskId === undefined ? { specId } : { specId, taskId };
  // Confirm and Reject of this Session's result: the Now block's own owner of them.
  const confirmation = useResultConfirmation({
    projection,
    commands: useAgentAttemptCommands(subject),
    size: 'sm',
  });

  const end = sessionAttemptEnd(projection, {
    sessionId,
    specId,
    taskId,
    stepId: session.stepId,
    attempt: session.attempt,
  });
  const openChanges = useHandedOffChanges(context, projection, end === 'handoff');
  if (!end || outcomePlacement(projection, end, canManage) !== 'composer') {
    return null;
  }

  const { position, attemptCommit, handoff } = projection;
  const label = session.title;
  // The ways on (spec §5.7). After a save that failed the Retry commit is on the subject's NOW, so
  // that route stays the button and the Specification is a link; with nothing to do here the
  // Specification leads; beside a decision or a start both are links, as are a viewer's.
  const showStepButton = () => (
    <SubjectRoutes specId={specId} taskId={taskId} collection={collection} emphasis="subject" />
  );
  const quietShowStep = (
    <SubjectRoutes specId={specId} taskId={taskId} collection={collection} emphasis="links" />
  );
  // Beside a decision or a start the notice offers, the ways on are links on a line of their own.
  const routeLinks = (
    <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-2">{quietShowStep}</span>
  );
  // Only the owner who manages the Session gets buttons; a viewer gets the way to the step.
  const notice = (parts: {
    readonly lead: ReactNode;
    readonly title: ReactNode;
    readonly meta?: readonly ReactNode[];
    readonly actions?: ReactNode;
    /** A viewer's way on, instead of the actions; the way to the step by default. */
    readonly viewerActions?: ReactNode;
    readonly alert?: ReactNode;
  }) => (
    <SessionNoticeLayout
      label={label}
      lead={parts.lead}
      title={parts.title}
      meta={parts.meta ?? []}
      actions={
        canManage ? parts.actions : 'viewerActions' in parts ? parts.viewerActions : quietShowStep
      }
      alert={parts.alert}
      actionsBeside
    />
  );

  // (a), (b): the agent finished; its result is not the workflow's yet. Never "done" here.
  const agentFinished = (
    <StepLead
      step={
        end === 'confirmation' && position.kind === 'awaiting-confirmation'
          ? position.step.title
          : (attemptCommit?.stepTitle ?? label)
      }
      what={t('workflowExecution.sessionNotice.next.agentFinished')}
    />
  );
  if (end === 'confirmation' && position.kind === 'awaiting-confirmation' && confirmation) {
    const { result, commitWaits } = confirmation;
    const root: ResultPreviewRoot = {
      sessionId,
      specId,
      taskId,
      collection,
      stepId: position.step.id,
      attempt: position.attempt.number,
      result,
    };
    // Confirm and Reject wait for the commit of the agent's work: while it runs (it is read again),
    // or once it failed (its retry is in the Now block).
    const committing = projection.actions.confirm?.unavailable?.reason === 'attempt-commit-pending';

    return (
      <>
        {notice({
          lead: agentFinished,
          title: (
            <LabelledPreviewLink
              label={t('workflowExecution.sessionNotice.next.confirmLabel')}
              name={result}
              accessibleName={t('workflowExecution.sessionNotice.next.openResult', { result })}
              // Beside the Session from the split width (the same tab again on a second click), a
              // screen over the Session below it, as the next step's preview.
              onOpen={() =>
                void (supportsSplit
                  ? navigation.openTab(resultPreviewStack, root)
                  : navigation.open(resultPreviewStack, root))
              }
            />
          ),
          meta: [
            !commitWaits ? (
              confirmGoesToLine(t, position)
            ) : committing ? (
              <span className="inline-flex items-center gap-2">
                {t('workflowExecution.sessionNotice.next.saving')}
                <Spinner size="sm" />
              </span>
            ) : (
              t('workflowExecution.sessionNotice.next.saveFailed')
            ),
            // What else Confirm does, one short line only when it does more (the preview has the
            // drafts and decisions themselves).
            ...(!commitWaits ? confirmAlsoLines(t, position) : []),
            ...(!commitWaits && canManage ? [routeLinks] : []),
          ],
          // Secondary left, primary right, as every start in this notice.
          actions: !commitWaits ? (
            <>
              {confirmation.reject}
              {confirmation.confirm}
            </>
          ) : committing ? undefined : (
            showStepButton()
          ),
          alert: confirmation.failed ? <WorkflowRefusalAlert error={confirmation.failed} /> : null,
        })}
        {confirmation.dialog}
      </>
    );
  }

  // Every write waits for the attempt's commit: nothing to offer until it ran (it is read again).
  if (end === 'commit' && attemptCommit) {
    return attemptCommit.reason === 'attempt-commit-pending'
      ? notice({
          lead: agentFinished,
          // The compact busy mark after the words: every line keeps the same start.
          title: (
            <span className="inline-flex items-center gap-2">
              {t('workflowExecution.sessionNotice.next.saving')}
              <Spinner size="sm" />
            </span>
          ),
        })
      : notice({
          lead: agentFinished,
          title: t('workflowExecution.sessionNotice.next.saveFailed'),
          actions: showStepButton(),
        });
  }

  // (c), (d): the step is done; the workflow took its result.
  if (handoff?.kind !== 'transition') {
    return null;
  }

  // The step and the result its definition names ("Implementation · Done"), as configured.
  const lead = <StepLead step={handoff.from.title} what={handoff.label ?? handoff.transition} />;

  const offer = nextStepOffer(projection);
  if (offer) {
    const { next, title, canRun, held } = offer;
    // The finished attempt's commit leads the ways on: the moment its changes are read (#418).
    const nextStepLinks = openChanges ? (
      <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-2">
        <TextAction
          className="w-auto! text-body-sm"
          onClick={openChanges.open}
          data-view-changes={openChanges.sha}
        >
          {t('git.changes.viewChanges')}
        </TextAction>
        {quietShowStep}
      </span>
    ) : (
      routeLinks
    );
    // The step's name opens its preview: a tab beside the Session from the split width (the same
    // tab again on a second click), a screen over the Session below it.
    const root: NextStepPreviewRoot = {
      sessionId,
      specId,
      taskId,
      collection,
      sessionStep: { stepId: session.stepId, attempt: session.attempt },
      nextStepId: next.step.id,
      nextStepTitle: title,
      canManage,
    };

    return notice({
      lead,
      title: (
        <LabelledPreviewLink
          label={t('workflowExecution.sessionNotice.next.then')}
          name={title}
          accessibleName={t('workflowExecution.sessionNotice.next.openPreview', { step: title })}
          onOpen={() =>
            void (supportsSplit
              ? navigation.openTab(nextStepPreviewStack, root)
              : navigation.open(nextStepPreviewStack, root))
          }
        />
      ),
      // One short line: why a start is held (it comes back by itself, or after a retry), else who
      // does the step and where; the purpose and how it runs are in the preview.
      meta:
        held === 'attempt-commit-pending'
          ? [
              <span className="inline-flex items-center gap-2">
                <Spinner size="sm" />
                {t('workflowExecution.sessionNotice.next.heldPending')}
              </span>,
            ]
          : held === 'attempt-commit-failed'
            ? [t('workflowExecution.sessionNotice.next.heldFailed')]
            : held === 'held-suspension'
              ? [t('workflowExecution.sessionNotice.next.heldSuspension')]
              : [whoLine(t, next), ...(canRun ? [nextStepLinks] : [])],
      // At most two: a new Session and the Session to continue, the preferred one primary. A start
      // held by a commit that runs leaves nothing to do here: the Specification leads on.
      actions: canRun ? (
        <NextStepStartButtons offer={offer} sessionId={sessionId} onRun={onRun} />
      ) : held === 'attempt-commit-failed' ? (
        showStepButton()
      ) : (
        <SubjectRoutes
          specId={specId}
          taskId={taskId}
          collection={collection}
          emphasis="specification"
        />
      ),
      // The step's name already leads on.
      viewerActions: undefined,
    });
  }

  // The rest is the attempt's hand-off record in the transcript (`AttemptHandoffEntry`), never
  // where the workflow is now.
  return null;
}
