import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Icon, Typography, type IconName, type TimelineTone } from '@nevo/ui';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import {
  formatRange,
  formatWhen,
  humanizeId,
  returnsWork,
  personLabel,
  transitionLabel,
  type Viewer,
} from '../presentation';
import { historyDay, sameDay } from '../../../../shared/operations/panel/historyDay';
import { useSessionFacts } from './useSessionFacts';
import { useAgentCatalogue } from '../../../sessions';
import { AgentName } from '../../../../shared/agents/AgentName';
import { useViewer } from '../useViewer';
import type { WorkflowSubjectRef } from '../api';
import { plainMessageText, SessionLink } from '../../../sessions';
import { AttemptCommitNote, commitReason, type AttemptCommitView } from './AttemptCommitNote';
import { AttemptChanges, CommittedRow } from './AttemptChanges';
import { historyItemChanges, type OpenCommitChanges } from '../changes/commitChanges';
import { useChangesViewerOffered } from '../../../git';
import { SessionProviderIcon } from '../../../sessions';
import { committedFacts } from './useAttemptCommit';
import { useAgentAttemptCommands } from './useAgentAttemptCommands';
import { DecisionLine, FeedbackLink } from '../feedback/FeedbackParts';

export type HistoryItem = WorkflowHistory['items'][number];
export type AgentHistoryItem = Extract<HistoryItem, { kind: 'attempt' }> & {
  readonly agent: NonNullable<Extract<HistoryItem, { kind: 'attempt' }>['agent']>;
};

/** The agent attempt of a step and attempt number, when the history has one. */
export function agentAttemptOf(
  history: WorkflowHistory | undefined,
  step: string,
  attempt: number,
): AgentHistoryItem | undefined {
  return history?.items.find(
    (item): item is AgentHistoryItem =>
      item.kind === 'attempt' &&
      item.step === step &&
      item.attempt === attempt &&
      item.agent !== undefined,
  );
}

/**
 * Whether the owner's attempt `step#attempt` ended handed to the agent (Hand to agent): the step's
 * next attempt is the agent's and names it as the attempt that handed the step over.
 */
export function handedToAgent(
  history: WorkflowHistory | undefined,
  step: string,
  attempt: number,
): boolean {
  return agentAttemptOf(history, step, attempt + 1)?.agent.handedOverFrom?.attempt === attempt;
}

/** What the attempt's work was committed as, from the history: the same note the Now block shows. */
function commitOf(item: AgentHistoryItem): AttemptCommitView | undefined {
  const { work } = item.agent;
  if (work.commit.state === 'committed') {
    return {
      state: 'committed',
      stepTitle: item.stepTitle || item.step,
      ...committedFacts(work.commit),
    };
  }

  // A pending commit is the Now block's to explain; the history says nothing of it yet.
  if (work.commit.state !== 'failed') {
    return undefined;
  }

  return {
    state: 'failed',
    step: item.step,
    attempt: item.attempt,
    stepTitle: item.stepTitle || item.step,
    code: work.commit.code ?? 'COMMIT_FAILED',
    ...(work.commit.gitMessage !== undefined ? { gitMessage: work.commit.gitMessage } : {}),
    // Everything the attempt changed stays uncommitted: its documents, files and SpecFlow's records.
    paths: work.changes
      ? [...work.changes.documents, ...work.changes.files, ...work.changes.state]
      : [...new Set([...work.documents, ...work.mixed, ...work.declared])],
  };
}

/**
 * How an agent attempt ended, as its history entry's mark and outcome line. The marks are the ones
 * the Now block's Last hand-off and the Task statuses use: done (circle-check, success), waiting for
 * the owner (clock, info), changes requested or rejected (circle-alert, attention), a commit that
 * failed (circle-alert, attention, as its note), running (the spinning loader), taken over or returned (undo,
 * neutral), abandoned (close, neutral).
 */
export interface AttemptOutcomeView {
  readonly label: string;
  readonly icon: IconName;
  readonly tone: TimelineTone;
  readonly iconClassName?: string;
  /** Whether the label takes the tone's colour (results); a neutral end stays secondary. */
  readonly toned: boolean;
}

const TONE_TEXT: Partial<Record<TimelineTone, string>> = {
  success: 'text-status-success',
  info: 'text-status-info',
  attention: 'text-status-attention',
  danger: 'text-status-danger',
};

/** The class of an outcome line: its tone's colour for a result, else the secondary text. */
export function outcomeTextClass(outcome: AttemptOutcomeView): string {
  return (outcome.toned ? TONE_TEXT[outcome.tone] : undefined) ?? 'text-content-secondary';
}

export function attemptOutcome(
  t: TFunction,
  item: AgentHistoryItem,
  items: readonly HistoryItem[],
  viewer: Viewer,
): AttemptOutcomeView {
  const { agent } = item;
  const kinds = new Set(agent.events.map((event) => event.kind));
  switch (agent.ended) {
    case 'active':
      return {
        label: t('workflowExecution.attemptHistory.outcome.active'),
        icon: 'loader',
        tone: 'info',
        iconClassName: 'animate-spin motion-reduce:animate-none',
        toned: true,
      };
    case 'taken-over': {
      const by = agent.takenOverBy
        ? items.find(
            (candidate) =>
              candidate.kind === 'attempt' &&
              candidate.step === item.step &&
              candidate.attempt === agent.takenOverBy?.attempt,
          )
        : undefined;
      const who =
        by?.kind === 'attempt' && by.actor?.class === 'human'
          ? personLabel(t, by.actor.details.actorId, viewer)
          : undefined;

      return {
        label: who
          ? t('workflowExecution.attemptHistory.outcome.takenOverBy', { who })
          : t('workflowExecution.attemptHistory.outcome.takenOver'),
        icon: 'undo',
        tone: 'neutral',
        toned: false,
      };
    }

    case 'returned':
      return {
        label: t('workflowExecution.attemptHistory.outcome.returned', {
          step: humanizeId(agent.returnRequest?.to ?? ''),
        }),
        icon: 'undo',
        tone: 'neutral',
        toned: false,
      };
    case 'interrupted':
      // The owner interrupted it (ADR 0036): it ended without a result, the next attempt continues it.
      return {
        label: t('switchAgent.history.interrupted'),
        icon: 'circle-pause',
        tone: 'neutral',
        toned: false,
      };
    case 'abandoned':
      return {
        label: t('workflowExecution.attemptHistory.outcome.abandoned'),
        icon: 'close',
        tone: 'neutral',
        toned: false,
      };
    case 'finished':
      break;
  }

  if (kinds.has('rejected') || item.confirmation?.state === 'rejected') {
    return {
      label: t('workflowExecution.attemptHistory.outcome.rejected'),
      icon: 'circle-alert',
      tone: 'attention',
      toned: true,
    };
  }

  if (kinds.has('awaiting-confirmation') && !kinds.has('confirmed')) {
    return {
      label: t('workflowExecution.attemptHistory.outcome.awaitingConfirmation'),
      icon: 'clock',
      tone: 'info',
      toned: true,
    };
  }

  if (agent.work.commit.state === 'failed') {
    return {
      label: t('workflowExecution.attemptHistory.outcome.commitFailed'),
      // The attention tone of the Now block's failed-commit note, which says what to do.
      icon: 'circle-alert',
      tone: 'attention',
      toned: true,
    };
  }

  const outcome = item.outcome?.kind === 'transition' ? item.outcome : undefined;
  const label = outcome
    ? transitionLabel({
        id: outcome.transition,
        ...(item.transitionLabel !== undefined ? { label: item.transitionLabel } : {}),
        ...(outcome.result !== undefined ? { result: outcome.result } : {}),
      })
    : t('workflowExecution.attemptHistory.outcome.completed');

  // A review that requested changes is what the next attempt acts on, as in the Last hand-off.
  return returnsWork(item.transitionVerdict)
    ? { label, icon: 'circle-alert', tone: 'attention', toned: true }
    : { label, icon: 'circle-check', tone: 'success', toned: true };
}

/**
 * When the attempt ran: "Today, 12:35 – 12:40 PM · Attempt 1" (`withDay` false drops the day, for a
 * history grouped by day; `actor` names who worked on it before the attempt, as the Task history
 * does). The end carries its own day when it is another one. Only the elapsed range is said, never a
 * duration: the range holds interruptions and waits the data cannot tell from working time.
 */
export function attemptTimeLine(
  t: TFunction,
  item: Pick<AgentHistoryItem, 'startedAt' | 'endedAt' | 'attempt'>,
  locale: string,
  withDay = true,
  actor?: string,
): string {
  const start = new Date(item.startedAt);
  const end = item.endedAt ? new Date(item.endedAt) : undefined;
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
  let when: string;
  if (Number.isNaN(start.getTime())) {
    when = item.startedAt;
  } else if (!end || Number.isNaN(end.getTime())) {
    when = time.format(start);
  } else if (sameDay(start, end)) {
    when = time.formatRange(start, end);
  } else {
    when = formatRange(t, item.startedAt, item.endedAt!, locale);
  }

  const day =
    withDay && !Number.isNaN(start.getTime()) && (!end || sameDay(start, end))
      ? `${historyDay(t, start, locale)}, `
      : '';

  return [`${day}${when}`, actor, t('taskDetails.attempt', { count: item.attempt })]
    .filter(Boolean)
    .join(' · ');
}

/** The quiet time line of an agent attempt in the history ({@link attemptTimeLine}). */
export function AgentAttemptMeta({
  item,
  withDay = true,
}: {
  readonly item: AgentHistoryItem;
  readonly withDay?: boolean;
}) {
  const { t, i18n } = useTranslation();

  return (
    <Typography as="p" variant="body-sm" className="text-content-muted" data-attempt-time="">
      {attemptTimeLine(t, item, i18n.language, withDay)}
    </Typography>
  );
}

/**
 * Who worked on the attempt, as the Now block names it: the provider's mark, "Claude Code · Opus 5.5"
 * ({@link AgentName}: the model alone beside the mark where the line is too short), and Open
 * session at the end of the line. The name keeps to one line. The Session is
 * not named by its title: a Session continued from an earlier step keeps that step's title, which
 * would misname this one.
 */
export function AgentIdentityLine({
  item,
  specId,
}: {
  readonly item: AgentHistoryItem;
  readonly specId: string;
}) {
  const { t } = useTranslation();
  const session = useSessionFacts(specId, item.agent.sessionId);
  const catalogue = useAgentCatalogue(specId);
  // What the attempt recorded, else its actor's record, else its Session's: the Now block names it
  // by the actor, so both name one attempt alike.
  const actor = item.actor?.class === 'agent' ? item.actor.details : undefined;
  const agent = {
    provider: item.agent.provider,
    providerTitle: actor?.providerTitle ?? session.providerTitle,
    model: item.agent.model ?? actor?.model,
    modelTitle: actor?.modelTitle ?? session.modelTitle,
    effort: session.effort,
    catalogue,
  };

  const { reportedModel } = item;

  return (
    <div className="grid min-w-0 gap-0.5 text-body-sm">
      <div className="flex min-w-0 items-center gap-2" data-attempt-actor="">
        <SessionProviderIcon providerId={item.agent.provider} />
        <AgentName agent={agent} className="flex-1 text-content-secondary" />
        {item.agent.sessionId ? (
          <SessionLink
            sessionId={item.agent.sessionId}
            title={t('workflowExecution.attemptHistory.openSession')}
            className="inline-flex min-h-6 shrink-0 items-center whitespace-nowrap font-medium"
          />
        ) : null}
      </div>
      {/* The version an alias ran as; the same id as the configured one says nothing more. */}
      {reportedModel !== undefined && reportedModel !== agent.model ? (
        <span className="text-content-muted [overflow-wrap:anywhere]" data-attempt-model="">
          {t('workflowExecution.attemptHistory.modelUsed', { model: reportedModel })}
        </span>
      ) : null}
    </div>
  );
}

/** The step events that are worth saying in the history: the exceptions, not the lifecycle. */
const EXCEPTIONAL_EVENTS = new Set(['proposal-refused']);

/**
 * The exceptions of an attempt the entry's own lines do not say already: a result the Engine did
 * not accept. Interruption, take over, a failed commit and the owner's confirmation are the
 * outcome line and the commit note; the ordinary lifecycle (started, working, stopped, finished,
 * committed) stays in the data, for diagnosis, and is never listed.
 */
function ExceptionalEvents({ item }: { readonly item: AgentHistoryItem }) {
  const { t, i18n } = useTranslation();
  const events = item.agent.events.filter((event) => EXCEPTIONAL_EVENTS.has(event.kind));
  if (events.length === 0) {
    return null;
  }

  return (
    <ul className="grid gap-0.5 text-body-sm text-status-attention" data-agent-exceptions="">
      {events.map((event, index) => (
        <li key={`${event.kind}-${index}`} className="[overflow-wrap:anywhere]">
          {t(`workflowExecution.attemptHistory.event.${event.kind}`, {
            turn: event.turn,
            reason: event.code ? commitReason(t, event.code) : '',
            code: event.code ?? '',
          })}
          {event.at ? (
            <span className="text-content-muted"> · {formatWhen(t, event.at, i18n.language)}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * The notes the owner sent the agent, in their order: with a Continue (or a start), and the
 * messages written in the Session while the attempt was open (one not delivered says so). What the
 * owner told the agent to do differently is part of what happened, so the history keeps it.
 */
function OwnerNotes({ item }: { readonly item: AgentHistoryItem }) {
  const { t, i18n } = useTranslation();
  const notes = item.agent.events.filter(
    (event) => (event.kind === 'turn-started' || event.kind === 'owner-message') && event.note,
  );
  if (notes.length === 0) {
    return null;
  }

  return (
    <ul className="grid gap-0.5 text-body-sm text-content-secondary" data-agent-owner-notes="">
      {notes.map((event, index) => (
        <li key={`note-${index}`} className="whitespace-pre-wrap [overflow-wrap:anywhere]">
          {t(
            event.delivery === 'queued'
              ? 'workflowExecution.attemptHistory.ownerNoteQueued'
              : event.delivery === 'not-delivered'
                ? 'workflowExecution.attemptHistory.ownerNoteNotDelivered'
                : 'workflowExecution.attemptHistory.ownerNote',
            { note: plainMessageText(event.note ?? '') },
          )}
          {event.at ? (
            <span className="text-content-muted"> · {formatWhen(t, event.at, i18n.language)}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * An interrupt in the history (ADR 0036): on the interrupted attempt, what became of its work (work
 * in progress committed, unfinished and not verified, or none) and the owner messages that had not
 * reached the agent, and which attempt continued it; on the continuing attempt, which one it
 * continues.
 */
function InterruptLines({
  item,
  items,
}: {
  readonly item: AgentHistoryItem;
  readonly items: readonly HistoryItem[];
}) {
  const { t } = useTranslation();
  const { agent } = item;
  const continuedBy = items.find(
    (candidate) =>
      candidate.kind === 'attempt' &&
      candidate.step === item.step &&
      'agent' in candidate &&
      candidate.agent?.continues?.attempt === item.attempt,
  );
  const interruption = agent.interruption;
  const lines = [
    ...(agent.continues
      ? [t('switchAgent.history.continues', { attempt: agent.continues.attempt })]
      : []),
    ...(interruption?.state === 'interrupted'
      ? [
          interruption.work === 'none'
            ? t('switchAgent.history.noWork')
            : interruption.work === 'set-aside'
              ? t('switchAgent.history.workSetAside')
              : interruption.work === 'discard'
                ? t('switchAgent.history.workDiscarded')
                : agent.work.commit.by === 'owner'
                  ? t('switchAgent.history.workByOwner')
                  : t('switchAgent.history.workCommitted'),
        ]
      : []),
    ...(interruption && interruption.undelivered.length > 0
      ? [t('switchAgent.history.undelivered', { count: interruption.undelivered.length })]
      : []),
    ...(continuedBy?.kind === 'attempt'
      ? [t('switchAgent.history.continuedBy', { attempt: continuedBy.attempt })]
      : []),
  ];
  if (lines.length === 0) {
    return null;
  }

  return (
    <ul className="grid gap-0.5 text-body-sm text-content-secondary" data-attempt-interrupt="">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * What the agent achieved in one attempt, for the workflow history of a Task or a Specification
 * (workflow-execution.md, "Activity history"): how it ended when the entry's own lines do not say
 * it (`showOutcome`), the exceptions worth knowing, who worked on it with Open session, what it
 * changed as collapsed rows, the owner's Confirm or Reject of its result ("Confirmed by you · 5:09
 * PM"), its commit as one row (a failed commit shows the Now block's note with Retry commit) and
 * View feedback, which opens the shared Feedback view, when its result left feedback. History shows
 * what was achieved, not every event recorded.
 */
export function AgentAttemptHistory({
  item,
  items,
  subject,
  openDocument,
  onOpenFeedback,
  onViewChanges,
  showOutcome = true,
  groupedByDay = false,
}: {
  readonly item: AgentHistoryItem;
  /** The whole history: the attempt that took this one over names who did. */
  readonly items: readonly HistoryItem[];
  readonly subject: WorkflowSubjectRef;
  readonly openDocument?: (path: string) => boolean;
  /** Opens the attempt's feedback in the Feedback view; absent: no View feedback. */
  readonly onOpenFeedback?: (() => void) | undefined;
  /** Opens a committed attempt's changes in the Changes viewer; absent: no View changes. */
  readonly onViewChanges?: OpenCommitChanges | undefined;
  /** Whether to say how the attempt ended (the Specification's entry says it in its own line). */
  readonly showOutcome?: boolean;
  /** The history groups its entries by day: the owner's decision says its time of day only. */
  readonly groupedByDay?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const viewer = useViewer();
  const commands = useAgentAttemptCommands(subject);
  const { agent } = item;
  const { work } = agent;
  const commit = commitOf(item);
  const changesTarget = onViewChanges ? historyItemChanges(subject.specId, item) : undefined;
  // Its changed files open the commit's changes at that file where View changes is offered.
  const viewerOffered = useChangesViewerOffered();
  const viewFile =
    changesTarget && onViewChanges && viewerOffered
      ? (path: string) => onViewChanges({ ...changesTarget, initialPath: path })
      : undefined;
  const outcome = attemptOutcome(t, item, items, viewer);
  const stoppedAt = [...agent.events].reverse().find((event) => event.kind === 'turn-ended')?.at;
  const stopped =
    (agent.ended === 'taken-over' || agent.ended === 'abandoned') && !agent.proposal
      ? t('workflowExecution.attemptHistory.stopped', {
          at: stoppedAt ? formatWhen(t, stoppedAt, i18n.language) : '',
        })
      : undefined;
  const changes = work.changes;
  const changed =
    changes !== undefined &&
    changes.documents.length + changes.tasks.length + changes.files.length > 0;
  // Work an attempt that ended without its own result left in the checkout, uncommitted (D19).
  const kept = changed && work.commit.state === 'none' && agent.ended !== 'active';

  return (
    <div className="grid min-w-0 gap-1.5" data-agent-attempt={agent.ended}>
      {showOutcome && agent.ended !== 'finished' ? (
        <Typography as="p" variant="body-sm" className="text-content-primary">
          <span className="mr-1 inline-flex h-[1lh] items-center align-top">
            <Icon name={outcome.icon} size="sm" aria-hidden="true" />
          </span>
          {outcome.label}
        </Typography>
      ) : null}
      {stopped ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {stopped}
        </Typography>
      ) : null}
      <ExceptionalEvents item={item} />
      <InterruptLines item={item} items={items} />
      <OwnerNotes item={item} />
      <AgentIdentityLine item={item} specId={subject.specId} />
      {item.confirmation ? (
        <DecisionLine confirmation={item.confirmation} withDay={!groupedByDay} />
      ) : null}
      {changes ? (
        <AttemptChanges
          changes={changes}
          specId={subject.specId}
          openDocument={openDocument}
          viewFile={viewFile}
          attemptId={agent.attemptId}
        />
      ) : null}
      {commit?.state === 'committed' ? (
        <CommittedRow
          sha={commit.sha}
          byOwner={work.commit.by === 'owner'}
          suspended={work.commit.suspended !== undefined}
          onViewChanges={
            changesTarget && onViewChanges ? () => onViewChanges(changesTarget) : undefined
          }
        />
      ) : commit ? (
        <AttemptCommitNote
          specId={subject.specId}
          commit={commit}
          retrying={commands.retryCommit.isPending}
          error={commands.retryCommit.error}
          onRetry={() => commands.retryCommit.mutate({ step: item.step, attempt: item.attempt })}
        />
      ) : kept ? (
        <Typography as="p" variant="body-sm" className="text-content-muted">
          {t('workflowExecution.attemptHistory.notCommitted')}
        </Typography>
      ) : null}
      {onOpenFeedback ? <FeedbackLink onOpen={onOpenFeedback} /> : null}
    </div>
  );
}
