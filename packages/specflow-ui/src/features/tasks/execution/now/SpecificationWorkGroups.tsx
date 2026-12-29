import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Icon, InlineNote, Typography } from '@nevo/ui';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { DisclosureToggle, TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { CommitPanel, GitOperationText, uncommittedDecision } from '../../../git';
import { gitOperationHolding, isCommitAsked, useCheckoutGitState } from '../../../git/read-model';
import {
  AutomationRow,
  automationNeedsYou,
  type AutomationInNow,
} from '../automation/AutomationRow';
import { useOpenSession } from '../agent/useOpenSession';
import { offersAgent } from '../agent/agentOption';
import { ExecutionSplitButton } from '../agent/ExecutionSplitButton';
import { ExecutionTargetLine } from '../agent/ExecutionTargetLine';
import {
  primaryExecutionLabel,
  resolveExecutionTarget,
  type ExecutionTargetSummary,
} from '../agent/executionTarget';
import { resumeRefused } from '../agent/switchAgent';
import { openTasksText } from '../presentation';
import { refusedTasks, workflowRefusalKey, workflowRefusalOf } from '../refusal';
import {
  AttentionWorkRow,
  needsYouAttention,
  useAttentionCommands,
  type AttentionEntry,
} from './AttentionWorkRow';
import {
  holdingUnknownWork,
  IN_PROGRESS_VISIBLE,
  primaryKeyOf,
  type NextRow,
  type NextWork,
  type PrimaryCandidate,
} from './nowModel';
import { changesRequestedMark, readyToContinueMark, shownWorkState } from '../../read-model';
import { DecisionRow, type DecisionInNow } from './DecisionRow';
import { NowFacts, NowGroup, NowRow, runningMark } from './NowRows';
import { useNowStale } from './nowStale';
import { StateHint } from './StateHint';
import { UnknownStatusLine } from './UnknownStatusLine';
import {
  RowCommands,
  TaskWorkRow,
  hasAvailableCommand,
  taskWorkCommands,
  type RowCommand,
} from './TaskWorkRow';
import { mayNotCheckOutcome } from '../agent/checkTurnOutcome';
import { isGitInTheWay } from '../agent/savedAnswer';
import { RowMovedOn, SessionMissing, useTaskRowCommands } from './useTaskRowCommands';

/** The one line that says why Next's agent starts wait (their `aria-describedby`). */
const NEXT_HELD_ID = 'now-next-held';

export interface SpecificationWorkGroupsProps {
  readonly specId: string;
  /** Names the Specification in the suggested commit message. */
  readonly specTitle?: string | undefined;
  readonly activeWorks: readonly ActiveWork[];
  /** Every contributed attention entry; the groups keep the Needs you ones (§5.4a). */
  readonly attention: readonly AttentionEntry[];
  /** The decided requests, each with who carries it out. */
  readonly decisions?: readonly DecisionInNow[];
  /** Next from the Tasks list; `undefined` while it is read, `'failed'` when it could not be. */
  readonly next: NextWork | 'failed' | undefined;
  /** When the workspace the rows come from was read (a start settled after it still shows). */
  readonly readAt: number;
  /** The Specification step's own Needs you row (Re-evaluate wait): first, and the primary. */
  readonly ownRow?: ReactNode;
  /**
   * The Specification step's own block (an ordinary step) holds the page's primary, also while the
   * outcome of a Task's agent is unknown.
   */
  readonly ownPrimary?: boolean;
  readonly fullTaskHref: (taskId: string) => string;
  /** Opens the Task; `now` lands on its NOW (the step's own commands and dialogs are). */
  readonly onOpenTask: (taskId: string, section?: 'now') => void;
  /** Opens the standalone Review result panel for an awaiting-confirmation active work item. */
  readonly onReviewResult?: (work: ActiveWork) => void;
  /** Next's "View all": the Tasks page (`continuations`: Next holds started Tasks too). */
  readonly onOpenReadyTasks?: (continuations: boolean) => void;
  /**
   * Another subject's agent holds the checkout (the projection's `checkoutHold`, working or unknown):
   * no agent can start until it finishes. Next keeps Run with agent visible, disabled, and says why
   * once above its rows.
   */
  readonly startHeld?: boolean;
  /** That agent's status is unknown: there may be no execution to wait for. */
  readonly holdUnknown?: boolean;
  /** Automation, while it has something to say. */
  readonly automation?: AutomationInNow | undefined;
  /**
   * A start of automation is under way, also right after a pause: the other starts wait until it
   * ended. It may be the start of a Task in Next.
   */
  readonly automationStarting?: boolean;
  /** The Tasks it starts itself: their Next rows offer no start. */
  readonly queued?: ReadonlySet<string>;
  /** The Tasks whose start it leaves to the owner. */
  readonly ownStarts?: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();
const NO_DECISIONS: readonly DecisionInNow[] = [];

/**
 * The Specification's work at its wait step (spec §5.3, §5.4): Needs you (its own row, then the
 * Tasks' open attempts that need the owner, then the attention items that are their own rows),
 * In progress (the other open attempts, 4 then "Show N more"), Next (at most 3 Tasks that can
 * start, continuations first). The row of automation leads the groups; once the owner is next in it
 * it stands last in Needs you. An empty group never renders; one command on the page is the
 * primary (`primaryKeyOf`). The checkout blocker leads when agents wait for a clean checkout.
 */
export function SpecificationWorkGroups({
  specId,
  specTitle,
  activeWorks,
  attention,
  decisions = NO_DECISIONS,
  next,
  readAt,
  ownRow,
  ownPrimary = false,
  fullTaskHref,
  onOpenTask,
  onReviewResult,
  onOpenReadyTasks,
  startHeld = false,
  holdUnknown = false,
  automation,
  automationStarting = false,
  queued = NONE,
  ownStarts = NONE,
}: SpecificationWorkGroupsProps) {
  const { t } = useTranslation();
  const stale = useNowStale();
  const [expanded, setExpanded] = useState(false);
  const [committing, setCommitting] = useState(false);
  const rows = useTaskRowCommands(specId, activeWorks);
  const openSession = useOpenSession();
  const attentionCommands = useAttentionCommands();
  const git = useCheckoutGitState(specId);
  const unknown = holdingUnknownWork(activeWorks);
  // An unfinished Git operation is said once, above the rows it holds; it ends in the Repository.
  const operation = gitOperationHolding(git.state, 'runWithAgent');
  const operationForAll = gitOperationHolding(git.state, 'confirm');
  // The Git state alone says whether agents wait for a commit of the owner.
  const blockerFiles =
    git.state?.waits.runWithAgent && isCommitAsked(git.state) && git.state.files.length > 0
      ? git.state.files.length
      : undefined;
  const decisionCommit =
    blockerFiles !== undefined && git.state ? uncommittedDecision(t, git.state) : undefined;

  // Why Next's agent starts wait, said once above its rows (owner, 2026-12-11).
  const heldReason = unknown
    ? t('workflowExecution.nowGrammar.waitsForOutcome', { subject: unknown.taskTitle })
    : operation
      ? undefined
      : startHeld && holdUnknown
        ? t('workflowExecution.nowGrammar.startHeldUnknown')
        : startHeld || automationStarting
          ? t('workflowExecution.nowGrammar.startHeld')
          : undefined;
  const startsHeld = heldReason !== undefined || operation !== undefined;
  const needsYouWorks = activeWorks.filter((work) => work.needsOwner);
  const inProgressWorks = activeWorks.filter((work) => !work.needsOwner);
  const attentionRows = needsYouAttention(attention, activeWorks);
  const nextRows = next === 'failed' || next === undefined ? [] : next.rows;

  // An agent that ended its Turn without a result waits for the owner's answer, unless nothing of its
  // provider can start now.
  const shownStateOf = (work: ActiveWork) =>
    openSession && !rows.resumeBlockedOf(work)?.held ? shownWorkState(work) : work.state;

  const workCommands = (work: ActiveWork) => {
    // The provider refused to resume its conversation (ADR 0036), or its limit reads 100%: Switch
    // agent… leads. The row cannot know whether the interrupt can run; when it cannot, Switch
    // agent… opens the Task's Now, where Resume agent leads (it still can) and the note says why
    // Switch agent… waits.
    const limit = rows.resumeBlockedOf(work);
    const behind =
      limit?.hint ??
      (work.state === 'stopped' && resumeRefused(work.stop)
        ? t('switchAgent.resumeRefusedHint')
        : undefined);

    return taskWorkCommands(work, t, {
      openTask: () => onOpenTask(work.taskId, 'now'),
      ...(onReviewResult ? { reviewResult: () => onReviewResult(work) } : {}),
      resumeAgent: () => rows.resume.mutate(work.taskId),
      resuming: rows.resume.isPending && rows.resume.variables === work.taskId,
      ...(work.sessionId && openSession ? { openSession: () => openSession(work.sessionId!) } : {}),
      stop: () => rows.stop.mutate(work.taskId),
      stopping: rows.stop.isPending && rows.stop.variables === work.taskId,
      checkOutcome: () => rows.checkOutcome.mutate(work.taskId),
      checking: rows.checkingOutcome(work.taskId),
      switchAgent: () =>
        rows.openSwitch.mutate({
          taskId: work.taskId,
          ...(behind && !limit?.held
            ? { whenUnavailable: () => onOpenTask(work.taskId, 'now') }
            : {}),
        }),
      switching: rows.openSwitch.isPending && rows.openSwitch.variables?.taskId === work.taskId,
      answerInSession: work.state === 'stopped' && shownStateOf(work) === 'waiting-for-owner',
      ...(operation ? { gitHold: { anyone: operationForAll !== undefined } } : {}),
      ...(limit?.held ? { resumeBlocked: limit.hint } : { resumeBehind: behind }),
    });
  };

  const nextCommands = (row: NextRow): readonly RowCommand[] => {
    const starting = rows.starting(row.taskId, readAt);
    const opening = rows.openAgent.isPending && rows.openAgent.variables === row.taskId;
    // A row offers its start only (owner, 2026-12-11): the feedback is on the Task and in Last
    // completed.
    const feedback: RowCommand[] = [];

    if (row.humanOnly) {
      // Only a person may do its next step: Execute manually opens the Task's NOW where its start lives.
      return [
        {
          id: 'open',
          label: primaryExecutionLabel(t, 'execute-manually'),
          onPress: () => onOpenTask(row.taskId, 'now'),
          act: false,
        },
        ...feedback,
      ];
    }

    return [
      {
        id: 'run',
        label: starting
          ? t('workflowExecution.nowGrammar.starting')
          : t('workflowExecution.nowGrammar.runWithAgent'),
        icon: 'circle-play',
        onPress: () => rows.openAgent.mutate(row.taskId),
        act: true,
        // An unknown outcome holds every agent start (SD5), a working agent holds the checkout; a
        // start in flight is not sent twice.
        disabled: startsHeld || starting,
        busy: opening,
        ...(startsHeld ? { describedBy: NEXT_HELD_ID } : {}),
      },
      ...feedback,
    ];
  };

  // The rows in NOW order, each with its commands, for the one primary of the page.
  const needsYou = [
    ...needsYouWorks.map((work) => ({
      key: `work:${work.taskId}`,
      work,
      commands: workCommands(work),
    })),
  ];
  const attentionItems = attentionRows.map((entry) => ({
    key: `attention:${entry.renderKey}`,
    entry,
    commands: attentionCommands(entry),
  }));
  const inProgress = inProgressWorks.map((work) => ({
    key: `work:${work.taskId}`,
    work,
    commands: workCommands(work),
  }));
  const nextTargetOf = (row: NextRow): ExecutionTargetSummary | undefined =>
    row.nextExecution
      ? resolveExecutionTarget(
          {
            subject: { kind: 'task', specId, taskId: row.taskId },
            position: { kind: 'ready', next: row.nextExecution },
            actions:
              row.nextExecution.human && !heldReason
                ? {
                    start: {
                      step: row.nextExecution.step.id,
                      firstStart: row.label.kind === 'fresh',
                    },
                  }
                : {},
          },
          {
            agentHeld: heldReason !== undefined,
            gitOperation: { agent: operation, anyone: operationForAll },
            ...(heldReason ? { agentHeldReason: heldReason } : {}),
          },
        )
      : undefined;

  const nextEntryOf = (row: NextRow) => {
    const isQueued = queued.has(row.taskId);

    return {
      key: `next:${row.taskId}`,
      row,
      queued: isQueued,
      target: isQueued ? undefined : nextTargetOf(row),
      commands: isQueued ? [] : nextCommands(row),
    };
  };

  const nexts = nextRows.map(nextEntryOf);
  const decisionsIn = (group: DecisionInNow['group']) =>
    decisions.filter((decision) => decision.group === group);
  const decisionsForOwner = decisionsIn('needs-you');
  const decisionsInWork = decisionsIn('in-progress');
  const decisionsNext = decisionsIn('next');
  // Automation leaves them to the owner, so they are not merely what could be done next.
  const leftToOwner =
    next === 'failed' || next === undefined ? [] : (next.needsOwner ?? []).map(nextEntryOf);
  const automationNeedsOwner = automation !== undefined && automationNeedsYou(automation);
  // Without its Session, or the right to manage it, no check can tell the outcome.
  const canCheckOutcome = (work: ActiveWork) => {
    const error = rows.failureOf(work.taskId);

    return (
      holdingUnknownWork([work]) !== undefined &&
      work.sessionId !== undefined &&
      !(error instanceof SessionMissing || mayNotCheckOutcome(error))
    );
  };

  const candidates: PrimaryCandidate[] = [
    ...(ownRow || ownPrimary
      ? [{ key: 'own', group: 'needs-you' as const, available: true, whileUnknown: true }]
      : []),
    ...needsYou.map(({ key, work, commands }) => ({
      key,
      group: 'needs-you' as const,
      available: hasAvailableCommand(commands, stale),
      whileUnknown: canCheckOutcome(work),
    })),
    ...decisionsForOwner.map(({ key, commands }) => ({
      key,
      group: 'needs-you' as const,
      available: hasAvailableCommand(commands, stale),
    })),
    ...attentionItems.map(({ key, commands }) => ({
      key,
      group: 'needs-you' as const,
      available: hasAvailableCommand(commands, stale),
    })),
    ...(automation?.commands.leads
      ? [
          {
            key: 'automation',
            group: automationNeedsOwner ? ('needs-you' as const) : ('automation' as const),
            available: hasAvailableCommand(automation.commands.commands, stale),
          },
        ]
      : []),
    ...(blockerFiles !== undefined
      ? [{ key: 'blocker', group: 'blocker' as const, available: !stale }]
      : []),
    ...inProgress.map(({ key, commands }) => ({
      key,
      group: 'in-progress' as const,
      available: hasAvailableCommand(commands, stale),
    })),
    ...[...leftToOwner, ...nexts].map(({ key, row, target, commands }, index) => ({
      key,
      group: index < leftToOwner.length ? ('needs-you' as const) : ('next' as const),
      available: target
        ? target.canExecutePrimary && !rows.starting(row.taskId, readAt) && !stale
        : hasAvailableCommand(commands, stale),
    })),
  ];
  const primary = primaryKeyOf(candidates, { stale, outcomeUnknown: unknown !== undefined });
  const commandsOf = (
    key: string,
    commands: readonly RowCommand[],
    subject?: string,
    splitAlternatives = false,
  ) =>
    commands.length > 0 ? (
      <RowCommands
        commands={commands}
        primary={primary === key}
        stale={stale}
        splitAlternatives={splitAlternatives}
        {...(subject ? { subject } : {})}
      />
    ) : undefined;
  const failureNote = (taskId: string, state?: ActiveWork['state']) => {
    const error = rows.failureOf(taskId);
    // "Still unknown" is not true any more once the row shows another state.
    const refusal = workflowRefusalOf(error);
    const outdated = state !== 'outcome-unknown' && refusal.stillUnknown;

    // What a Git operation refused is said above the rows, while it lasts.
    return error === undefined || outdated || refusal.gitOperation ? undefined : (
      <RowFailureNote error={error} />
    );
  };

  // One line that says what to do next; the rest is in the state's (i).
  const statusOf = (work: ActiveWork) => {
    const notice = failureNote(work.taskId, work.state);
    if (isGitInTheWay(work.answer)) {
      return {
        notice,
        detail: t('workflowExecution.answer.waits.git'),
        detailHint: (
          <StateHint
            text={t('workflowExecution.answer.gitHint')}
            label={t('workflowExecution.answer.why')}
          />
        ),
      };
    }

    if (work.state !== 'outcome-unknown') {
      return { notice };
    }

    const kind = work.unrecorded ? 'unrecorded' : 'unknown';
    const stillUnknown = workflowRefusalOf(rows.failureOf(work.taskId)).stillUnknown === true;

    return {
      hint: <StateHint text={t(`workflowExecution.nowGrammar.${kind}Hint`)} />,
      // A refused or lost check says so instead of the line.
      ...(notice && !stillUnknown
        ? { notice }
        : { detail: <UnknownStatusLine unrecorded={work.unrecorded} checked={stillUnknown} /> }),
    };
  };

  const workRow = ({ key, work, commands }: (typeof inProgress)[number]) => {
    const state = shownStateOf(work);

    return (
      <TaskWorkRow
        key={key}
        work={{ ...work, state }}
        href={fullTaskHref(work.taskId)}
        onOpenTask={() => onOpenTask(work.taskId)}
        commands={commandsOf(key, commands, work.taskTitle, state === 'stopped')}
        {...statusOf(work)}
      />
    );
  };

  const decisionRow = (decision: DecisionInNow) => (
    <DecisionRow
      key={decision.key}
      decision={decision}
      commands={commandsOf(decision.key, decision.commands, decision.title)}
    />
  );

  const shownInProgress = expanded ? inProgress : inProgress.slice(0, IN_PROGRESS_VISIBLE);
  const hiddenInProgress = inProgress.slice(IN_PROGRESS_VISIBLE);
  const hiddenNeedYou = hiddenInProgress.filter(({ work }) => work.needsOwner).length;
  const needsYouCount =
    (ownRow ? 1 : 0) +
    needsYou.length +
    decisionsForOwner.length +
    attentionItems.length +
    leftToOwner.length +
    (automationNeedsOwner ? 1 : 0);
  const automationRow = automation ? (
    <AutomationRow automation={automation} primary={primary === 'automation'} stale={stale} />
  ) : null;
  // Why the starts wait is said only where a row offers one. The work of an unfinished step
  // holds no button: that step comes first, and the start dialog names its files.
  const waitsForWork =
    !startsHeld &&
    git.state?.waits.runWithAgent === 'attempt-open' &&
    [...leftToOwner, ...nexts].some(({ row, queued: isQueued }) => !isQueued && !row.humanOnly);
  const startsWait =
    waitsForWork ||
    (heldReason !== undefined && (leftToOwner.length > 0 || nexts.some((row) => !row.queued)));
  // The step's own block says the operation itself; here only for what these rows cannot do.
  const saysOperation =
    operation !== undefined &&
    (activeWorks.some(({ state }) => state === 'stopped') ||
      (!ownPrimary &&
        (leftToOwner.length > 0 ||
          nexts.length > 0 ||
          automation !== undefined ||
          (ownRow !== undefined && operationForAll !== undefined))));
  const startsWaitLine = (
    <Typography
      as="p"
      variant="body-sm"
      id={NEXT_HELD_ID}
      className="flex items-start gap-1.5 py-1 text-content-secondary"
      data-now-next-held=""
    >
      <span className="flex h-[1lh] shrink-0 items-center">
        <Icon name="info" size="sm" aria-hidden="true" />
      </span>
      {heldReason ?? t('workflowExecution.nowGrammar.startsWaitForWork')}
    </Typography>
  );
  const startRow = ({
    key,
    row,
    target,
    commands,
    queued: isQueued,
  }: ReturnType<typeof nextEntryOf>) => {
    const starting = rows.starting(row.taskId, readAt);
    const opening =
      rows.openAgent.isPending &&
      (typeof rows.openAgent.variables === 'string'
        ? rows.openAgent.variables === row.taskId
        : rows.openAgent.variables?.taskId === row.taskId);

    return (
      <NextWorkRow
        key={key}
        specId={specId}
        row={row}
        target={target}
        starting={starting}
        queued={isQueued}
        leftToOwner={ownStarts.has(row.taskId)}
        href={fullTaskHref(row.taskId)}
        onOpenTask={() => onOpenTask(row.taskId)}
        commands={
          target && row.nextExecution ? (
            <ExecutionSplitButton
              specId={specId}
              target={target}
              hasAgentOption={offersAgent(row.nextExecution.agent) && !target.gitOperation}
              primaryVariant={primary === key ? 'primary' : 'secondary'}
              primaryDescribedBy={startsHeld || waitsForWork ? NEXT_HELD_ID : undefined}
              agentDisabled={startsHeld || starting || opening || stale}
              manualDisabled={
                stale ||
                heldReason !== undefined ||
                operationForAll !== undefined ||
                rows.startManual.isPending
              }
              manualBusy={
                starting ||
                (rows.startManual.isPending && rows.startManual.variables === row.taskId)
              }
              onSelectAgent={(selection) =>
                rows.openAgent.mutate({
                  taskId: row.taskId,
                  ...(selection ? { session: selection } : {}),
                })
              }
              onExecuteManual={() =>
                row.label.kind === 'fresh'
                  ? onOpenTask(row.taskId, 'now')
                  : rows.startManual.mutate(row.taskId)
              }
            />
          ) : (
            commandsOf(key, commands)
          )
        }
        notice={failureNote(row.taskId)}
      />
    );
  };

  const nextCount = next !== undefined && next !== 'failed' ? next.count : 0;

  return (
    <div className="grid min-w-0 gap-4" data-now-groups="">
      {operation && saysOperation ? (
        <InlineNote
          tone="attention"
          {...(heldReason ? {} : { id: NEXT_HELD_ID })}
          data-now-git-operation=""
        >
          <GitOperationText specId={specId} operation={operation} />
        </InlineNote>
      ) : null}
      {blockerFiles !== undefined ? (
        <InlineNote
          tone="attention"
          icon={productIcons.uncommittedFiles}
          className="py-1.5"
          data-now-checkout-blocker=""
        >
          <span className="flex flex-wrap items-center gap-x-3 gap-y-3.5">
            <span>
              {decisionCommit?.text ?? t('workflowExecution.nowGrammar.checkoutBlocker')}
              {' · '}
              {/* The (i) never wraps to a line of its own. */}
              <span className="whitespace-nowrap">
                {t('workflowExecution.nowGrammar.checkoutFiles', { count: blockerFiles })}
                {decisionCommit ? (
                  <StateHint text={decisionCommit.hint} label={t('workflowExecution.answer.why')} />
                ) : null}
              </span>
            </span>
            <Button
              size="sm"
              variant={primary === 'blocker' && !git.isAwaited ? 'primary' : 'secondary'}
              // One line of text tall in the row, so the text stays beside its icon.
              className="-my-1.5"
              disabled={stale || git.isAwaited}
              onClick={() => setCommitting(true)}
            >
              {t('workflowExecution.nowGrammar.commitChanges')}
            </Button>
          </span>
        </InlineNote>
      ) : null}
      {automationRow && !automationNeedsOwner ? (
        <ul className="grid min-w-0">{automationRow}</ul>
      ) : null}
      {needsYouCount > 0 ? (
        <NowGroup
          group="needs-you"
          label={t('workflowExecution.nowGrammar.groups.needs-you')}
          count={needsYouCount}
          {...(startsWait && leftToOwner.length > 0 ? { lead: startsWaitLine } : {})}
        >
          {ownRow}
          {needsYou.map(workRow)}
          {decisionsForOwner.map(decisionRow)}
          {attentionItems.map(({ key, entry, commands }) => (
            <AttentionWorkRow key={key} entry={entry} commands={commandsOf(key, commands)} />
          ))}
          {leftToOwner.map(startRow)}
          {automationNeedsOwner ? automationRow : null}
        </NowGroup>
      ) : null}
      {inProgress.length + decisionsInWork.length > 0 ? (
        <NowGroup
          group="in-progress"
          label={t('workflowExecution.nowGrammar.groups.in-progress')}
          count={inProgress.length + decisionsInWork.length}
          footer={
            hiddenInProgress.length > 0 ? (
              <DisclosureToggle expanded={expanded} onClick={() => setExpanded((open) => !open)}>
                {expanded
                  ? t('workflowExecution.now.showLess')
                  : [
                      t('workflowExecution.nowGrammar.showMore', {
                        count: hiddenInProgress.length,
                      }),
                      hiddenNeedYou > 0
                        ? t('workflowExecution.nowGrammar.hiddenNeedYou', { count: hiddenNeedYou })
                        : undefined,
                    ]
                      .filter(Boolean)
                      .join(' ')}
              </DisclosureToggle>
            ) : undefined
          }
        >
          {decisionsInWork.map(decisionRow)}
          {shownInProgress.map(workRow)}
        </NowGroup>
      ) : null}
      {next === 'failed' ? (
        <InlineNote tone="attention" data-now-next-unreadable="">
          {t('workflowExecution.nowGrammar.nextUnreadable')}
        </InlineNote>
      ) : null}
      {nexts.length + decisionsNext.length > 0 ? (
        <NowGroup
          group="next"
          label={t('workflowExecution.nowGrammar.groups.next')}
          count={nextCount + decisionsNext.length}
          trailing={
            nextCount > nexts.length && onOpenReadyTasks ? (
              <TextAction
                chevron="navigate"
                className="min-h-6 text-body-sm"
                onClick={() =>
                  onOpenReadyTasks(typeof next === 'object' && (next.continuations ?? 0) > 0)
                }
              >
                {t('workflowExecution.nowGrammar.viewAll')}
              </TextAction>
            ) : undefined
          }
          {...(startsWait && leftToOwner.length === 0 ? { lead: startsWaitLine } : {})}
        >
          {decisionsNext.map(decisionRow)}
          {nexts.map(startRow)}
        </NowGroup>
      ) : null}
      {rows.dialogs}
      <CommitPanel
        specId={specId}
        open={committing}
        onOpenChange={setCommitting}
        defaultMessage={(count) =>
          t('git.commit.defaultMessage', { title: specTitle ?? specId, count })
        }
      />
    </div>
  );
}

/**
 * A Task that can start: its title, then one line `step · state` ("Review · Ready to continue",
 * the Tasks list's words; "Implementation · Changes requested"), and Run with agent. A fresh Task's first step is not in the
 * Tasks list read: its kind alone stands there ("Backend"); Next and the start mark already say it
 * can start (owner, 2026-12-11).
 */
function NextWorkRow({
  specId,
  row,
  target,
  starting,
  queued,
  leftToOwner,
  href,
  onOpenTask,
  commands,
  notice,
}: {
  readonly specId: string;
  readonly row: NextRow;
  readonly target?: ExecutionTargetSummary | undefined;
  readonly starting: boolean;
  /** Automation starts it: that says when, so the row does not say that it can start. */
  readonly queued: boolean;
  /** Automation goes on by itself elsewhere, so the row says that this start is the owner's. */
  readonly leftToOwner: boolean;
  readonly href: string;
  readonly onOpenTask: () => void;
  readonly commands: ReactNode;
  readonly notice?: ReactNode;
}) {
  const { t } = useTranslation();
  const label = row.label;
  const state = starting
    ? { text: t('workflowExecution.nowGrammar.creatingSession'), tone: 'info' as const }
    : label.kind === 'changes-requested'
      ? { text: t('workflowExecution.nowGrammar.changesRequested'), tone: 'attention' as const }
      : label.kind === 'fresh' || queued
        ? undefined
        : t(leftToOwner ? 'automation.leftToYou' : 'taskOverview.row.readyToContinue');

  return (
    <NowRow
      data={starting ? 'starting' : `next:${label.kind}`}
      mark={
        starting
          ? runningMark
          : label.kind === 'changes-requested'
            ? changesRequestedMark
            : readyToContinueMark
      }
      title={row.title}
      open={{ href, onOpen: onOpenTask }}
      facts={
        <div className="grid min-w-0 gap-0.5">
          <span className="min-w-0">
            <NowFacts
              parts={[
                row.stepTitle ?? row.typeTitle,
                state,
                queued && !starting ? t('automation.queued') : undefined,
              ]}
            />
          </span>
          {target && !target.gitOperation && !starting ? (
            <ExecutionTargetLine
              specId={specId}
              target={target}
              linkSession={false}
              showAgent={false}
            />
          ) : null}
        </div>
      }
      commands={commands}
      notice={notice}
    />
  );
}

/**
 * Why a row's command did not happen: the operation's typed refusal, or that the Task moved on since
 * the row was read (the page reads again meanwhile); the Task is where it can be done now.
 */
function RowFailureNote({ error }: { readonly error: unknown }) {
  const { t } = useTranslation();
  const refusal = workflowRefusalOf(error);
  const baseText =
    error instanceof SessionMissing
      ? t('workflowExecution.agentAttempt.unknown.noSession')
      : error instanceof RowMovedOn
        ? t('workflowExecution.nowGrammar.movedOn')
        : t(workflowRefusalKey(refusal), { tasks: openTasksText(t, refusedTasks(refusal)) });
  const text =
    !(error instanceof RowMovedOn || error instanceof SessionMissing) &&
    !refusal.outcomeUnknown &&
    refusal.draftConflicts.length === 0 &&
    refusal.code === 'WORKFLOW_INPUT_INVALID' &&
    refusal.detail
      ? `${baseText} ${refusal.detail}`
      : baseText;

  return (
    <InlineNote tone="danger" icon="circle-alert" role="alert">
      <span>{text}</span>
    </InlineNote>
  );
}
