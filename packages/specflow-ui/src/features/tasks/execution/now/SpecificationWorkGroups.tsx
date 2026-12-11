import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, InlineNote, Link } from '@nevo/ui';
import type { ActiveWork, RecentResult } from '@nevo/specflow-contracts/specs/workspace';
import { DisclosureToggle } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { CommitPanel } from '../../../git';
import { useCheckoutGitState } from '../../../git/read-model';
import { useOpenSession } from '../agent/useOpenSession';
import { openTasksText } from '../presentation';
import { workflowRefusalKey, workflowRefusalOf } from '../refusal';
import {
  AttentionWorkRow,
  needsYouAttention,
  useAttentionCommands,
  type AttentionEntry,
} from './AttentionWorkRow';
import {
  IN_PROGRESS_VISIBLE,
  primaryKeyOf,
  type NextRow,
  type NextWork,
  type PrimaryCandidate,
} from './nowModel';
import { NowFacts, NowGroup, NowRow, nowToneText, runningMark } from './NowRows';
import { useNowStale } from './nowStale';
import {
  RowCommands,
  TaskWorkRow,
  hasAvailableCommand,
  taskWorkCommands,
  type RowCommand,
} from './TaskWorkRow';
import { RowMovedOn, useTaskRowCommands } from './useTaskRowCommands';

export interface SpecificationWorkGroupsProps {
  readonly specId: string;
  readonly activeWorks: readonly ActiveWork[];
  /** Every contributed attention entry; the groups keep the Needs you ones (§5.4a). */
  readonly attention: readonly AttentionEntry[];
  /** Next from the Tasks list; `undefined` while it is read, `'failed'` when it could not be. */
  readonly next: NextWork | 'failed' | undefined;
  /** When the workspace the rows come from was read (a start settled after it still shows). */
  readonly readAt: number;
  /** The Specification step's own Needs you row (Re-evaluate wait): first, and the primary. */
  readonly ownRow?: ReactNode;
  /** The Specification step's own block (an ordinary step) holds the page's primary. */
  readonly ownPrimary?: boolean;
  readonly fullTaskHref: (taskId: string) => string;
  /** Opens the Task; `now` lands on its NOW, where the step's own commands and dialogs are. */
  readonly onOpenTask: (taskId: string, section?: 'now') => void;
  /** The Tasks page filtered to the Tasks that can start ("All ready tasks"). */
  readonly onOpenReadyTasks?: () => void;
  /** Opens a Task item's feedback (the Task page, where its feedback is). */
  readonly onOpenFeedback?: (result: RecentResult) => void;
}

/**
 * The Specification's work at its wait step (spec §5.3, §5.4): Needs you (its own row, then the
 * Tasks' open attempts that need the owner, then the attention items that are their own rows),
 * In progress (the other open attempts, 4 then "Show N more"), Next (at most 3 Tasks that can
 * start, continuations first). An empty group never renders; one command on the page is the
 * primary (`primaryKeyOf`). The checkout blocker leads when agents wait for a clean checkout.
 */
export function SpecificationWorkGroups({
  specId,
  activeWorks,
  attention,
  next,
  readAt,
  ownRow,
  ownPrimary = false,
  fullTaskHref,
  onOpenTask,
  onOpenReadyTasks,
  onOpenFeedback,
}: SpecificationWorkGroupsProps) {
  const { t } = useTranslation();
  const stale = useNowStale();
  const [expanded, setExpanded] = useState(false);
  const [committing, setCommitting] = useState(false);
  const rows = useTaskRowCommands(specId);
  const openSession = useOpenSession();
  const attentionCommands = useAttentionCommands();
  const git = useCheckoutGitState(specId);
  const blockerFiles = git.state?.waits.runWithAgent ? git.state.files.length : undefined;

  const unknown = activeWorks.find((work) => work.state === 'outcome-unknown');
  const needsYouWorks = activeWorks.filter((work) => work.needsOwner);
  const inProgressWorks = activeWorks.filter((work) => !work.needsOwner);
  const attentionRows = needsYouAttention(attention, activeWorks);
  const nextRows = next === 'failed' || next === undefined ? [] : next.rows;

  const workCommands = (work: ActiveWork) =>
    taskWorkCommands(work, t, {
      openTask: () => onOpenTask(work.taskId, 'now'),
      ...(work.sessionId && openSession ? { openSession: () => openSession(work.sessionId!) } : {}),
      stop: () => rows.stop.mutate(work.taskId),
      stopping: rows.stop.isPending && rows.stop.variables === work.taskId,
      checkOutcome: () => rows.checkOutcome.mutate(work.taskId),
      checking: rows.checkOutcome.isPending && rows.checkOutcome.variables === work.taskId,
    });
  const nextCommands = (row: NextRow): readonly RowCommand[] => {
    const starting = rows.starting(row.taskId, readAt);
    const opening = rows.openAgent.isPending && rows.openAgent.variables === row.taskId;
    const feedback =
      row.label.kind === 'changes-requested' && row.label.result.hasFeedback && onOpenFeedback
        ? [
            {
              id: 'feedback',
              label: t('workflowExecution.nowGrammar.viewFeedback'),
              onPress: () =>
                onOpenFeedback((row.label as { readonly result: RecentResult }).result),
              act: false,
            },
          ]
        : [];

    if (row.humanOnly) {
      // Only a person may do its next step: the manual start is on the Task, at its NOW.
      return [
        {
          id: 'open',
          label: t('workflowExecution.nowGrammar.startOnTask'),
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
        // An unknown outcome holds every agent start (SD5); a start in flight is not sent twice.
        disabled: unknown !== undefined || starting,
        busy: opening,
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
  const nexts = nextRows.map((row) => ({
    key: `next:${row.taskId}`,
    row,
    commands: nextCommands(row),
  }));
  const candidates: PrimaryCandidate[] = [
    ...(ownRow || ownPrimary ? [{ key: 'own', group: 'needs-you' as const, available: true }] : []),
    ...[...needsYou, ...attentionItems].map(({ key, commands }) => ({
      key,
      group: 'needs-you' as const,
      available: hasAvailableCommand(commands, stale),
    })),
    ...(blockerFiles !== undefined
      ? [{ key: 'blocker', group: 'blocker' as const, available: !stale }]
      : []),
    ...inProgress.map(({ key, commands }) => ({
      key,
      group: 'in-progress' as const,
      available: hasAvailableCommand(commands, stale),
    })),
    ...nexts.map(({ key, commands }) => ({
      key,
      group: 'next' as const,
      available: hasAvailableCommand(commands, stale),
    })),
  ];
  const primary = primaryKeyOf(candidates, { stale, outcomeUnknown: unknown !== undefined });
  const commandsOf = (key: string, commands: readonly RowCommand[]) =>
    commands.length > 0 ? (
      <RowCommands commands={commands} primary={primary === key} stale={stale} />
    ) : undefined;
  const failureNote = (taskId: string) => {
    const error = rows.failureOf(taskId);

    return error === undefined ? undefined : (
      <RowFailureNote error={error} onOpenTask={() => onOpenTask(taskId, 'now')} />
    );
  };

  const workRow = ({ key, work, commands }: (typeof inProgress)[number]) => (
    <TaskWorkRow
      key={key}
      work={work}
      href={fullTaskHref(work.taskId)}
      onOpenTask={() => onOpenTask(work.taskId)}
      commands={commandsOf(key, commands)}
      // What an unknown outcome holds and what Check outcome does (explain before action).
      detail={
        work.state === 'outcome-unknown'
          ? t('workflowExecution.nowGrammar.unknownDetail')
          : undefined
      }
      notice={failureNote(work.taskId)}
    />
  );

  const shownInProgress = expanded ? inProgress : inProgress.slice(0, IN_PROGRESS_VISIBLE);
  const hiddenInProgress = inProgress.slice(IN_PROGRESS_VISIBLE);
  const hiddenNeedYou = hiddenInProgress.filter(({ work }) => work.needsOwner).length;
  const needsYouCount = (ownRow ? 1 : 0) + needsYou.length + attentionItems.length;
  const nextCount = next !== undefined && next !== 'failed' ? next.count : 0;

  return (
    <div className="grid min-w-0 gap-4" data-now-groups="">
      {blockerFiles !== undefined ? (
        <InlineNote
          tone="attention"
          icon={productIcons.uncommittedFiles}
          data-now-checkout-blocker=""
        >
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span>
              {t('workflowExecution.nowGrammar.checkoutBlocker')}
              {' · '}
              {t('workflowExecution.nowGrammar.checkoutFiles', { count: blockerFiles })}
            </span>
            <Button
              size="sm"
              variant={primary === 'blocker' ? 'primary' : 'secondary'}
              disabled={stale}
              onClick={() => setCommitting(true)}
            >
              {t('workflowExecution.nowGrammar.commitChanges')}
            </Button>
          </span>
        </InlineNote>
      ) : null}
      {needsYouCount > 0 ? (
        <NowGroup
          group="needs-you"
          label={t('workflowExecution.nowGrammar.groups.needs-you')}
          count={needsYouCount}
        >
          {ownRow}
          {needsYou.map(workRow)}
          {attentionItems.map(({ key, entry, commands }) => (
            <AttentionWorkRow key={key} entry={entry} commands={commandsOf(key, commands)} />
          ))}
        </NowGroup>
      ) : null}
      {inProgress.length > 0 ? (
        <NowGroup
          group="in-progress"
          label={t('workflowExecution.nowGrammar.groups.in-progress')}
          count={inProgress.length}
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
          {shownInProgress.map(workRow)}
        </NowGroup>
      ) : null}
      {next === 'failed' ? (
        <InlineNote tone="attention" icon="circle-alert" data-now-next-unreadable="">
          {t('workflowExecution.nowGrammar.nextUnreadable')}
        </InlineNote>
      ) : nexts.length > 0 ? (
        <NowGroup
          group="next"
          label={t('workflowExecution.nowGrammar.groups.next')}
          count={nextCount}
          trailing={
            nextCount > nexts.length && onOpenReadyTasks ? (
              <Link
                href="#"
                className="inline-flex items-center gap-1"
                onClick={(event) => {
                  event.preventDefault();
                  onOpenReadyTasks();
                }}
              >
                {t('workflowExecution.nowGrammar.allReadyTasks')}
                <span aria-hidden="true">›</span>
              </Link>
            ) : undefined
          }
        >
          {nexts.map(({ key, row, commands }) => (
            <NextWorkRow
              key={key}
              row={row}
              starting={rows.starting(row.taskId, readAt)}
              held={unknown?.taskTitle}
              href={fullTaskHref(row.taskId)}
              onOpenTask={() => onOpenTask(row.taskId)}
              commands={commandsOf(key, commands)}
              notice={failureNote(row.taskId)}
            />
          ))}
        </NowGroup>
      ) : null}
      {rows.dialogs}
      <CommitPanel
        specId={specId}
        open={committing}
        onOpenChange={setCommitting}
        defaultMessage={(count) => t('git.commit.defaultMessage', { title: specId, count })}
      />
    </div>
  );
}

/** A Task that can start: its type, what it is ready for, and Run with agent. */
function NextWorkRow({
  row,
  starting,
  held,
  href,
  onOpenTask,
  commands,
  notice,
}: {
  readonly row: NextRow;
  readonly starting: boolean;
  /** An agent's outcome is unknown: every agent start waits for it (its Task's title). */
  readonly held?: string | undefined;
  readonly href: string;
  readonly onOpenTask: () => void;
  readonly commands: ReactNode;
  readonly notice?: ReactNode;
}) {
  const { t } = useTranslation();
  const label = row.label;
  const state = starting
    ? { text: t('workflowExecution.nowGrammar.creatingSession'), tone: 'info' as const }
    : label.kind === 'fresh'
      ? t('workflowExecution.nowGrammar.readyToStart')
      : label.kind === 'continuation'
        ? t('workflowExecution.nowGrammar.readyFor', { step: label.step })
        : label.kind === 'changes-requested'
          ? { text: t('workflowExecution.nowGrammar.changesRequested'), tone: 'attention' as const }
          : t('workflowExecution.nowGrammar.readyNextStep');

  return (
    <NowRow
      data={starting ? 'starting' : `next:${label.kind}`}
      mark={
        starting
          ? runningMark
          : label.kind === 'changes-requested'
            ? { icon: 'undo', className: nowToneText.attention }
            : { icon: productIcons.task.item, className: nowToneText.neutral }
      }
      title={row.title}
      open={{ href, onOpen: onOpenTask }}
      facts={
        <NowFacts
          parts={[
            row.typeTitle,
            state,
            held && !starting
              ? {
                  text: t('workflowExecution.nowGrammar.waitsForOutcome', { subject: held }),
                  tone: 'attention',
                }
              : undefined,
          ]}
        />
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
function RowFailureNote({
  error,
  onOpenTask,
}: {
  readonly error: unknown;
  readonly onOpenTask: () => void;
}) {
  const { t } = useTranslation();
  const refusal = workflowRefusalOf(error);
  const text =
    error instanceof RowMovedOn
      ? t('workflowExecution.nowGrammar.movedOn')
      : t(workflowRefusalKey(refusal), { tasks: openTasksText(t, refusal.openTasks) });

  return (
    <InlineNote tone="danger" icon="circle-alert" role="alert">
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{text}</span>
        <Link
          href="#"
          onClick={(event) => {
            event.preventDefault();
            onOpenTask();
          }}
        >
          {t('workflowExecution.nowGrammar.openTask')}
        </Link>
      </span>
    </InlineNote>
  );
}
