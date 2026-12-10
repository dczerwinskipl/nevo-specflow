import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  AppContent,
  AppContentContainer,
  AppWorkspace,
  AppWorkspaceBody,
  AppWorkspaceProvider,
  Button,
  Icon,
  IconButton,
  MarkdownDocument,
  actionVariantClasses,
  Typography,
  WorkspaceHeader,
  cn,
  useContainerMinWidth,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { AppLocale } from '../../i18n';
import { productIcons } from '../../shared/product-icons';
import { workspaceSectionDivider } from '../../shared/workspace-section';
import { Pencil } from 'lucide-react';
import { CopyableIdentifier } from '../../shared/clipboard/CopyableIdentifier';
import { mapWorkspaceResponse } from '../../features/specs/read-model/mapWorkspaceResponse';
import { SpecificationActivityHistory } from '../../features/specs/workspace/activity/SpecificationActivityHistory';
import { SpecificationSummarySection } from '../../features/specs/workspace/sections';
import {
  WorkspaceProvider,
  createFakeWorkspaceRuntime,
} from '../../features/specs/workspace/WorkspaceContext';
import {
  FinishStepDialog,
  attemptKeyOf,
  type FinishDraft,
} from '../../features/tasks/execution/FinishStepDialog';
import { AgentStartDialog } from '../../features/tasks/execution/agent/AgentStartDialog';
import { taskWorkflowProjection } from '../../features/tasks/execution/projections.stories-support';
import { DocumentsSummarySection } from '../../features/documents/contributions/specification-work/DocumentsSummarySection';
import { SpecificationDocsSection } from '../../features/docs/contributions/specification-work/SpecificationDocsSection';
import { AgentNotesPreview } from '../../features/notes/contributions/specification-work/AgentNotesPreview';
import { CheckoutRepository } from '../../features/git/repository/CheckoutRepository';
import { CommitPanel } from '../../features/git/commit/CommitPanel';
import { MockApp, NavContext, type GitCase } from './MockApp.stories-support';
import {
  OverviewNow,
  SpecStepNow,
  TaskNowUnified,
  type NowHandlers,
  type ProgressText,
} from './OverviewNow.stories-support';
import type { StartedSessionIntent } from '../../features/tasks/execution/agent/startedSessionIntent';
import type { AgentStartOutcome } from '../../features/tasks/execution/agent/useAgentStart';
import {
  ContextSection,
  DependsOnSection,
  DetailsSection,
  MockSessionsSection,
  MockTasksSection,
  TaskNotesSection,
} from './Sections.stories-support';
import { WorkflowInspector } from './WorkflowInspector.stories-support';
import { useCopy } from './copy.stories-support';
import {
  DOCUMENTS,
  FOCUS_TASK,
  SPEC_ID,
  SPEC_TITLE,
  SPEC_TITLE_LONG,
  T07_SUMMARY,
  T07_TASK_MD,
  TASK_STEPS,
  progressOf,
  taskEntryOf,
  taskGroupsOf,
  sessionsOf,
  taskSessionsOf,
  taskTitleOf,
  taskVisitedOf,
  taskWorkflow,
  workOf,
  workspaceOf,
  taskNotesOf,
  type SpecScenario,
} from './fixtures.stories-support';

/*
 * PRESENTATION MOCK ONLY (docs/ideas/specflow-ui/overview-work-orchestration.md, variant A,
 * design v2): Specification and Task Overview as Main + Secondary from a measured content width,
 * one column below it. Both NOWs use one grammar (OverviewNow.stories-support). Clickable: a NOW
 * row opens the Task (Back returns to its origin, the side navigation follows), Workflow opens the
 * inspector (Secondary; its own screen on Narrow), "Commit changes…" opens the real Commit panel,
 * Run with agent opens the real launch dialog, Finish opens the real dialog.
 */

export type SecondaryPanel = 'workflow' | 'history';

export interface OverviewMockProps {
  readonly scenario: SpecScenario;
  readonly view?: 'spec' | 'task';
  readonly heading?: 'section' | 'none';
  /** O4 progress text in the Specification's NOW. */
  readonly progressText?: ProgressText;
  readonly tasksMode?: 'preview' | 'full';
  /** O2: `done` (default) or `done-waiting` (variant C) start collapsed. */
  readonly tasksCollapsed?: 'done' | 'done-waiting';
  /** Narrow (one column) order of the two main collections. */
  readonly mobileOrder?: 'sessions-first' | 'tasks-first';
  /** Content width (CSS px) from which Main + Secondary show side by side. */
  readonly breakpoint?: number;
  /** Width of the secondary column (CSS px). */
  readonly sidebar?: number;
  readonly secondary?: SecondaryPanel;
  /** v4 task scope: the "Task scope" row starts expanded (task.md shown). */
  readonly scopeOpen?: boolean;
  readonly git?: GitCase;
  /** The Commit panel is open (the Git blocker's repair target). */
  readonly commitOpen?: boolean;
  readonly locale?: AppLocale;
  /** The launch dialog is open for this Task (Specification NOW row or Task NOW). */
  readonly launchFor?: string;
  /** A Run with agent was sent for this Task (pending Session creation). */
  readonly launching?: string;
  /** The Finish dialog of T-07's Review is open, with this draft. */
  readonly finish?: 'open' | 'changes-requested';
}

const HYSTERESIS = 16;

const FEEDBACK =
  'The outbox row is written after the commit, not inside the transaction: a crash between the two loses the event. Write it in the same transaction and add a test that kills the process between commit and publish.';

/** T-07's Review in progress (the Finish dialog's projection). */
export function reviewProjection(): WorkflowActionProjection {
  return {
    ...taskWorkflowProjection('review'),
    subject: { kind: 'task', specId: SPEC_ID, taskId: FOCUS_TASK },
  };
}

/* ---------------------------------------------------------------------------------------------- */
/* Layout                                                                                           */
/* ---------------------------------------------------------------------------------------------- */

/** One section after another with the shared section divider; the first opens its column. */
function Stack({
  children,
  className,
  markFrom,
}: {
  readonly children: readonly ReactNode[];
  readonly className?: string;
  readonly markFrom?: number;
}) {
  const items = children.filter(Boolean);

  return (
    <div className={cn('grid min-w-0 content-start', className)}>
      {items.map((child, index) => (
        <div
          key={index}
          {...(index === markFrom ? { 'data-mock-secondary-start': '' } : {})}
          className={cn(
            index === 0 ? 'pt-3 pb-4' : workspaceSectionDivider,
            // Below a 40rem page NOW is a flush band whose edge separates the next section.
            index === 1 && '@max-[40rem]/app-content:border-t-0',
          )}
        >
          {child}
        </div>
      ))}
    </div>
  );
}

/**
 * Main + Secondary from `breakpoint` content px (measured, like WorkView, because the DOM order
 * changes), one column below. Never mounts an empty secondary column.
 */
function MainSecondary({
  identity,
  main,
  secondary,
  breakpoint,
  sidebar,
}: {
  readonly identity: ReactNode;
  readonly main: readonly ReactNode[];
  readonly secondary: readonly ReactNode[];
  readonly breakpoint: number;
  readonly sidebar: number;
}) {
  const { matches: wide, setElement } = useContainerMinWidth(breakpoint, {
    hysteresis: HYSTERESIS,
  });
  const hasSecondary = secondary.some(Boolean);
  const two = wide && hasSecondary;

  return (
    <div
      className="@container/work min-w-0"
      data-overview-columns={two ? 2 : 1}
      data-mock-sidebar={sidebar}
    >
      <div ref={setElement} aria-hidden="true" className="h-0" />
      {two ? (
        <div
          className="grid max-w-content-wide gap-x-12"
          style={{ gridTemplateColumns: `minmax(0,1fr) ${sidebar}px` }}
        >
          <div className="col-span-2 pb-3">{identity}</div>
          <Stack>{main}</Stack>
          <Stack className="self-start" markFrom={0}>
            {secondary}
          </Stack>
        </div>
      ) : (
        <div className="max-w-content-standard">
          <div className="pb-3">{identity}</div>
          <Stack markFrom={main.filter(Boolean).length}>{[...main, ...secondary]}</Stack>
        </div>
      )}
    </div>
  );
}

/**
 * N4: the page is shown as last read. One notice under the identity says so and why the commands
 * that change state are off (each disabled in place); Retry reads the page again. Navigation stays.
 */
function StaleNotice() {
  const copy = useCopy();

  return (
    <Alert tone="attention" role="status" title={copy.staleNotice}>
      <p>
        {copy.staleNoticeBody} {copy.staleActionsOff}
      </p>
      <Button
        className="mt-3 pointer-coarse:min-h-11"
        variant="secondary"
        size="sm"
        leadingIcon="refresh"
      >
        {copy.retry}
      </Button>
    </Alert>
  );
}

/**
 * n2, MOCK-ONLY STAND-IN: while NOW carries the checkout blocker (its "Commit changes…" is the
 * page's primary), the Repository block's Commit renders as secondary. Production RepositoryBlock has
 * no such prop; implementation adds one (`commitEmphasis: 'primary' | 'secondary'`, design.md §9).
 * Here the button's primary classes are swapped for the secondary ones after render.
 */
function QuietCommit({
  quiet,
  children,
}: {
  readonly quiet: boolean;
  readonly children: ReactNode;
}) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!quiet || !element) {
      return undefined;
    }

    const swap = () => {
      for (const button of element.querySelectorAll('button')) {
        if (button.textContent?.trim() !== 'Commit') {
          continue;
        }

        const primary = actionVariantClasses.primary.split(/\s+/).filter(Boolean);
        if (!primary.every((name) => button.classList.contains(name))) {
          continue;
        }

        button.classList.remove(...primary);
        button.classList.add(...actionVariantClasses.secondary.split(/\s+/).filter(Boolean));
      }
    };

    swap();
    const observer = new MutationObserver(swap);
    observer.observe(element, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, [quiet, element]);

  return (
    <div ref={setElement} className="empty:hidden" data-mock-quiet-commit={quiet ? '' : undefined}>
      {children}
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* Specification Overview                                                                           */
/* ---------------------------------------------------------------------------------------------- */

function SpecOverview({
  props,
  data,
  handlers,
}: {
  readonly props: OverviewMockProps;
  readonly data: ReturnType<typeof mapWorkspaceResponse> | undefined;
  readonly handlers: NowHandlers;
}) {
  const copy = useCopy();
  const {
    scenario,
    heading = 'section',
    tasksMode = 'full',
    mobileOrder = 'sessions-first',
  } = props;
  const title = scenario === 'long-names' ? SPEC_TITLE_LONG : SPEC_TITLE;
  const groups = taskGroupsOf(scenario);
  const now =
    scenario === 'no-tasks' ? (
      <SpecStepNow
        scenario={scenario}
        {...(props.launching ? { launching: props.launching } : {})}
        {...handlers}
      />
    ) : (
      <OverviewNow
        scenario={scenario}
        heading={heading}
        progressText={props.progressText ?? 'b'}
        gitBlocked={props.git === 'dirty' || props.git === 'commit-failed'}
        {...(props.launching ? { launching: props.launching } : {})}
        {...handlers}
      />
    );
  const sessions = (
    <MockSessionsSection
      sessions={sessionsOf(scenario)}
      onOpenSession={handlers.onOpenSession}
      unreadable={scenario === 'sessions-failed'}
    />
  );
  const tasks = (
    <MockTasksSection
      groups={groups}
      mode={tasksMode}
      collapsed={props.tasksCollapsed === 'done-waiting' ? ['done', 'waiting'] : ['done']}
      onOpenTask={handlers.onOpenTask}
      emptyText={copy.noTasksNext}
      specTitle={title}
    />
  );
  const taskTitles = new Map(
    groups.flatMap((group) =>
      group.entries.map((entry) => [entry.id, entry.title ?? entry.id] as const),
    ),
  );

  return (
    <MainSecondary
      breakpoint={props.breakpoint ?? 1040}
      sidebar={props.sidebar ?? 320}
      identity={
        <div className="grid gap-3">
          <SpecificationSummarySection
            title={title}
            specificationKey="nevo-1"
            specId={SPEC_ID}
            intro={data?.intro}
            overviewDocumentId="specification"
          />
          {scenario === 'stale' ? <StaleNotice /> : null}
        </div>
      }
      main={mobileOrder === 'tasks-first' ? [now, tasks, sessions] : [now, sessions, tasks]}
      secondary={[
        <DocumentsSummarySection
          key="documents"
          specId={SPEC_ID}
          documents={data?.documents ?? []}
          onOpenDocument={() => undefined}
          onOpenDocumentsView={() => undefined}
        />,
        <SpecificationDocsSection key="docs" workspaceId="nevo-docs" />,
        <AgentNotesPreview
          key="notes"
          specId={SPEC_ID}
          names={{ taskTitles, sessionTitles: new Map() }}
        />,
        <QuietCommit
          key="repository"
          quiet={props.git === 'dirty' || props.git === 'commit-failed'}
        >
          <CheckoutRepository specId={SPEC_ID} title={title} />
        </QuietCommit>,
        <DetailsSection key="details" onOpenWorkflow={handlers.onOpenWorkflow} />,
      ]}
    />
  );
}

/**
 * v4 Task scope (owner's direction; authority still O5): one row, document icon and a link-style
 * label that expands task.md in place, the edit pencil and the chevron on the right. Expanded:
 * task.md rendered as markdown (Scope / Acceptance criteria / Out of scope) with a "task.md" caption.
 */
function TaskScope({ open, onToggle }: { readonly open: boolean; readonly onToggle: () => void }) {
  const copy = useCopy();

  return (
    <div className="mt-2 grid gap-2 border-y border-divider" data-mock-scope="">
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-control text-left text-body-md font-medium text-content-link hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
        >
          <Icon name={productIcons.document.item} size="sm" className="text-content-secondary" />
          <span className="min-w-0 truncate">{copy.taskScope}</span>
        </button>
        <IconButton
          icon={Pencil}
          size="sm"
          variant="ghost"
          aria-label={copy.editTaskScope}
          className="pointer-coarse:size-11"
        />
        <IconButton
          // In-place disclosure (Visual conventions): chevron down, turned up while open.
          icon="chevron-down"
          size="sm"
          variant="ghost"
          aria-label={copy.taskScope}
          aria-expanded={open}
          onClick={onToggle}
          className={cn(
            'pointer-coarse:size-11 [&_svg]:transition-transform motion-reduce:[&_svg]:transition-none',
            open && '[&_svg]:rotate-180',
          )}
        />
      </div>
      {open ? (
        <div className="grid gap-1 pb-3" data-mock-scope-body="">
          <MarkdownDocument source={T07_TASK_MD} />
          <Typography as="p" variant="body-sm" className="font-mono text-content-muted">
            {copy.taskMdCaption}
          </Typography>
        </div>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* Task Overview                                                                                    */
/* ---------------------------------------------------------------------------------------------- */

function TaskOverview({
  props,
  handlers,
}: {
  readonly props: OverviewMockProps;
  readonly handlers: NowHandlers;
}) {
  const copy = useCopy();
  const { t } = useTranslation();
  const [scopeOpen, setScopeOpen] = useState(props.scopeOpen ?? false);
  const scenario = props.scenario;
  const title = taskTitleOf(scenario, FOCUS_TASK);
  const groups = taskGroupsOf(scenario);
  const entry = (id: string) =>
    groups.flatMap((group) => group.entries).find((candidate) => candidate.id === id);
  const dependencies = ['T-04'].map(
    (id) =>
      entry(id) ?? taskEntryOf({ id, title: id, type: 'Backend', group: 'done', dependsOn: [] }),
  );
  const taskTitles = new Map(
    groups.flatMap((group) => group.entries.map((e) => [e.id, e.title ?? e.id] as const)),
  );

  return (
    <MainSecondary
      breakpoint={props.breakpoint ?? 1040}
      sidebar={props.sidebar ?? 320}
      identity={
        <div className="grid gap-1">
          <Typography
            as="h1"
            variant="title-lg"
            className="text-content-primary [overflow-wrap:anywhere]"
          >
            {title}
          </Typography>
          {/* v4 identity: title → type (with its key) → one-line summary → Task scope (task.md). */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <Typography
              variant="body-sm"
              className="flex min-w-0 items-center gap-1.5 text-content-muted"
            >
              <Icon name={productIcons.task.item} size="sm" className="text-content-secondary" />
              <span className="min-w-0">
                <span className="font-medium text-content-secondary">
                  {t('taskAuthoring.page.kind')}
                </span>
                {' · Backend'}
              </span>
            </Typography>
            <CopyableIdentifier
              value={FOCUS_TASK}
              copyLabel="Copy key"
              copiedLabel="Copied"
              failedLabel="Copy failed"
            />
          </div>
          {scenario === 'stale' ? (
            <div className="mt-2">
              <StaleNotice />
            </div>
          ) : null}
          <Typography as="p" variant="body-md" className="mt-1 text-content-secondary">
            {T07_SUMMARY}
          </Typography>
          <TaskScope open={scopeOpen} onToggle={() => setScopeOpen((open) => !open)} />
        </div>
      }
      main={[
        <TaskNowUnified
          key="now"
          scenario={scenario}
          gitBlocked={props.git === 'dirty' || props.git === 'commit-failed'}
          {...(props.launching ? { launching: props.launching } : {})}
          {...handlers}
        />,
        <MockSessionsSection
          key="sessions"
          headingId="task-sessions-heading"
          sessions={taskSessionsOf(scenario, FOCUS_TASK)}
          max={10}
          onOpenSession={handlers.onOpenSession}
          emptyText={copy.taskSessionsEmpty}
          unreadable={scenario === 'sessions-failed'}
        />,
      ]}
      secondary={[
        <DependsOnSection
          key="depends"
          entries={dependencies}
          onOpenTask={handlers.onOpenTask}
          specTitle={SPEC_TITLE}
        />,
        <DocumentsSummarySection
          key="documents"
          specId={SPEC_ID}
          documents={[
            { id: 'task', title: 'Task', filename: 'task.md', kind: 'task' },
            {
              id: 'review-notes',
              title: 'Review notes',
              filename: 'review-notes.md',
              kind: 'notes',
            },
          ]}
          onOpenDocument={() => undefined}
          onOpenDocumentsView={() => undefined}
        />,
        <ContextSection key="context" />,
        <TaskNotesSection key="notes" entries={taskNotesOf(FOCUS_TASK)} taskTitles={taskTitles} />,
        <QuietCommit
          key="repository"
          quiet={props.git === 'dirty' || props.git === 'commit-failed'}
        >
          <CheckoutRepository specId={SPEC_ID} title={SPEC_TITLE} />
        </QuietCommit>,
      ]}
    />
  );
}

/* ---------------------------------------------------------------------------------------------- */
/* Root                                                                                             */
/* ---------------------------------------------------------------------------------------------- */

function Screen(props: OverviewMockProps) {
  const copy = useCopy();
  const { t } = useTranslation();
  const setNav = useContext(NavContext);
  const [view, setView] = useState<
    { kind: 'spec' } | { kind: 'task'; origin: 'overview' | 'tasks' }
  >(props.view === 'task' ? { kind: 'task', origin: 'overview' } : { kind: 'spec' });
  useEffect(() => setNav(view.kind === 'task' ? 'tasks' : 'overview'), [view.kind, setNav]);
  const [secondary, setSecondary] = useState<SecondaryPanel | undefined>(props.secondary);
  const [launchFor, setLaunchFor] = useState<string | undefined>(props.launchFor);
  // n1: the row's pending state follows the in-flight start (armed when the start is sent), not the
  // dialog: closing the dialog during "Starting…" keeps "Creating session…" and no second Run.
  const [launching, setLaunching] = useState<string | undefined>(props.launching);
  const intent = useMemo<StartedSessionIntent<AgentStartOutcome>>(
    () => ({
      arm: () => {
        setLaunching(launchFor);

        return 1;
      },
      cancel: () => undefined,
      settle: () => setLaunching(undefined),
      release: () => setLaunching(undefined),
    }),
    [launchFor],
  );
  const shown: OverviewMockProps = { ...props, ...(launching ? { launching } : {}) };
  const [commitOpen, setCommitOpen] = useState(props.commitOpen ?? false);
  const finishProjection = useMemo(() => reviewProjection(), []);
  const finish = finishProjection.actions.finish!;
  const [finishOpen, setFinishOpen] = useState(props.finish !== undefined);
  const [draft, setDraft] = useState<FinishDraft>({
    attemptKey: attemptKeyOf(finish),
    feedback: props.finish === 'changes-requested' ? FEEDBACK : '',
    artifacts: [],
    droppedDrafts: [],
    ...(props.finish === 'changes-requested' ? { transitionId: 'changes-requested' } : {}),
  });
  const [data, setData] = useState<ReturnType<typeof mapWorkspaceResponse>>();
  useMemo(() => {
    void workspaceOf(props.scenario).then((response) => setData(mapWorkspaceResponse(response)));
  }, [props.scenario]);
  const runtime = useMemo(() => createFakeWorkspaceRuntime(), []);
  const handlers: NowHandlers = {
    onOpenTask: () => setView({ kind: 'task', origin: 'overview' }),
    onOpenSession: () => undefined,
    onOpenWorkflow: () => setSecondary('workflow'),
    onRunWithAgent: (taskId) => setLaunchFor(taskId),
    onFinish: () => setFinishOpen(true),
    onCommit: () => setCommitOpen(true),
    onDecide: () => undefined,
    onOpenFeedback: () => undefined,
    onOpenReadyTasks: () => undefined,
  };
  const isTask = view.kind === 'task';
  const open = progressOf(props.scenario);
  const focusWork = workOf(props.scenario, FOCUS_TASK);
  // Narrow: the default Secondary never stacks, so the open panel becomes its own full screen
  // with Back (mock-only stand-in for a stacked Secondary push).
  const { supportsSplit } = useWorkspaceCapabilities();
  const panelScreen = !supportsSplit && secondary !== undefined;
  const panelBody =
    secondary === 'history' ? (
      <div className="p-4">
        <SpecificationActivityHistory specId={SPEC_ID} events={data?.activityEvents ?? []} />
      </div>
    ) : isTask ? (
      <WorkflowInspector
        openTasks={0}
        steps={TASK_STEPS}
        visited={taskVisitedOf(props.scenario)}
        workflow={taskWorkflow}
        current={focusWork?.step.id ?? 'implement'}
        allowReturn={false}
      />
    ) : (
      <WorkflowInspector openTasks={open.total - open.completed} />
    );

  return (
    <WorkspaceProvider runtime={runtime}>
      <AppWorkspaceProvider scopeKey={`overview-mock-${view.kind}`}>
        <AppWorkspace
          split="primary"
          fit="available"
          labels={{ backToPrimary: copy.backToOverview, closeSecondary: 'Close' }}
        >
          <AppWorkspace.Primary
            {...(panelScreen
              ? {
                  back: {
                    label: isTask ? FOCUS_TASK : copy.backToOverview,
                    onBack: () => setSecondary(undefined),
                  },
                }
              : isTask
                ? {
                    back: {
                      label: view.origin === 'overview' ? copy.backToOverview : copy.backToTasks,
                      onBack: () => setView({ kind: 'spec' }),
                    },
                  }
                : {})}
            header={
              <WorkspaceHeader
                title={panelScreen ? copy.inspectorTitle : isTask ? FOCUS_TASK : 'Overview'}
                as="span"
                icon={
                  panelScreen
                    ? productIcons.workflowStep
                    : isTask
                      ? productIcons.task.item
                      : productIcons.overview
                }
                labels={{ moreActions: 'More actions' }}
                actions={[
                  {
                    id: 'history',
                    icon: productIcons.history,
                    presentation: 'icon' as const,
                    label: 'Activity history',
                    direct: 'always' as const,
                    pressed: secondary === 'history',
                    onPress: () =>
                      setSecondary((open) => (open === 'history' ? undefined : 'history')),
                  },
                ]}
              />
            }
          >
            <AppContent className="w-full">
              {panelScreen ? (
                <AppWorkspaceBody padding="none" scroll="area">
                  {panelBody}
                </AppWorkspaceBody>
              ) : (
                <AppWorkspaceBody scroll="area" contentClassName="py-6">
                  <AppContentContainer align="start" size="full" className="grid gap-6">
                    {isTask ? (
                      <TaskOverview props={shown} handlers={handlers} />
                    ) : (
                      <SpecOverview props={shown} data={data} handlers={handlers} />
                    )}
                  </AppContentContainer>
                </AppWorkspaceBody>
              )}
            </AppContent>
          </AppWorkspace.Primary>
          <AppWorkspace.Secondary
            open={secondary !== undefined}
            onOpenChange={(next) => !next && setSecondary(undefined)}
            header={
              <WorkspaceHeader
                as="h2"
                title={secondary === 'history' ? copy.history : copy.inspectorTitle}
              />
            }
          >
            <AppContent>
              <AppWorkspaceBody padding="none" scroll="area">
                {panelBody}
              </AppWorkspaceBody>
            </AppContent>
          </AppWorkspace.Secondary>
        </AppWorkspace>
        {launchFor ? (
          <AgentStartDialog
            subject={
              launchFor === 'spec' ? { specId: SPEC_ID } : { specId: SPEC_ID, taskId: launchFor }
            }
            step={
              launchFor === 'spec'
                ? { id: 'review-solution', title: 'Review the solution' }
                : { id: 'implement', title: 'Implementation' }
            }
            archetype={launchFor === 'spec' ? 'reviewer' : 'implementer'}
            open
            intent={intent}
            onOpenChange={(next) => !next && setLaunchFor(undefined)}
          />
        ) : null}
        <CommitPanel
          specId={SPEC_ID}
          open={commitOpen}
          onOpenChange={setCommitOpen}
          defaultMessage={(count) => t('git.commit.defaultMessage', { title: SPEC_TITLE, count })}
        />
        <FinishStepDialog
          open={finishOpen}
          onOpenChange={setFinishOpen}
          stepTitle="Review"
          finish={finish}
          draft={draft}
          onDraftChange={setDraft}
          rechecked={false}
          artifactOptions={DOCUMENTS.map((document) => ({
            value: document.filename,
            label: document.title,
          }))}
          producesTasks={false}
          pending={false}
          error={undefined}
          onSubmit={() => setFinishOpen(false)}
        />
      </AppWorkspaceProvider>
    </WorkspaceProvider>
  );
}

export function OverviewMock(props: OverviewMockProps) {
  const services = useMemo(
    () => ({
      scenario: props.scenario,
      taskProjection: reviewProjection,
      git: props.git ?? 'clean',
    }),
    [props.scenario, props.git],
  );

  return (
    <MockApp
      services={services}
      locale={props.locale ?? 'en'}
      nav={props.view === 'task' ? 'tasks' : 'overview'}
    >
      {() => <Screen key={JSON.stringify(props)} {...props} />}
    </MockApp>
  );
}
