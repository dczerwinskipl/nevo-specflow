import { useState, type ReactNode } from 'react';
import { MessageSquare, Undo2, User } from 'lucide-react';
import {
  AccentBlock,
  Button,
  Icon,
  InformationList,
  SegmentedControl,
  TextInput,
  Typography,
  cn,
  hitAreaBlockClassName,
  type IconGlyph,
} from '@nevo/ui';
import { productIcons } from '../../shared/product-icons';
import { TextAction } from '../../shared/actions';
import { WorkspaceSection, workspaceSectionDivider } from '../../shared/workspace-section';
import { FilterChip } from '../../shared/operational-list';
import { SessionProviderIcon } from '../../features/sessions/shared/SessionProviderIcon';
import { useCopy, type Copy } from './copy.stories-support';
import {
  FOCUS,
  TASK_QUESTION,
  allSessions,
  dayTasks,
  seconds,
  daySessions,
  draftTasks,
  useDayCopy,
  type Day,
  type DayCopy,
  type DaySession,
  type DayTask,
  type Provider,
} from './dayData.stories-support';
import type { PanelScenario } from './fixtures.stories-support';

/*
 * PRESENTATION MOCK ONLY: the Specification Overview, the Task screen and the Sessions page after
 * the owner's visual review (2026-12-11), over one consistent fixture. Shared NOW grammar (title →
 * state → step · provider · age → actions), aligned progress bars, compact Task rows with real
 * state, Sessions with their kind and the visible Task filter, lighter Task side sections.
 */

const PROVIDER: Record<Provider, string> = { claude: 'Claude Code', codex: 'Codex' };
type Tone = 'info' | 'attention' | 'success' | 'neutral' | 'danger';
const toneText: Record<Tone, string> = {
  info: 'text-status-info',
  attention: 'text-status-attention',
  success: 'text-status-success',
  neutral: 'text-content-secondary',
  danger: 'text-content-error',
};

interface Mark {
  readonly icon: IconGlyph;
  readonly tone: Tone;
  readonly spin?: boolean;
}

function stateMark(task: DayTask): Mark {
  switch (task.state) {
    case 'agent-working':
      return { icon: 'loader', tone: 'info', spin: true };
    case 'changes-requested':
      return { icon: Undo2, tone: 'attention' };
    case 'awaiting-confirmation':
      return { icon: 'circle-alert', tone: 'attention' };
    case 'waiting-answer':
      return { icon: MessageSquare, tone: 'attention' };
    case 'ready':
      return { icon: 'circle-play', tone: 'info' };
    case 'waiting-deps':
      return { icon: 'clock', tone: 'neutral' };
    case 'cannot-start':
      return { icon: 'triangle-alert', tone: 'attention' };
    case 'draft':
      return { icon: 'edit', tone: 'neutral' };
    case 'done':
      return { icon: 'circle-check', tone: 'success' };
  }
}

const stateTone = (task: DayTask): Tone => {
  const tone = stateMark(task).tone;

  return task.state === 'ready' ? 'neutral' : tone;
};

function MarkIcon({ mark }: { readonly mark: Mark }) {
  return (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center">
      <Icon
        name={mark.icon}
        size="sm"
        aria-hidden="true"
        className={cn(toneText[mark.tone], mark.spin && 'animate-spin motion-reduce:animate-none')}
      />
    </span>
  );
}

function ProviderLine({
  provider,
  parts,
}: {
  readonly provider?: Provider;
  readonly parts: readonly (string | undefined)[];
}) {
  const shown = parts.filter(Boolean);

  return (
    <span className="flex min-w-0 items-center gap-1.5 text-body-sm text-content-muted">
      {provider ? <SessionProviderIcon providerId={provider} /> : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">{shown.join(' · ')}</span>
    </span>
  );
}

/**
 * The one NOW row (both screens): title → state (coloured) → step · provider · age → actions.
 * Actions sit beside the text on a wide container and always under it (at the text's start) on a
 * narrow one, whatever their length. Without a title (the subject is the step itself, named by
 * the NOW header) the state leads.
 */
export function WorkRow({
  mark,
  title,
  state,
  meta,
  actions,
}: {
  readonly mark: Mark;
  readonly title?: string;
  readonly state: { readonly text: string; readonly tone: Tone };
  readonly meta: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <li
      className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 py-1.5 @min-[40rem]/app-content:grid-cols-[1.5rem_minmax(0,1fr)_auto]"
      data-work-row=""
    >
      <MarkIcon mark={mark} />
      <div className="grid min-w-0 gap-0.5">
        {title ? (
          <a
            href="#task"
            onClick={(event) => event.preventDefault()}
            className={cn(
              'w-fit text-body-md font-medium text-content-primary underline-offset-2 [overflow-wrap:anywhere] hover:underline',
              hitAreaBlockClassName,
            )}
          >
            <span className="line-clamp-2">{title}</span>
          </a>
        ) : null}
        <span
          className={cn(
            title ? 'text-body-sm' : 'pt-0.5 text-body-md font-medium',
            toneText[state.tone],
          )}
        >
          {state.text}
        </span>
        {meta}
      </div>
      {actions ? (
        <div className="col-start-2 flex flex-wrap items-start gap-2 pt-2 @min-[40rem]/app-content:col-start-3 @min-[40rem]/app-content:row-start-1 @min-[40rem]/app-content:justify-end @min-[40rem]/app-content:pt-0">
          {actions}
        </div>
      ) : null}
    </li>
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
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section role="group" aria-label={label} className="grid min-w-0 gap-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <Typography as="h3" variant="label-sm" className="font-medium text-content-secondary">
          {label}
        </Typography>
        {count !== undefined && count > 1 ? (
          <span className="text-body-sm text-content-muted">{count}</span>
        ) : null}
        {trailing ? <span className="ml-auto text-body-sm">{trailing}</span> : null}
      </div>
      <ul className="grid min-w-0">{children}</ul>
    </section>
  );
}

/** NOW's frame: where the subject is (the step) with the Workflow entry, always visible. */
function NowCard({
  title,
  stepNote,
  onOpenWorkflow,
  children,
}: {
  readonly title: string;
  readonly stepNote?: string;
  readonly onOpenWorkflow: () => void;
  readonly children: ReactNode;
}) {
  const copy = useCopy();

  return (
    <AccentBlock aria-labelledby="mock-now" role="region" bleed="narrow" data-workflow-now="">
      <div className="grid min-w-0 gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <Typography
            as="h2"
            variant="section-title"
            id="mock-now"
            className="min-w-0 text-content-primary [overflow-wrap:anywhere]"
          >
            {title}
          </Typography>
          <span className="ml-auto flex shrink-0 items-baseline gap-3 text-body-sm">
            {stepNote ? <span className="text-content-muted">{stepNote}</span> : null}
            <TextAction
              chevron="navigate"
              className="text-body-sm"
              onClick={onOpenWorkflow}
              data-now-workflow-entry=""
            >
              {copy.workflow}
            </TextAction>
          </span>
        </div>
        {children}
      </div>
    </AccentBlock>
  );
}

/** Phase bar with each label under its own part: Execution centred on its segment. */
function PhaseTrack({
  prep,
  exec,
  current,
}: {
  readonly prep: readonly ('done' | 'current' | 'future')[];
  readonly exec: 'current' | 'future';
  readonly current: 'preparation' | 'execution';
}) {
  const d = useDayCopy();
  const tone = {
    done: 'bg-status-success',
    current: 'bg-status-info',
    future: 'bg-progress-track',
  };
  const columns = { gridTemplateColumns: `${prep.length}fr 6fr 1fr` };
  const label = (phase: 'preparation' | 'execution' | 'finish', align: string) => (
    <span
      className={cn(
        'whitespace-nowrap text-body-sm',
        align,
        current === phase ? 'font-medium text-status-info' : 'text-content-muted',
      )}
    >
      {d.phases[phase]}
    </span>
  );

  return (
    <div className="grid gap-1" role="img" aria-label={d.phases[current]} data-phase-track="">
      <div className="grid h-progress-track gap-1" style={columns}>
        <div className="flex gap-0.5">
          {prep.map((state, index) => (
            <div key={index} className={cn('h-full flex-1 rounded-[2px]', tone[state])} />
          ))}
        </div>
        <div className={cn('h-full rounded-[2px]', tone[exec])} />
        <div className={cn('h-full rounded-[2px]', tone.future)} />
      </div>
      <div className="grid gap-1" style={columns}>
        {label('preparation', 'justify-self-start')}
        {label('execution', 'justify-self-center')}
        {label('finish', 'justify-self-end')}
      </div>
    </div>
  );
}

/**
 * Task progress over the full NOW width (the same width as the phase bar): done, work running now
 * (an agent's Turn), started and waiting (for the owner, for a continuation), the rest one track.
 * The legend names exactly the colours shown.
 */
function TaskBar({ tasks }: { readonly tasks: readonly DayTask[] }) {
  const d = useDayCopy();
  const done = tasks.filter((task) => task.state === 'done').length;
  const running = tasks.filter((task) => task.state === 'agent-working').length;
  const started = tasks.filter((task) =>
    ['changes-requested', 'awaiting-confirmation', 'waiting-answer'].includes(task.state),
  ).length;
  const ready = tasks.filter((task) => task.state === 'ready').length;
  const rest = tasks.length - done - running - started;
  const segments = [
    ...Array<string>(done).fill('bg-status-success'),
    ...Array<string>(running).fill('bg-status-info'),
    ...Array<string>(started).fill('bg-status-info/35'),
    ...Array<string>(rest).fill('bg-progress-track'),
  ];
  const dot = (className: string, text: string) => (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden="true" className={cn('size-2 rounded-full', className)} />
      {text}
    </span>
  );

  return (
    <div className="grid gap-2 border-t border-divider pt-3" data-task-bar="">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-body-md text-content-secondary">
          <span className="text-title-sm font-semibold text-content-primary">{done}</span>{' '}
          {d.tasksDoneRest(tasks.length)}
        </span>
        <span className="flex flex-wrap gap-x-3 gap-y-1 text-body-sm text-content-secondary">
          {running ? dot('bg-status-info', d.workingNow(running)) : null}
          {started ? dot('bg-status-info/35', d.started(started)) : null}
          {ready ? (
            <span className="whitespace-nowrap text-content-muted">{d.readyCount(ready)}</span>
          ) : null}
        </span>
      </div>
      <div className="flex h-progress-track w-full gap-0.5">
        {segments.map((className, index) => (
          <div key={index} className={cn('h-full flex-1 rounded-[2px]', className)} />
        ))}
      </div>
    </div>
  );
}

function rowFor(
  task: DayTask,
  d: DayCopy,
  ago: (value: DayTask['ago']) => string | undefined,
  actions?: ReactNode,
) {
  return (
    <WorkRow
      key={task.key}
      mark={stateMark(task)}
      title={task.title}
      state={{ text: d.state(task), tone: stateTone(task) }}
      meta={
        <ProviderLine
          {...(task.provider ? { provider: task.provider } : {})}
          parts={[
            task.step,
            task.attempt && task.attempt > 1 ? d.attempt(task.attempt) : undefined,
            task.provider ? PROVIDER[task.provider] : undefined,
            ago(task.ago),
          ]}
        />
      }
      actions={actions}
    />
  );
}

function LastCompleted({
  title,
  result,
  tone = 'success',
  parts,
  count,
}: {
  readonly title: string;
  readonly result: string;
  readonly tone?: Tone;
  readonly parts: readonly string[];
  readonly count?: number;
}) {
  const d = useDayCopy();

  return (
    <div className="border-t border-divider pt-3">
      <Group
        label={d.lastCompleted}
        trailing={
          count ? (
            <button
              type="button"
              className={cn(
                'inline-flex items-center gap-1 font-medium text-content-link',
                hitAreaBlockClassName,
              )}
            >
              {d.earlierResults(count)}
              <Icon name="chevron-down" size="sm" aria-hidden="true" />
            </button>
          ) : undefined
        }
      >
        <WorkRow
          mark={{ icon: tone === 'attention' ? 'circle-alert' : 'circle-check', tone }}
          title={title}
          state={{ text: result, tone }}
          meta={<ProviderLine parts={parts} />}
          actions={
            <TextAction chevron="navigate" className="text-body-sm">
              {d.viewFeedback}
            </TextAction>
          }
        />
      </Group>
    </div>
  );
}

/** The Specification's NOW on the wait step (ordinary day or busy). */
function SpecNowWait({
  day,
  onOpenWorkflow,
}: {
  readonly day: Day;
  readonly onOpenWorkflow: () => void;
}) {
  const d = useDayCopy();
  const copy = useCopy();
  const tasks = dayTasks(day);
  const ago = (value: DayTask['ago']) => (value ? copy.ago(value) : undefined);
  const needs = tasks.filter((task) =>
    ['waiting-answer', 'awaiting-confirmation', 'cannot-start'].includes(task.state),
  );
  const running = tasks.filter((task) => task.state === 'agent-working');
  const next = [
    ...tasks.filter((task) => task.state === 'changes-requested'),
    ...tasks.filter((task) => task.state === 'ready'),
  ];
  const primary = (label: string) => <Button size="sm">{label}</Button>;
  const secondary = (label: string) => (
    <Button size="sm" variant="secondary">
      {label}
    </Button>
  );
  const needsAction = (task: DayTask, first: boolean) => {
    const button = first ? primary : secondary;

    return task.state === 'waiting-answer' ? (
      <>
        {button(d.answer)}
        {secondary(d.stopAgent)}
      </>
    ) : task.state === 'awaiting-confirmation' ? (
      button(d.reviewResult)
    ) : (
      button(d.editContext)
    );
  };

  return (
    <NowCard title="Waiting for tasks" onOpenWorkflow={onOpenWorkflow}>
      <PhaseTrack
        prep={['done', 'done', 'done', 'done', 'done']}
        exec="current"
        current="execution"
      />
      <TaskBar tasks={tasks} />
      {needs.length > 0 ? (
        <Group label={d.needsYou} count={needs.length}>
          {needs.map((task, index) => rowFor(task, d, ago, needsAction(task, index === 0)))}
        </Group>
      ) : null}
      <Group label={d.inProgress} count={running.length}>
        {running.map((task) =>
          rowFor(
            task,
            d,
            ago,
            <>
              {secondary(d.openSession)}
              {secondary(d.stopAgent)}
            </>,
          ),
        )}
      </Group>
      <Group
        label={d.next}
        count={next.length}
        trailing={
          <TextAction chevron="navigate" className="text-body-sm">
            {d.allReady}
          </TextAction>
        }
      >
        {next
          .slice(0, 3)
          .map((task, index) =>
            rowFor(
              task,
              d,
              ago,
              needs.length === 0 && index === 0
                ? primary(d.runWithAgent)
                : secondary(d.runWithAgent),
            ),
          )}
      </Group>
      <LastCompleted
        title="Session table migration"
        result={d.approved}
        parts={['Review', d.you, copy.ago([2, 'hour'])]}
        count={2}
      />
    </NowCard>
  );
}

/** NOW for a subject at an ordinary step (a Task, or the Specification before its Tasks). */
export function StepNow({
  panel,
  stepNote,
  phase,
  last,
  onOpenWorkflow,
}: {
  readonly panel: PanelScenario;
  readonly stepNote?: string;
  readonly phase?: ReactNode;
  readonly last?: {
    readonly title: string;
    readonly result: string;
    readonly tone?: Tone;
    readonly parts: readonly string[];
  };
  readonly onOpenWorkflow: () => void;
}) {
  const copy = useCopy();
  const d = useDayCopy();
  const step = panel.steps.find((candidate) => candidate.id === panel.currentId)!;
  const { current } = panel;
  const confirm = current.status === 'confirm';
  const agent = current.actor?.kind === 'agent';
  const provider: Provider | undefined = agent
    ? current.actor?.kind === 'agent' && current.actor.name.startsWith('Codex')
      ? 'codex'
      : 'claude'
    : undefined;
  const mark: Mark = confirm
    ? { icon: 'circle-alert', tone: 'attention' }
    : agent
      ? { icon: 'loader', tone: 'info', spin: true }
      : { icon: User, tone: 'info' };
  const state = confirm
    ? { text: copy.resultWaits, tone: 'attention' as const }
    : agent
      ? { text: copy.agentWorking, tone: 'info' as const }
      : current.actor?.kind === 'person'
        ? { text: copy.personWorking(current.actor.name), tone: 'info' as const }
        : { text: copy.youWorking, tone: 'info' as const };
  const meta = (
    <ProviderLine
      {...(provider ? { provider } : {})}
      parts={[
        current.attempt && current.attempt > 1 ? copy.attempt(current.attempt) : undefined,
        provider ? PROVIDER[provider] : undefined,
        current.since
          ? confirm
            ? copy.finishedAgo(current.since)
            : copy.since(current.since)
          : undefined,
        confirm && current.proposal ? `${copy.proposal}: ${current.proposal.label}` : undefined,
      ]}
    />
  );
  const actions = confirm ? (
    <>
      <Button size="sm">{copy.confirm}</Button>
      <Button size="sm" variant="secondary">
        {copy.reject}
      </Button>
    </>
  ) : agent ? (
    <>
      <Button size="sm" variant="secondary">
        {d.openSession}
      </Button>
      <Button size="sm" variant="secondary">
        {d.stopAgent}
      </Button>
    </>
  ) : (
    <Button size="sm">{copy.finishStep}</Button>
  );

  return (
    <NowCard title={step.title} {...(stepNote ? { stepNote } : {})} onOpenWorkflow={onOpenWorkflow}>
      {phase}
      <ul className="grid min-w-0">
        <WorkRow mark={mark} state={state} meta={meta} actions={actions} />
      </ul>
      {last ? <LastCompleted {...last} /> : null}
    </NowCard>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* Tasks section                                                                                   */

function TaskListRow({ task }: { readonly task: DayTask }) {
  const d = useDayCopy();

  return (
    <li>
      <a
        href="#task"
        onClick={(event) => event.preventDefault()}
        className={cn(
          'group grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)_1rem] items-start gap-x-3 rounded-control px-1 py-2 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus-ring @min-[40rem]/app-content:grid-cols-[1.5rem_minmax(0,1fr)_minmax(12rem,20rem)_1rem]',
          hitAreaBlockClassName,
        )}
        data-task-row={task.state}
      >
        <MarkIcon mark={stateMark(task)} />
        <span className="grid min-w-0 gap-0.5">
          <span className="line-clamp-2 text-body-md font-medium text-content-primary [overflow-wrap:anywhere] group-hover:underline">
            {task.title}
          </span>
          <span className="text-body-sm text-content-muted">
            <code className="font-mono">{task.key}</code>
            {` · ${task.type}`}
          </span>
        </span>
        <span className="col-start-2 row-start-2 text-body-sm @min-[40rem]/app-content:col-start-3 @min-[40rem]/app-content:row-start-1 @min-[40rem]/app-content:pt-0.5">
          {task.state === 'done' ? null : (
            <span className="text-content-secondary">{`${task.step} · `}</span>
          )}
          <span className={toneText[stateTone(task)]}>{d.state(task)}</span>
        </span>
        <Icon
          name="chevron-right"
          size="sm"
          aria-hidden="true"
          className="col-start-3 row-start-1 mt-1 text-content-muted @min-[40rem]/app-content:col-start-4"
        />
      </a>
    </li>
  );
}

function TaskGroup({
  label,
  tasks,
  collapsed = false,
}: {
  readonly label: string;
  readonly tasks: readonly DayTask[];
  readonly collapsed?: boolean;
}) {
  const [open, setOpen] = useState(!collapsed);
  if (tasks.length === 0) {
    return null;
  }

  return (
    <section
      className="grid min-w-0 border-t border-divider pt-2 first:border-t-0 first:pt-0"
      aria-label={label}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'flex w-fit items-center gap-2 rounded-control px-1 py-1.5 text-left hover:bg-surface-hover',
          hitAreaBlockClassName,
        )}
      >
        <Icon
          name="chevron-down"
          size="sm"
          aria-hidden="true"
          className={cn('text-content-muted transition-transform', !open && '-rotate-90')}
        />
        <span className="text-body-md font-semibold text-content-primary">{label}</span>
        <span className="text-body-sm text-content-muted">{tasks.length}</span>
      </button>
      {open ? (
        <ul className="grid min-w-0">
          {tasks.map((task) => (
            <TaskListRow key={task.key} task={task} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** The groups of the Tasks (Overview section and Tasks page alike), in the Tasks page's order. */
function TaskGroups({
  tasks,
  doneCollapsed = true,
}: {
  readonly tasks: readonly DayTask[];
  readonly doneCollapsed?: boolean;
}) {
  const d = useDayCopy();
  const of = (...states: DayTask['state'][]) => tasks.filter((task) => states.includes(task.state));

  return (
    <div className="grid min-w-0 gap-1">
      <TaskGroup label={d.groups.drafts} tasks={of('draft')} />
      <TaskGroup
        label={d.groups.started}
        tasks={of('waiting-answer', 'awaiting-confirmation', 'agent-working', 'changes-requested')}
      />
      <TaskGroup label={d.groups.ready} tasks={of('ready')} />
      <TaskGroup label={d.groups.cannotStart} tasks={of('cannot-start')} />
      <TaskGroup label={d.groups.waiting} tasks={of('waiting-deps')} />
      <TaskGroup label={d.groups.done} tasks={of('done')} collapsed={doneCollapsed} />
    </div>
  );
}

function TasksSection({ tasks }: { readonly tasks: readonly DayTask[] }) {
  const d = useDayCopy();

  return (
    <WorkspaceSection aria-labelledby="mock-tasks" className={workspaceSectionDivider}>
      <WorkspaceSection.Header
        id="mock-tasks"
        title={d.tasks}
        icon={productIcons.task.collection}
        count={tasks.length}
        viewAll={{ label: d.allTasks, onPress: () => undefined }}
        add={{ label: d.newTask, onPress: () => undefined }}
      />
      <TaskGroups tasks={tasks} />
    </WorkspaceSection>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* Sessions                                                                                        */

function SessionRow({
  session,
  own = false,
}: {
  readonly session: DaySession;
  /** On its own Task's screen: the Task is implied, the step names the row. */
  readonly own?: boolean;
}) {
  const d = useDayCopy();
  const copy = useCopy();
  const kind = own
    ? undefined
    : session.kind === 'task'
      ? d.kind.task
      : session.kind === 'specification'
        ? d.kind.specification
        : d.kind.adHoc;
  const named = own && session.step !== undefined;
  const title = named ? `${session.step} · ${d.attempt(session.attempt ?? 1)}` : session.title;

  return (
    <li>
      <a
        href="#session"
        onClick={(event) => event.preventDefault()}
        className={cn(
          'group grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 rounded-control px-1 py-2 hover:bg-surface-hover',
          hitAreaBlockClassName,
        )}
        data-session-kind={session.kind}
      >
        <span className="flex h-6 items-center justify-center">
          <SessionProviderIcon providerId={session.provider} />
        </span>
        <span className="grid min-w-0 gap-0.5">
          <span className="line-clamp-2 text-body-md font-medium text-content-primary [overflow-wrap:anywhere] group-hover:underline">
            {title}
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-body-sm text-content-muted">
            {kind ? <span className="font-medium text-content-secondary">{kind}</span> : null}
            {[
              session.step && session.kind !== 'specification' && !own ? session.step : undefined,
              session.attempt && session.attempt > 1 && !named
                ? d.attempt(session.attempt)
                : undefined,
              PROVIDER[session.provider],
              copy.ago(session.ago),
            ]
              .filter(Boolean)
              .map((part, index) => (
                <span key={part}>{kind || index > 0 ? `· ${part}` : part}</span>
              ))}
            {session.attention ? (
              <span className="inline-flex items-center gap-1 text-status-attention">
                <Icon name="circle-alert" size="sm" aria-hidden="true" />
                {d.needsAttention}
              </span>
            ) : session.active ? (
              <span className="inline-flex items-center gap-1 text-status-info">
                <Icon
                  name="loader"
                  size="sm"
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
                {d.active}
              </span>
            ) : null}
          </span>
        </span>
      </a>
    </li>
  );
}

/** The Sessions of a subject's agent attempts (and the running one), newest first. */
export function attemptSessions(panel: PanelScenario): DaySession[] {
  const task = panel.subject === 'task';
  const row = (
    step: string,
    attempt: number,
    name: string,
    ago: DaySession['ago'],
    active = false,
  ): DaySession => ({
    id: `${step}-${attempt}`,
    title: task ? panel.subjectTitle : step,
    kind: task ? 'task' : 'specification',
    ...(task ? { taskKey: FOCUS.key } : {}),
    step,
    attempt,
    provider: name.startsWith('Codex') ? 'codex' : 'claude',
    ago,
    active,
  });
  const rows = panel.steps.flatMap((step) =>
    step.attempts.flatMap((attempt) =>
      attempt.actor.kind === 'agent'
        ? [row(step.title, attempt.attempt, attempt.actor.name, attempt.ago)]
        : [],
    ),
  );
  const current = panel.steps.find((step) => step.id === panel.currentId)!;
  const { actor } = panel.current;
  if (actor?.kind === 'agent') {
    rows.push(
      row(
        current.title,
        panel.current.attempt ?? 1,
        actor.name,
        panel.current.since ?? [1, 'minute'],
        panel.current.status === 'working',
      ),
    );
  }

  return rows.sort((a, b) => seconds(a.ago) - seconds(b.ago));
}

function SessionsSection({
  sessions,
  own = false,
}: {
  readonly sessions: readonly DaySession[];
  readonly own?: boolean;
}) {
  const d = useDayCopy();

  return (
    <WorkspaceSection aria-labelledby="mock-sessions" className={workspaceSectionDivider}>
      <WorkspaceSection.Header
        id="mock-sessions"
        title={d.sessions}
        icon={productIcons.session.collection}
        viewAll={{ label: d.allSessions, onPress: () => undefined }}
        add={{ label: d.newSession, onPress: () => undefined }}
      />
      <ul className="grid min-w-0">
        {sessions.map((session) => (
          <SessionRow key={session.id} session={session} own={own} />
        ))}
      </ul>
    </WorkspaceSection>
  );
}

/** The Sessions page, filtered to one Task: the removable filter and the count say so. */
export function SessionsPage({ filtered: initial = true }: { readonly filtered?: boolean }) {
  const d = useDayCopy();
  const [filtered, setFiltered] = useState(initial);
  const all = allSessions();
  const shown = filtered ? all.filter((session) => session.taskKey === FOCUS.key) : all;

  return (
    <div className="grid min-w-0 gap-4">
      <Typography as="h1" variant="title-lg">
        {d.sessions}
      </Typography>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl aria-label={d.sessions} value="current" onValueChange={() => undefined}>
          <SegmentedControl.Item value="current">{d.current}</SegmentedControl.Item>
          <SegmentedControl.Item value="archive">{d.archive}</SegmentedControl.Item>
        </SegmentedControl>
        <Button leadingIcon="chat-plus">{d.newSession}</Button>
      </div>
      {filtered ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <FilterChip
            text={d.taskFilter(FOCUS.title)}
            clearLabel={d.showAllSessions}
            onClear={() => setFiltered(false)}
          />
          <span className="text-body-sm text-content-muted">
            {d.shownOf(shown.length, all.length)}
          </span>
          <TextAction className="text-body-sm" onClick={() => setFiltered(false)}>
            {d.showAllSessions}
          </TextAction>
        </div>
      ) : null}
      <InformationList>
        {shown.map((session) => (
          <SessionRow key={session.id} session={session} />
        ))}
      </InformationList>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* Screens                                                                                         */

function SideSection({
  id,
  title,
  icon,
  count,
  viewAll,
  add,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly icon: IconGlyph;
  readonly count?: number | string;
  readonly viewAll?: string;
  readonly add?: string;
  readonly children: ReactNode;
}) {
  return (
    <WorkspaceSection
      aria-labelledby={id}
      className="grid gap-2 border-t border-divider-section py-4 first:border-t-0 first:pt-0"
    >
      <WorkspaceSection.Header
        id={id}
        title={title}
        icon={icon}
        {...(count !== undefined ? { count } : {})}
        {...(viewAll ? { viewAll: { label: viewAll, onPress: () => undefined } } : {})}
        {...(add ? { add: { label: add, onPress: () => undefined } } : {})}
      />
      {children}
    </WorkspaceSection>
  );
}

function FileRow({
  name,
  note,
  tone,
}: {
  readonly name: string;
  readonly note?: string;
  readonly tone?: Tone;
}) {
  return (
    <li className="flex min-w-0 items-center gap-2 py-1 text-body-md">
      <Icon
        name={productIcons.document.item}
        size="sm"
        aria-hidden="true"
        className="shrink-0 text-content-secondary"
      />
      <span className="min-w-0 truncate text-content-primary">{name}</span>
      {note ? (
        <span className={cn('ml-auto shrink-0 text-body-sm', toneText[tone ?? 'neutral'])}>
          {note}
        </span>
      ) : null}
    </li>
  );
}

/** Main + Secondary from 1040 px of content, one column below (accepted O3). */
function TwoColumns({ main, side }: { readonly main: ReactNode; readonly side: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-x-12 @min-[65rem]/app-content:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid min-w-0 content-start">{main}</div>
      <div className="grid min-w-0 content-start border-t border-divider-section pt-4 @min-[65rem]/app-content:border-t-0 @min-[65rem]/app-content:pt-0">
        {side}
      </div>
    </div>
  );
}

function Identity({
  title,
  label,
  summary,
}: {
  readonly title: string;
  readonly label: ReactNode;
  readonly summary?: string;
}) {
  return (
    <div className="grid min-w-0 gap-1.5 pb-6">
      <Typography as="h1" variant="title-lg" className="[overflow-wrap:anywhere]">
        {title}
      </Typography>
      <span className="flex items-center gap-1.5 text-body-sm text-content-secondary">{label}</span>
      {summary ? (
        <Typography as="p" variant="body-md" className="text-content-secondary">
          {summary}
        </Typography>
      ) : null}
    </div>
  );
}

/**
 * The Overview's Main under the identity: NOW, Sessions, Tasks. The identity and Secondary are the
 * production ones (the mock runs inside the production Overview).
 */
export function SpecOverviewMain({
  day,
  panel,
  onOpenWorkflow,
}: {
  readonly day: Day;
  readonly panel: PanelScenario;
  readonly onOpenWorkflow: () => void;
}) {
  const copy = useCopy();
  const wait = panel.currentId === 'wait-for-tasks';
  const drafts = panel.currentId === 'review-breakdown';
  const tasks = drafts ? draftTasks() : dayTasks(day);
  const index = panel.steps.findIndex((step) => step.id === panel.currentId);
  const prep = panel.steps
    .slice(0, 5)
    .map((_step, position) =>
      position < index ? 'done' : position === index ? 'current' : 'future',
    ) as ('done' | 'current' | 'future')[];
  // Before the Tasks run, the Specification's own attempts are its Sessions.
  const sessions = wait ? daySessions(day) : attemptSessions(panel).slice(0, 4);
  const finished = panel.steps
    .flatMap((step) => step.attempts.map((attempt) => ({ step: step.title, ...attempt })))
    .sort((a, b) => seconds(a.ago) - seconds(b.ago));
  const latest = finished[0];

  return (
    <div className="grid min-w-0">
      {wait ? (
        <SpecNowWait day={day} onOpenWorkflow={onOpenWorkflow} />
      ) : (
        <StepNow
          panel={panel}
          phase={<PhaseTrack prep={prep} exec="future" current="preparation" />}
          {...(latest
            ? {
                last: {
                  title: latest.step,
                  result: latest.result.label,
                  tone: latest.result.tone === 'attention' ? 'attention' : 'success',
                  parts: [
                    latest.actor.kind === 'agent' ? latest.actor.name : copy.you,
                    copy.ago(latest.ago),
                  ],
                },
              }
            : {})}
          onOpenWorkflow={onOpenWorkflow}
        />
      )}
      <SessionsSection sessions={sessions} />
      <TasksSection tasks={tasks} />
    </div>
  );
}

/** The Tasks page body: the same group header and row as the Overview's Tasks section. */
export function TasksPage({ day }: { readonly day: Day }) {
  const d = useDayCopy();
  const tasks = dayTasks(day);
  const done = tasks.filter((task) => task.state === 'done').length;

  return (
    <div className="grid min-w-0 gap-4">
      <Typography as="h1" variant="title-lg">
        {d.tasks}
      </Typography>
      <TextInput
        aria-label={d.filterTasks}
        placeholder={d.filterTasks}
        className="w-full max-w-xl"
      />
      <WorkspaceSection aria-labelledby="mock-tasks-page">
        <WorkspaceSection.Header
          id="mock-tasks-page"
          headingTag="h2"
          title={d.tasks}
          icon={productIcons.task.collection}
          count={`${done} ${d.tasksDoneRest(tasks.length)}`}
          actions={
            <Button size="sm" variant="secondary" leadingIcon="plus">
              {d.newTask}
            </Button>
          }
        />
        <TaskGroups tasks={tasks} doneCollapsed={false} />
      </WorkspaceSection>
    </div>
  );
}

export function TaskScreen({
  panel,
  onOpenWorkflow,
}: {
  readonly panel: PanelScenario;
  readonly onOpenWorkflow: () => void;
}) {
  const d = useDayCopy();
  const copy = useCopy();
  const index = panel.steps.findIndex((step) => step.id === panel.currentId);
  const finished = panel.steps
    .flatMap((step) => step.attempts.map((attempt) => ({ step: step.title, ...attempt })))
    .sort((a, b) => toS(a.ago) - toS(b.ago));
  const latest = finished[0];
  const sessions = [...attemptSessions(panel), TASK_QUESTION].sort(
    (a, b) => seconds(a.ago) - seconds(b.ago),
  );

  return (
    <div className="grid min-w-0">
      <Identity
        title={panel.subjectTitle}
        label={
          <>
            <Icon name={productIcons.task.item} size="sm" aria-hidden="true" />
            {d.taskLabel(FOCUS.type)}
            <code className="font-mono text-content-muted">{FOCUS.key}</code>
          </>
        }
        summary={FOCUS.summary}
      />
      <TwoColumns
        main={
          <>
            <button
              type="button"
              aria-expanded={false}
              className={cn(
                'mb-4 flex min-w-0 items-center gap-2 rounded-control border-y text-body-md border-divider px-1 py-2.5 text-left hover:bg-surface-hover',
                hitAreaBlockClassName,
              )}
            >
              <Icon name="file" size="sm" aria-hidden="true" className="text-content-secondary" />
              <span className="font-medium text-content-link">{d.taskScope}</span>
              <span className="truncate text-body-sm text-content-muted">task.md</span>
              <Icon
                name="chevron-down"
                size="sm"
                aria-hidden="true"
                className="ml-auto text-content-muted"
              />
            </button>
            <StepNow
              panel={panel}
              stepNote={copy.stepOf(index + 1, panel.steps.length)}
              {...(latest
                ? {
                    last: {
                      title: latest.step,
                      result: latest.result.label,
                      tone: latest.result.tone === 'attention' ? 'attention' : 'success',
                      parts: [
                        latest.actor.kind === 'you' ? copy.you : latest.actor.name,
                        copy.ago(latest.ago),
                      ],
                    },
                  }
                : {})}
              onOpenWorkflow={onOpenWorkflow}
            />
            <SessionsSection sessions={sessions} own />
          </>
        }
        side={
          <>
            <SideSection
              id="mock-depends"
              title={d.dependsOn}
              icon={productIcons.dependency}
              count={2}
            >
              <ul className="grid">
                {[
                  ['t-01', 'Provider configuration'],
                  ['t-03', 'Callback handler and state check'],
                ].map(([key, title]) => (
                  <li key={key} className="flex min-w-0 items-center gap-2 py-1 text-body-md">
                    <Icon
                      name="circle-check"
                      size="sm"
                      aria-hidden="true"
                      className="shrink-0 text-status-success"
                    />
                    <span className="min-w-0 truncate text-content-primary">{title}</span>
                    <code className="ml-auto shrink-0 font-mono text-body-sm text-content-muted">
                      {key}
                    </code>
                  </li>
                ))}
              </ul>
            </SideSection>
            <SideSection
              id="mock-task-docs"
              title={d.documents}
              icon={productIcons.document.collection}
              count={2}
              viewAll={d.allDocuments}
              add={d.newDocument}
            >
              <ul className="grid">
                <FileRow name="task.md" />
                <FileRow name="design.md" />
              </ul>
            </SideSection>
            <SideSection
              id="mock-context"
              title={d.context}
              icon={productIcons.context}
              count={d.contextEntries(6)}
              add={d.editContext}
            >
              <ul className="grid">
                <FileRow name="task.md" />
                <FileRow name="specification.md" />
                <FileRow name="solution.md" />
              </ul>
              <TextAction className="w-fit text-body-sm">{d.showAll(6)}</TextAction>
            </SideSection>
            <SideSection
              id="mock-notes"
              title={d.notes}
              icon={productIcons.note.collection}
              count={2}
              viewAll={d.allNotes}
              add={d.newNote}
            >
              <ul className="grid gap-1">
                {[
                  'Session refresh has no rate limit on the token endpoint',
                  'Show the identity provider’s name on the sign-in button',
                ].map((title) => (
                  <li key={title} className="grid min-w-0 py-1">
                    <span className="line-clamp-2 text-body-md text-content-primary">{title}</span>
                    <span className="text-body-sm text-content-muted">
                      {d.openSince(copy.ago([2, 'day']))}
                    </span>
                  </li>
                ))}
              </ul>
            </SideSection>
          </>
        }
      />
    </div>
  );
}

const toS = ([value, unit]: readonly [number, Intl.RelativeTimeFormatUnit]) =>
  value * ({ minute: 60, hour: 3600, day: 86400 } as Record<string, number>)[unit]!;

export type { Copy };
