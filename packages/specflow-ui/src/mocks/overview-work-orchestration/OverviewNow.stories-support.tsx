import { useState, type ComponentProps, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { CircleStop } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  AccentBlock,
  Button,
  Icon,
  InformationList,
  InlineNote,
  ProgressDistribution,
  Spinner,
  Typography,
  cn,
  type IconGlyph,
  type StatusTone,
} from '@nevo/ui';
import { DisclosureToggle, TextAction } from '../../shared/actions';
import { formatRelativeTime, useNow } from '../../shared/operations/panel/relativeTime';
import { productIcons } from '../../shared/product-icons';
import { SessionProviderIcon } from '../../features/sessions';
import { WorkspaceSection } from '../../shared/workspace-section';
import { taskProgressParts } from '../../features/tasks/execution/progress/TaskProgress';
import { progressBlockMeasure } from '../../features/tasks/execution/progress/measure';
import { StepProgress } from '../../features/tasks/execution/progress/StepProgress';
import { stepTrack } from '../../features/tasks/execution/presentation';
import { useCopy } from './copy.stories-support';
import {
  FOCUS_TASK,
  SPEC_STEPS,
  groupOfState,
  lastCompletedOf,
  progressOf,
  specProjectionOf,
  taskGroupsOf,
  taskTitleOf,
  workOf,
  worksOf,
  type GapCompletedWork,
  type GapWork,
  type SpecScenario,
  type WorkGroup,
  type WorkState,
} from './fixtures.stories-support';

/*
 * PRESENTATION MOCK ONLY. Design v2: ONE NOW grammar for the Specification and the Task.
 * - The same row (`WorkRow`) for the same fact: subject, then "step · state · time", an optional
 *   detail sentence, and ONE command chosen by the state (`commandOf`). On the Specification the
 *   subject is the Task (the row opens it); on the Task the subject is the step (the page is the Task).
 * - The same groups and labels (Needs you, In progress, Next, Done) and the same primary rule
 *   (`primaryKeyOf`): decisions → checkout repair → your/agent work in progress → first startable.
 * - The same "Last completed" block (pending results never appear in it).
 * - The Task screen adds only the manual alternative of a start ("Start myself", secondary, O1 = A).
 * Implementation would make TaskNow and the Specification Now compose these parts (design.md).
 * Touch: every row target and command is at least 44 px tall on coarse pointers.
 */

const toneText: Record<StatusTone, string> = {
  neutral: 'text-content-secondary',
  info: 'text-status-info',
  success: 'text-status-success',
  attention: 'text-status-attention',
  danger: 'text-content-error',
};

const touch = 'pointer-coarse:min-h-11';

export interface NowHandlers {
  readonly onOpenTask: (taskId: string) => void;
  readonly onOpenSession: (sessionId: string) => void;
  readonly onOpenWorkflow: () => void;
  readonly onRunWithAgent: (taskId: string) => void;
  readonly onFinish: (taskId: string) => void;
  readonly onCommit: () => void;
  readonly onDecide: (taskId: string) => void;
  readonly onOpenFeedback: () => void;
  readonly onOpenReadyTasks: () => void;
}

const stateTone: Record<WorkState, StatusTone> = {
  'owner-working': 'info',
  'agent-working': 'info',
  stopping: 'info',
  confirm: 'attention',
  question: 'attention',
  interrupted: 'danger',
  unknown: 'attention',
  'on-hold': 'attention',
  ready: 'neutral',
  'ready-after-feedback': 'attention',
  'ready-for-review': 'neutral',
  done: 'success',
};

function iconOf(work: GapWork, launching: boolean): { icon: IconGlyph; className: string } {
  if (launching || work.state === 'agent-working' || work.state === 'stopping') {
    return {
      icon: 'loader',
      className: cn(toneText.info, 'animate-spin motion-reduce:animate-none'),
    };
  }

  switch (groupOfState(work.state)) {
    case 'needs-you':
      return { icon: 'circle-alert', className: toneText[stateTone[work.state]] };
    case 'done':
      return { icon: 'circle-check', className: toneText.success };
    case 'in-progress':
      return { icon: productIcons.ownerWorking, className: toneText.info };
    default:
      return {
        icon: work.state === 'ready' ? productIcons.task.item : productIcons.workflowStep,
        className: toneText.neutral,
      };
  }
}

/**
 * The one primary command of a NOW: decisions, then checkout repair, then work in progress, then a
 * start. None while the page is shown as last read (a disabled filled button is never the primary),
 * and none while an agent's outcome is unknown (nothing can be saved; its row only re-checks).
 */
export function primaryKeyOf(
  works: readonly GapWork[],
  gitBlocked: boolean,
  stale = false,
): string | undefined {
  if (stale || works.some((work) => work.state === 'unknown')) {
    return undefined;
  }

  const needs = works.find((work) => groupOfState(work.state) === 'needs-you');
  if (needs) {
    return `row:${needs.taskId}`;
  }

  if (gitBlocked) {
    return 'blocker';
  }

  const progress = works.find(
    (work) => work.state === 'owner-working' || work.state === 'agent-working',
  );
  if (progress) {
    return `row:${progress.taskId}`;
  }

  const start = nextOf(works)[0];

  return start ? `row:${start.taskId}` : undefined;
}

/**
 * O6 = A: Next suggests at most 3 in total, continuations of started Tasks (after feedback, ready
 * for review) before fresh starts; plan order within each.
 */
const continuation = (work: GapWork) =>
  work.state === 'ready-after-feedback' || work.state === 'ready-for-review';
export const nextOf = (works: readonly GapWork[]) => {
  const next = works.filter((work) => groupOfState(work.state) === 'next');

  return [...next.filter(continuation), ...next.filter((work) => !continuation(work))];
};

export const outcomeHoldOf = (works: readonly GapWork[]) =>
  works.find((work) => work.state === 'unknown')?.taskId;

/** One row of work: the subject block (a 44 px target when it opens the Task), then one command. */
function WorkRow({
  icon,
  title,
  facts,
  executor,
  detail,
  actions,
  onOpen,
}: {
  readonly icon: { icon: IconGlyph; className: string };
  readonly title: string;
  readonly facts: ReactNode;
  /** The agent of an attempt (N1): provider mark, then "Claude Code · Opus 5.5", as NowExecutor names it. */
  readonly executor?: {
    readonly provider: string;
    readonly providerTitle: string;
    readonly modelTitle: string;
  };
  readonly detail?: string;
  readonly actions?: ReactNode;
  readonly onOpen?: () => void;
}) {
  const body = (
    <>
      <span className="flex h-6 shrink-0 items-center">
        <Icon name={icon.icon} size="sm" aria-hidden="true" className={icon.className} />
      </span>
      <span className="grid min-w-0 gap-0.5">
        <span className="line-clamp-2 text-body-md font-medium text-content-primary [overflow-wrap:anywhere] group-hover/row:underline">
          {title}
        </span>
        <span className="text-body-sm [overflow-wrap:anywhere]">{facts}</span>
        {executor ? (
          <span
            className="flex min-w-0 items-center gap-1.5 text-body-sm text-content-secondary"
            data-now-row-executor=""
          >
            <SessionProviderIcon providerId={executor.provider} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{`${executor.providerTitle} · ${executor.modelTitle}`}</span>
          </span>
        ) : null}
        {detail ? (
          <span className="text-body-sm text-content-secondary [overflow-wrap:anywhere]">
            {detail}
          </span>
        ) : null}
      </span>
    </>
  );

  return (
    <li
      className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 pointer-coarse:gap-y-0"
      data-now-work-row=""
    >
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            'group/row -mx-1 flex min-w-0 flex-1 basis-56 cursor-pointer items-start gap-3 rounded-control px-1 py-1 text-left underline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-ring',
            touch,
          )}
          data-now-row-target=""
        >
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 basis-56 items-start gap-3 py-1">{body}</div>
      )}
      {actions ? (
        <span className="ml-8 flex shrink-0 flex-wrap items-center gap-2 py-1 pointer-coarse:py-0 sm:ml-0">
          {actions}
        </span>
      ) : null}
    </li>
  );
}

function Facts({
  parts,
}: {
  readonly parts: readonly (ReactNode | { text: string; tone: StatusTone })[];
}) {
  return (
    <>
      {parts
        .filter((part) => part !== undefined && part !== '')
        .map((part, index) => (
          <span key={index}>
            {index > 0 ? <span className="text-content-muted"> · </span> : null}
            {typeof part === 'object' && part !== null && 'tone' in part ? (
              <span className={toneText[part.tone]}>{part.text}</span>
            ) : (
              <span className="text-content-secondary">{part}</span>
            )}
          </span>
        ))}
    </>
  );
}

function Group({
  label,
  count,
  trailing,
  children,
}: {
  readonly label: string;
  readonly count?: number;
  /** v4: the group's own link on its label line ("All ready tasks"), not a line of its own. */
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="grid min-w-0 gap-0.5" aria-label={label}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <Typography as="h3" variant="label-sm" className="text-content-secondary">
          {label}
        </Typography>
        {count !== undefined && count > 1 ? (
          <Typography as="span" variant="body-sm" className="text-content-muted">
            {count}
          </Typography>
        ) : null}
        {trailing ? <span className="ml-auto text-body-sm">{trailing}</span> : null}
      </div>
      <ul className="grid min-w-0">{children}</ul>
    </section>
  );
}

interface RowOptions {
  readonly context: 'spec' | 'task';
  readonly primary: boolean;
  readonly launching: boolean;
  readonly gitBlocked: boolean;
  /** The page is shown as last read (N4): commands that change state are off, navigation stays. */
  readonly stale: boolean;
  /** A Task whose agent outcome is unknown holds the checkout: nothing else can be saved (N2). */
  readonly outcomeHold: string | undefined;
  readonly handlers: NowHandlers;
  readonly scenario: SpecScenario;
}

/** The states of an agent's attempt: the row names its executor (provider mark, agent · model). */
const AGENT_ATTEMPT: readonly WorkState[] = [
  'agent-working',
  'stopping',
  'question',
  'interrupted',
  'unknown',
  'confirm',
];

/**
 * The row of one work item, identical on both screens except the subject (Task vs step) and the
 * result decision (decided on the Task; the Specification row opens it, as `confirm-result` does today).
 * Every command is a real action of today's code or plain navigation (design.md §5):
 * - Stop agent: `stopAgentExecution` (direct, no confirmation; in the executor group since 2026-11-27).
 * - Resume agent / Take over…: `startAgentExecution` with `expected` / `takeOverAgentExecution`.
 * - Check outcome: `managedSessionsApi.reconcile` (asks again; saves nothing).
 * - Confirm / Reject…: `confirmResult` / `rejectResult`; Resume task / Cancel task…: `resume-task` /
 *   `cancel-task` (task status `ready` / `cancelled`).
 * - Open session, Answer the question, Review result: navigation.
 */
function WorkItemRow({ work, options }: { readonly work: GapWork; readonly options: RowOptions }) {
  const copy = useCopy();
  const { i18n } = useTranslation();
  const now = useNow();
  const { context, primary, launching, gitBlocked, stale, outcomeHold, handlers } = options;
  const step = work.attempt > 1 ? copy.attempt(work.step.title, work.attempt) : work.step.title;
  const time = formatRelativeTime(work.at, now, i18n.language) ?? '';
  const group = groupOfState(work.state);
  const when =
    work.state === 'ready' ? undefined : group === 'in-progress' ? copy.sinceAgo(time) : time;
  const variant = primary ? ('primary' as const) : ('secondary' as const);
  const held =
    outcomeHold !== undefined &&
    outcomeHold !== work.taskId &&
    (group === 'next' || work.state === 'owner-working');
  const agentBlocked = (gitBlocked && group === 'next') || held;
  const state = launching
    ? { text: copy.creatingSession, tone: 'info' as const }
    : { text: copy.stateText[work.state], tone: stateTone[work.state] };
  const btn = (
    label: string,
    props: {
      variant?: 'primary' | 'secondary';
      icon?: ComponentProps<typeof Button>['leadingIcon'];
      onClick?: () => void;
      act?: boolean;
    } = {},
  ) => (
    <Button
      size="sm"
      variant={props.variant ?? 'secondary'}
      className={touch}
      {...(props.icon ? { leadingIcon: props.icon } : {})}
      // A command that changes state is off while the page is shown as last read; navigation stays.
      disabled={(props.act ?? true) && stale}
      onClick={props.onClick}
    >
      {label}
    </Button>
  );
  const openSession = (label = copy.openSession, v: 'primary' | 'secondary' = 'secondary') =>
    btn(label, {
      variant: v,
      icon: productIcons.session.item,
      act: false,
      onClick: () => handlers.onOpenSession(work.sessionId!),
    });
  const stopAgent = btn(copy.command.stopAgent, { icon: CircleStop });

  let command: ReactNode;
  if (launching) {
    command = (
      <Button size="sm" variant="secondary" disabled className={touch}>
        <Spinner size="sm" /> {copy.starting}
      </Button>
    );
  } else {
    switch (work.state) {
      case 'owner-working':
        command = held
          ? null
          : btn(copy.finish(work.step.title), {
              variant,
              onClick: () => handlers.onFinish(work.taskId),
            });
        break;
      case 'agent-working':
        command = (
          <>
            {openSession(copy.openSession, variant)}
            {stopAgent}
          </>
        );
        break;
      case 'stopping':
        // Stop was sent: no second Stop; the Session stays reachable.
        command = openSession();
        break;
      case 'question':
        command = (
          <>
            {openSession(copy.command.answerQuestion, variant)}
            {stopAgent}
          </>
        );
        break;
      case 'interrupted':
        command = (
          <>
            {btn(copy.command.resumeAgent, { variant, icon: productIcons.agent })}
            {btn(copy.command.takeOver)}
          </>
        );
        break;
      case 'unknown':
        // Nothing can be saved while the outcome is unknown: no primary, only the re-check and the Session.
        command = (
          <>
            {btn(copy.command.checkOutcome, { icon: 'refresh', act: false })}
            {openSession()}
          </>
        );
        break;
      case 'confirm':
        command =
          context === 'spec' ? (
            btn(copy.command.reviewResult, {
              variant,
              act: false,
              onClick: () => handlers.onOpenTask(work.taskId),
            })
          ) : (
            <>
              {btn(copy.command.confirm, {
                variant,
                onClick: () => handlers.onDecide(work.taskId),
              })}
              {btn(copy.command.reject)}
            </>
          );
        break;
      case 'on-hold':
        command = (
          <>
            {btn(copy.command.resumeTask, {
              variant,
              onClick: () => handlers.onDecide(work.taskId),
            })}
            {btn(copy.command.cancelTask)}
          </>
        );
        break;
      case 'ready':
      case 'ready-after-feedback':
      case 'ready-for-review':
        command = (
          <>
            {agentBlocked
              ? null
              : btn(copy.runWithAgent, {
                  variant,
                  icon: productIcons.agent,
                  onClick: () => handlers.onRunWithAgent(work.taskId),
                })}
            {context === 'task' && !held ? btn(copy.startMyself) : null}
          </>
        );
        break;
      default:
        command = undefined;
    }
  }

  return (
    <WorkRow
      icon={iconOf(work, launching)}
      title={context === 'spec' ? taskTitleOf(options.scenario, work.taskId) : step}
      {...(context === 'spec' ? { onOpen: () => handlers.onOpenTask(work.taskId) } : {})}
      facts={
        <Facts
          parts={[
            context === 'spec' ? step : undefined,
            state,
            when,
            held
              ? { text: copy.waitsForOutcome(outcomeHold), tone: 'attention' as const }
              : agentBlocked
                ? { text: copy.waitsForCheckout, tone: 'attention' as const }
                : undefined,
          ]}
        />
      }
      {...(work.agent && AGENT_ATTEMPT.includes(work.state) ? { executor: work.agent } : {})}
      {...(work.state === 'stopping'
        ? { detail: copy.stoppingDetail(work.step.title) }
        : work.detail
          ? { detail: work.detail }
          : {})}
      actions={command}
    />
  );
}

const groupLabel = (copy: ReturnType<typeof useCopy>, group: WorkGroup) =>
  group === 'needs-you'
    ? copy.needsYou
    : group === 'in-progress'
      ? copy.inProgress
      : group === 'next'
        ? copy.next
        : copy.done;

/** Last completed work (context recovery). Pending results never appear here. */
export function LastCompleted({
  items,
  handlers,
  showSubject = true,
}: {
  readonly items: readonly GapCompletedWork[];
  readonly handlers: Pick<NowHandlers, 'onOpenTask' | 'onOpenSession' | 'onOpenFeedback'>;
  readonly showSubject?: boolean;
}) {
  const copy = useCopy();
  const { i18n } = useTranslation();
  const now = useNow();
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) {
    return null;
  }

  const visible = expanded ? items : items.slice(0, 1);
  const row = (item: GapCompletedWork, index: number) => {
    const subject = item.subject.kind === 'task' ? item.subject.title : copy.spec;
    const time = formatRelativeTime(item.at, now, i18n.language) ?? '';

    const meta = [
      item.attempt > 1 ? copy.attempt(item.step, item.attempt) : item.step,
      item.actor,
      time,
      item.commit ? copy.commit(item.commit) : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
    const taskId = item.subject.kind === 'task' ? item.subject.taskId : undefined;

    return (
      <div key={index} className="grid min-w-0 gap-0.5">
        {/* The same row as NOW's work rows: the result block is one target that opens its Task. */}
        <ul className="grid min-w-0">
          <WorkRow
            icon={
              item.tone === 'done'
                ? { icon: 'circle-check', className: toneText.success }
                : { icon: 'circle-alert', className: toneText.attention }
            }
            title={item.outcome}
            facts={
              <span className="text-content-muted">
                {showSubject ? `${subject} · ${meta}` : meta}
              </span>
            }
            {...(showSubject && taskId ? { onOpen: () => handlers.onOpenTask(taskId) } : {})}
            {...(item.sessionId || item.hasFeedback
              ? {
                  actions: (
                    // Only links that exist: a manual completion has no Session (and no
                    // hand-off text unless one was written).
                    <span className="flex flex-wrap gap-x-5 text-body-sm">
                      {item.sessionId ? (
                        <TextAction
                          chevron="navigate"
                          className={touch}
                          onClick={() => handlers.onOpenSession(item.sessionId!)}
                        >
                          {copy.openSession}
                        </TextAction>
                      ) : null}
                      {item.hasFeedback ? (
                        <TextAction
                          chevron="navigate"
                          className={touch}
                          onClick={handlers.onOpenFeedback}
                        >
                          {copy.viewFeedback}
                        </TextAction>
                      ) : null}
                    </span>
                  ),
                }
              : {})}
          />
        </ul>
      </div>
    );
  };

  return (
    <section
      className="grid min-w-0 gap-1.5 border-t border-divider pt-3"
      data-now-last-completed=""
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <Typography as="h3" variant="label-sm" className="text-content-secondary">
          {copy.lastCompleted}
        </Typography>
        {items.length > 1 ? (
          <DisclosureToggle
            className={cn('ml-auto w-fit text-body-sm', touch)}
            expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? copy.hideEarlier : copy.earlierResults(items.length - 1)}
          </DisclosureToggle>
        ) : null}
      </div>
      <InformationList aria-label={copy.lastCompleted} className="grid gap-2">
        {visible.map(row)}
      </InformationList>
    </section>
  );
}

/** The named Workflow entry (inspection and management), never an unexplained icon. */
function WorkflowEntry({ onOpen }: { readonly onOpen: () => void }) {
  const copy = useCopy();

  return (
    <Button
      variant="ghost"
      size="sm"
      className={touch}
      leadingIcon={productIcons.workflowStep}
      onClick={onOpen}
      data-now-workflow-entry=""
    >
      {copy.workflow}
    </Button>
  );
}

function NowFrame({
  heading,
  headingId,
  onOpenWorkflow,
  children,
}: {
  readonly heading: 'section' | 'none' | 'phase';
  readonly headingId: string;
  readonly onOpenWorkflow: () => void;
  readonly children: ReactNode;
}) {
  const copy = useCopy();

  return (
    <AccentBlock
      aria-labelledby={headingId}
      role="region"
      bleed="narrow"
      data-workflow-now=""
      data-mock-now={heading}
    >
      <div className="grid gap-3">
        {heading === 'section' ? (
          <WorkspaceSection.Header
            id={headingId}
            title={copy.now}
            icon={productIcons.now}
            headingTag="h2"
            actions={<WorkflowEntry onOpen={onOpenWorkflow} />}
          />
        ) : null}
        {children}
      </div>
    </AccentBlock>
  );
}

/** The ordered groups of a list of work (same on both screens). */
function WorkGroups({
  works,
  options,
  launching,
  primaryKey,
  maxNext = 3,
  onAllReady,
}: {
  readonly works: readonly GapWork[];
  readonly options: Omit<RowOptions, 'primary' | 'launching'>;
  readonly launching?: string;
  readonly primaryKey: string | undefined;
  readonly maxNext?: number;
  readonly onAllReady?: () => void;
}) {
  const copy = useCopy();
  const order: WorkGroup[] = ['needs-you', 'in-progress', 'next', 'done'];

  return (
    <>
      {order.map((group) => {
        const members =
          group === 'next'
            ? nextOf(works)
            : works.filter((work) => groupOfState(work.state) === group);
        // An empty group never renders (no label without rows).
        if (members.length === 0) {
          return null;
        }

        const shown = group === 'next' ? members.slice(0, maxNext) : members;
        const hidden = members.length - shown.length;

        return (
          <div key={group} className="grid gap-1">
            <Group
              label={groupLabel(copy, group)}
              count={members.length}
              {...(hidden > 0
                ? {
                    trailing: (
                      <TextAction chevron="navigate" className={touch} onClick={onAllReady}>
                        {copy.allReady}
                      </TextAction>
                    ),
                  }
                : {})}
            >
              {shown.map((work) => (
                <WorkItemRow
                  key={work.taskId}
                  work={work}
                  options={{
                    ...options,
                    primary: primaryKey === `row:${work.taskId}`,
                    launching: launching === work.taskId,
                  }}
                />
              ))}
            </Group>
          </div>
        );
      })}
    </>
  );
}

function GitBlocker({
  primary,
  disabled,
  onCommit,
}: {
  readonly primary: boolean;
  readonly disabled: boolean;
  readonly onCommit: () => void;
}) {
  const copy = useCopy();

  return (
    <InlineNote tone="attention" data-now-blocker="">
      <span className="grid gap-2">
        <span>
          <span className="font-medium text-content-primary">{copy.gitBlockerTitle}</span>
          {' · '}
          {copy.gitBlockerFiles(3)}
        </span>
        <span>
          <Button
            size="sm"
            variant={primary ? 'primary' : 'secondary'}
            disabled={disabled}
            className={touch}
            leadingIcon={productIcons.commit}
            onClick={onCommit}
          >
            {copy.commitChanges}
          </Button>
        </span>
      </span>
    </InlineNote>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* The Specification's NOW (Task execution phase)                                                   */
/* ---------------------------------------------------------------------------------------------- */

/**
 * O4 D: the workflow's phases from its semantics, not names or indexes. The wait step that waits
 * for the Tasks to finish (kind `wait`) is the execution phase; the steps before it are
 * Preparation, the steps after it Finish. Widths are emphasis, not effort: one short segment per
 * preparation or finish step, one wide segment for execution. Done steps success, the current
 * step info (highlighted), the rest track: the Task bar's colours with the Task bar's meanings.
 */
function PhaseBar({ current }: { readonly current: string }) {
  const copy = useCopy();
  const wait = SPEC_STEPS.findIndex((step) => step.kind === 'wait');
  const at = SPEC_STEPS.findIndex((step) => step.id === current);
  const preparation = SPEC_STEPS.slice(0, wait);
  const finish = SPEC_STEPS.slice(wait + 1);
  const phase = at < wait ? 'preparation' : at === wait ? 'execution' : 'finish';
  // The Task bar's tones with the same meanings (F1): done steps success, the step the run is in
  // info, steps to come the empty track. No grey of the Task bar's "ready to start" appears here.
  const tone = (index: number) =>
    index === at ? 'bg-status-info' : index < at ? 'bg-status-success' : 'bg-progress-track';
  const label = (name: string, active: boolean) => (
    <span
      className={cn(
        'whitespace-nowrap text-body-sm',
        active ? 'font-medium text-status-info' : 'text-content-muted',
      )}
    >
      {name}
    </span>
  );
  const prepFlex = `${preparation.length} 1 0`;
  const finishFlex = `${Math.max(finish.length, 1)} 1 0`;

  return (
    <div
      className="grid gap-1"
      role="img"
      aria-label={`${copy.preparation} · ${copy.execution} · ${copy.finishPhase}`}
      data-mock-phase-bar=""
    >
      <div className="flex h-progress-track w-full gap-1">
        <div className="flex min-w-0 gap-0.5" style={{ flex: prepFlex }}>
          {preparation.map((step, index) => (
            <div key={step.id} className={cn('h-full flex-1 rounded-[2px]', tone(index))} />
          ))}
        </div>
        <div className={cn('min-w-0 rounded-[2px]', tone(wait))} style={{ flex: '6 1 0' }} />
        <div className="flex min-w-0 gap-0.5" style={{ flex: finishFlex }}>
          {finish.map((step, index) => (
            <div
              key={step.id}
              className={cn('h-full flex-1 rounded-[2px]', tone(wait + 1 + index))}
            />
          ))}
        </div>
      </div>
      {/* Labels: the outer phases at the edges, Execution centred between them (never overlapping). */}
      <div className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-2">
        {label(copy.preparation, phase === 'preparation')}
        <span className="min-w-0 truncate text-center text-body-sm">
          {label(copy.execution, phase === 'execution')}
        </span>
        {label(copy.finishPhase, phase === 'finish')}
      </div>
    </div>
  );
}

/**
 * The progress line's counts, the same rule for B and D: the Task states the bar colours, in the
 * bar's order (in progress = blue, ready to start = grey), then on hold. Next counts work items:
 * continuations of in-progress Tasks plus fresh starts, so Next is never more than these two
 * numbers together and both are visible. Production `TaskProgress` shows only "ready to start"
 * beside the count (implementation note: add the in-progress count there).
 */
function progressCounts(
  t: TFunction,
  counts: { readonly ready: number; readonly running: number; readonly onHold: number },
) {
  return [
    ...(counts.running ? [t('taskOverview.progress.inProgress', { count: counts.running })] : []),
    ...(counts.ready ? [t('taskOverview.progress.readyToStart', { count: counts.ready })] : []),
    ...(counts.onHold ? [t('taskOverview.progress.onHold', { count: counts.onHold })] : []),
  ].join(' · ');
}

/** B (and A/C): production `TaskProgress` block layout with {@link progressCounts} beside the count. */
function MockTaskProgress({
  progress,
  ready,
  running,
}: {
  readonly progress: ReturnType<typeof progressOf>;
  readonly ready: number;
  readonly running: number;
}) {
  const { t } = useTranslation();
  const count = t('taskOverview.progress.tasksDone', {
    completed: progress.completed,
    total: progress.total,
  });
  const side = progressCounts(t, { ready, running, onHold: progress.onHold });

  return (
    <div className={cn('grid min-w-0 gap-2', progressBlockMeasure)} data-now-tasks-progress="">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <Typography as="p" variant="title-sm" className="min-w-0">
          {count}
        </Typography>
        {side ? (
          <Typography as="p" variant="body-sm" className="min-w-0 text-content-secondary">
            {side}
          </Typography>
        ) : null}
      </div>
      <ProgressDistribution
        parts={taskProgressParts(progress, { ready, inProgress: running })}
        aria-label={side ? `${count}: ${side}` : count}
      />
    </div>
  );
}

export type ProgressText = 'a' | 'b' | 'c' | 'd';

export interface OverviewNowProps extends NowHandlers {
  readonly scenario: SpecScenario;
  /** `section`: the shared "Now" section title leads; `none`: the step title leads. */
  readonly heading?: 'section' | 'none';
  /**
   * O4: A "Step 9 of 10 · Task execution"; B phase name only; C step track beside the task bar;
   * D (owner, v4) step title as the card header, phase bar (Preparation · Execution · Finish), then tasks.
   */
  readonly progressText?: ProgressText;
  /** A Run with agent was sent for this Task and its Session is not created yet. */
  readonly launching?: string;
  readonly gitBlocked?: boolean;
  readonly headingId?: string;
}

export function OverviewNow({
  scenario,
  heading = 'section',
  progressText = 'b',
  launching,
  gitBlocked = false,
  headingId = 'now-heading',
  ...handlers
}: OverviewNowProps) {
  const copy = useCopy();
  const { t } = useTranslation();
  const works = worksOf(scenario).filter((work) => work.state !== 'done');
  const groups = taskGroupsOf(scenario);
  const ready = groups.find((group) => group.id === 'ready')?.entries.length ?? 0;
  const running = groups.find((group) => group.id === 'in-progress')?.entries.length ?? 0;
  const stale = scenario === 'stale';
  const primaryKey = primaryKeyOf(works, gitBlocked, stale);
  const taskBar = (
    <MockTaskProgress progress={progressOf(scenario)} ready={ready} running={running} />
  );

  const stepTitle = 'Waiting for tasks';
  const title =
    progressText === 'c' ? null : (
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <Typography
          as={heading === 'none' ? 'h2' : 'p'}
          variant="title-sm"
          id={heading === 'none' ? headingId : undefined}
          className="[overflow-wrap:anywhere]"
        >
          {stepTitle}
        </Typography>
        <Typography as="span" variant="body-sm" className="text-content-muted">
          {progressText === 'a' ? `${copy.stepOf(9, 10)} · ${copy.phase}` : copy.phase}
        </Typography>
      </div>
    );
  const track = stepTrack(t, specProjectionOf(scenario));
  const blocker = gitBlocked ? (
    <GitBlocker primary={primaryKey === 'blocker'} disabled={stale} onCommit={handlers.onCommit} />
  ) : null;
  const work = (
    <>
      <WorkGroups
        works={works}
        options={{
          context: 'spec',
          gitBlocked,
          stale,
          outcomeHold: outcomeHoldOf(works),
          handlers,
          scenario,
        }}
        {...(launching ? { launching } : {})}
        primaryKey={primaryKey}
        onAllReady={handlers.onOpenReadyTasks}
      />
      {works.length === 0 ? <InlineNote icon="clock">{copy.nothingToStart}</InlineNote> : null}
      <LastCompleted items={lastCompletedOf(scenario)} handlers={handlers} />
    </>
  );

  if (progressText === 'd') {
    const progress = progressOf(scenario);

    return (
      <NowFrame heading="phase" headingId={headingId} onOpenWorkflow={handlers.onOpenWorkflow}>
        <div className="flex min-w-0 items-center justify-between gap-3">
          <Typography
            as="h2"
            variant="title-sm"
            id={headingId}
            className="[overflow-wrap:anywhere]"
          >
            {stepTitle}
          </Typography>
          <TextAction
            chevron="navigate"
            className={cn('text-body-sm', touch)}
            onClick={handlers.onOpenWorkflow}
          >
            {copy.workflow}
          </TextAction>
        </div>
        <PhaseBar current="wait-for-tasks" />
        <div className="grid gap-2 border-t border-divider pt-3" data-mock-progress="d">
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
            <p className="min-w-0 text-body-md text-content-secondary">
              <span className="text-title-md font-semibold text-content-primary">
                {progress.completed}
              </span>{' '}
              {copy.ofTasksDone(progress.total)}
            </p>
            <span className="text-body-sm text-content-secondary">
              {progressCounts(t, { ready, running, onHold: progress.onHold })}
            </span>
          </div>
          <ProgressDistribution
            parts={taskProgressParts(progress, { ready, inProgress: running })}
            aria-label={`${progress.completed} / ${progress.total}`}
          />
        </div>
        {blocker}
        {work}
      </NowFrame>
    );
  }

  return (
    <NowFrame heading={heading} headingId={headingId} onOpenWorkflow={handlers.onOpenWorkflow}>
      {heading === 'none' ? (
        <div className="flex min-w-0 items-start justify-between gap-2">
          {title}
          <WorkflowEntry onOpen={handlers.onOpenWorkflow} />
        </div>
      ) : (
        title
      )}
      {progressText === 'c' ? (
        // C: the workflow's step track (execution phase marked) next to the Task bar.
        <div
          className="grid gap-x-8 gap-y-3 @min-[36rem]/app-content:grid-cols-2"
          data-mock-progress="c"
        >
          <span className="text-body-sm">
            <StepProgress
              title={<span className="font-medium text-content-primary">{stepTitle}</span>}
              track={track}
              variant="compact"
              detail={copy.phase}
            />
          </span>
          {taskBar}
        </div>
      ) : (
        taskBar
      )}
      {blocker}
      {work}
    </NowFrame>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* The Specification's NOW on an ordinary step (N3): the same row, its commands next to its facts    */
/* ---------------------------------------------------------------------------------------------- */

/**
 * A Specification at a work step that is not the wait for tasks (requirements … breakdown): the step
 * is the row's subject, "state · since" its facts, its commands beside it, then Last completed.
 * No step track (O4 = B: the position is in the Workflow inspector). Real actions: `actions.start`
 * (Start myself) and the agent start (`startAgentExecution`, Run with agent).
 */
export function SpecStepNow({
  scenario,
  launching,
  headingId = 'now-heading',
  ...handlers
}: NowHandlers & {
  readonly scenario: SpecScenario;
  readonly launching?: string;
  readonly headingId?: string;
}) {
  const copy = useCopy();
  const { i18n } = useTranslation();
  const now = useNow();
  const projection = specProjectionOf(scenario);
  const next = projection.position.kind === 'ready' ? projection.position.next.step : undefined;
  const completed = lastCompletedOf(scenario);
  const since = completed[0] ? (formatRelativeTime(completed[0].at, now, i18n.language) ?? '') : '';
  const stale = scenario === 'stale';
  const pending = launching === 'spec';

  return (
    <NowFrame heading="section" headingId={headingId} onOpenWorkflow={handlers.onOpenWorkflow}>
      {next ? (
        <Group label={copy.next}>
          <WorkRow
            icon={
              pending
                ? {
                    icon: 'loader',
                    className: cn(toneText.info, 'animate-spin motion-reduce:animate-none'),
                  }
                : { icon: productIcons.workflowStep, className: toneText.neutral }
            }
            title={next.title}
            facts={
              <Facts
                parts={[
                  pending
                    ? { text: copy.creatingSession, tone: 'info' }
                    : { text: copy.stateText.ready, tone: 'neutral' },
                  copy.sinceAgo(since),
                ]}
              />
            }
            detail={copy.stepPurpose}
            actions={
              pending ? (
                <Button size="sm" variant="secondary" disabled className={touch}>
                  <Spinner size="sm" /> {copy.starting}
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    className={touch}
                    leadingIcon={productIcons.agent}
                    disabled={stale}
                    onClick={() => handlers.onRunWithAgent('spec')}
                  >
                    {copy.runWithAgent}
                  </Button>
                  <Button size="sm" variant="secondary" className={touch} disabled={stale}>
                    {copy.startMyself}
                  </Button>
                </>
              )
            }
          />
        </Group>
      ) : null}
      <LastCompleted items={completed} handlers={handlers} />
    </NowFrame>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* The Task's NOW (same parts)                                                                      */
/* ---------------------------------------------------------------------------------------------- */

export function TaskNowUnified({
  scenario,
  launching,
  gitBlocked = false,
  headingId = 'task-now-heading',
  ...handlers
}: NowHandlers & {
  readonly scenario: SpecScenario;
  readonly launching?: string;
  readonly gitBlocked?: boolean;
  readonly headingId?: string;
}) {
  const work = workOf(scenario, FOCUS_TASK);
  // A finished Task has no work row: its result is the first Last completed row (no repeat).
  const works = work && work.state !== 'done' ? [work] : [];
  const stale = scenario === 'stale';
  const primaryKey = primaryKeyOf(works, gitBlocked, stale);

  return (
    <NowFrame heading="section" headingId={headingId} onOpenWorkflow={handlers.onOpenWorkflow}>
      {gitBlocked ? (
        <GitBlocker
          primary={primaryKey === 'blocker'}
          disabled={stale}
          onCommit={handlers.onCommit}
        />
      ) : null}
      <WorkGroups
        works={works}
        options={{
          context: 'task',
          gitBlocked,
          stale,
          outcomeHold: outcomeHoldOf(worksOf(scenario)),
          handlers,
          scenario,
        }}
        {...(launching ? { launching } : {})}
        primaryKey={primaryKey}
      />
      <LastCompleted
        items={lastCompletedOf(scenario, FOCUS_TASK)}
        handlers={handlers}
        showSubject={false}
      />
    </NowFrame>
  );
}
