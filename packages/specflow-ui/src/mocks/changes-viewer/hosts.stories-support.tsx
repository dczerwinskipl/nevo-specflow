/*
 * PRESENTATION MOCK ONLY (#418, contract §3): the entry points inside the REAL application, its
 * Managed Session at `/sessions/:id` and its Full Task page, with the navigation as the app has it.
 * They reach those screens through `ChangesEntryPreviewProvider`, an inert hook the application
 * never provides. Both run on `WorkflowExecutionFixture` (`finished-committed`), the Session with
 * its association, transcript and the Task's history.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { InformationList, useSecondaryNavigation, useSecondaryStack } from '@nevo/ui';
import type {
  SessionListItem,
  SessionListPage,
  SessionSnapshot,
} from '@nevo/specflow-contracts/sessions';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowAppServices, type SpecFlowServicesOptions } from '../../services';
import { TextAction } from '../../shared/actions';
import {
  ChangesEntryPreviewProvider,
  type ChangesEntryPreview,
  type CommitEntryPlacement,
  type HandoffRecordInput,
  type OpenSecondaryStack,
} from '../../shared/changes-entry';
import { productIcons } from '../../shared/product-icons';
import { ContextNavigationRow } from '../../features/sessions/managed/context/ContextNavigationRow';
import { ContextSection } from '../../features/sessions/managed/context/ContextSectionFrame';
import { createFixtureAgentNotesApi } from '../../features/notes/page/noteEntries.stories-support';
import { fixtureSessionId } from '../../features/sessions/managed/managedSession.stories-support';
import {
  normalRunSnapshot,
  openAttemptId,
  transcriptApi,
} from '../../features/sessions/managed/managedSession.transcript.stories-support';
import { SPEC, TASK } from '../../features/tasks/execution/projections.stories-support';
import {
  agentActor,
  agentAttemptProjection,
  finishedAttemptProjection,
} from '../../features/tasks/execution/agent/agentAttempt.stories-support';
import { SESSION_ID } from '../../features/tasks/execution/agent/agentStart.stories-support';
import { WorkflowExecutionFixture } from '../../features/tasks/execution/ProjectWorkflowExecution.stories-support';
import { changesStack, showChangesTitle, type ChangesHost } from './ChangesViewer.stories-support';
import { SessionHandoffRecord } from './HandoffRecord.stories-support';
import { commitFixture } from './fixtures.stories-support';
import {
  MockChangesProvider,
  copyNow,
  setAutopilot,
  takeAutopilot,
  useCopy,
  useViewerStore,
  type Autopilot,
  type MockSourceOptions,
  type ViewerSeed,
} from './viewerState.stories-support';

function useOpenChanges(placement: CommitEntryPlacement | 'context', open?: OpenSecondaryStack) {
  const navigation = useSecondaryNavigation();
  // Inside a history's screen the viewer is pushed on that stack; outside one (Activity history
  // as the default Secondary) it replaces the Secondary like the Feedback view.
  let stack: ReturnType<typeof useSecondaryStack> | undefined;
  try {
    stack = useSecondaryStack();
  } catch {
    stack = undefined;
  }

  return (sha: string) => {
    const host: ChangesHost =
      placement === 'history' ? 'history' : placement === 'now' ? 'now' : 'session';
    // The entry point names its attempt: the identity's title before the manifest is read.
    const attempt = commitFixture(sha);
    const step = attempt?.stepTitle ?? 'Implementation';
    const number = attempt?.attempt ?? 1;
    const title = `${step} · ${copyNow('attempt', 'próba')} ${number}`;
    const root = { sha: attempt?.sha ?? sha, host, title, step, attempt: number };
    showChangesTitle(title);
    if (placement === 'history' && stack) {
      return void stack.navTo(changesStack, root);
    }

    if (placement === 'now' || placement === 'history') {
      return void navigation.open(changesStack, root);
    }

    return void (open ?? navigation.openTab)(changesStack, root);
  };
}

function ViewChanges({ sha, placement }: { sha: string; placement: CommitEntryPlacement }) {
  const copy = useCopy();
  const open = useOpenChanges(placement);
  const full = commitFixture(sha)?.sha ?? sha;
  useEffect(() => {
    if (takeAutopilot('open', placement)) {
      open(full);
    }
  });

  return (
    <TextAction chevron="navigate" className="text-body-sm" onClick={() => open(full)}>
      {copy('View changes', 'Pokaż zmiany')}
    </TextAction>
  );
}

/** The redesigned hand-off record in the real conversation; its commit row opens the viewer. */
function HandoffEntry({ input }: { input: HandoffRecordInput }) {
  const open = useOpenChanges('session-conversation');
  const commit = input.history?.items.find(
    (item) =>
      item.kind === 'attempt' &&
      item.step === input.attempt.stepId &&
      item.attempt === input.attempt.attempt,
  );
  const sha = commit?.kind === 'attempt' ? commit.agent?.work.commit.sha : undefined;
  useEffect(() => {
    if (sha && takeAutopilot('open', 'session-conversation')) {
      open(sha);
    }
  });

  return <SessionHandoffRecord input={input} onViewChanges={open} />;
}

/** Context "Changes": one row per committed attempt of the Session, newest first (§3.2). */
function ContextChanges({ sha, open }: { sha: string; open: OpenSecondaryStack }) {
  const copy = useCopy();
  const commit = commitFixture(sha);
  const openChanges = useOpenChanges('session-conversation', open);
  useEffect(() => {
    if (commit && takeAutopilot('open', 'context')) {
      openChanges(commit.sha);
    }
  });
  if (!commit || commit.unreadable === 'not-found') {
    return null;
  }

  return (
    <ContextSection title={copy('Changes', 'Zmiany')}>
      <InformationList>
        <ContextNavigationRow
          icon={productIcons.commit}
          label={`${commit.stepTitle} · ${copy('attempt', 'próba')} ${commit.attempt}`}
          {...(commit.workInProgress
            ? { secondary: copy('Work in progress', 'Praca w toku') }
            : {})}
          onClick={() => openChanges(commit.sha)}
        />
      </InformationList>
    </ContextSection>
  );
}

/**
 * The entry points, and the Full Task workspace's dynamic split while the viewer is shown there:
 * the viewer opens wide (O2), which the Task page's fixed `primary` split cannot.
 */
function PreviewScope({ sha, children }: { sha?: string; children: ReactNode }) {
  const viewerShown = useViewerStore().viewersShown > 0;
  const preview = useMemo<ChangesEntryPreview>(
    () => ({
      commitAction: ({ sha: line, placement }) => <ViewChanges sha={line} placement={placement} />,
      ...(sha
        ? {
            sessionContextSection: ({ open }) => <ContextChanges sha={sha} open={open} />,
            handoffRecord: (input) => <HandoffEntry input={input} />,
          }
        : {}),
      ...(viewerShown ? { taskWorkspaceSplit: 'dynamic' as const } : {}),
    }),
    [sha, viewerShown],
  );

  return <ChangesEntryPreviewProvider value={preview}>{children}</ChangesEntryPreviewProvider>;
}

/** Arms the story's autopilot once, when the story mounts. */
function AutopilotScope({ plan, children }: { plan: Autopilot; children: ReactNode }) {
  const planned = useRef(false);
  if (!planned.current) {
    planned.current = true;
    setAutopilot(plan);
  }

  return children;
}

/* ------------------------------------------------------------------------------------------------
 * The Session: the Task's Implementation Session after its agent finished and committed.
 * ---------------------------------------------------------------------------------------------- */

const TASK_TITLE = 'Move every service to transactional messaging';
const SPEC_TITLE = 'Single sign-on';

/** The attempt the Session ran: the one that made the story's commit (one coherent story). */
function attemptOf(sha: string) {
  const commit = commitFixture(sha);
  const title = commit?.stepTitle ?? 'Implementation';

  return {
    id: title.toLowerCase(),
    title,
    attempt: commit?.attempt ?? 1,
    onlyRecords:
      (commit?.files.length ?? 0) > 0 &&
      commit!.files.every((file) => file.kind === 'specflow-record'),
  };
}

function finishedSession(title: string, sha: string): SessionSnapshot {
  const served = normalRunSnapshot();
  const step = attemptOf(sha);
  const answer = step.onlyRecords
    ? '**Broken down.** The plan is recorded in the Task; no code or documents changed.'
    : '**Implemented.** Every service now uses transactional messaging: the legacy outbox is gone ' +
      'from Identity, ServiceA and ServiceB, with retries configured per service.';
  const brief = [
    `# Brief: ${step.title}`,
    `Subject: Task t-02 "${TASK_TITLE}". Attempt ${step.attempt}.`,
    '',
    'Purpose:',
    '<untrusted source="step.purpose">',
    'Move Identity, ServiceA and ServiceB to AddTransactionalMessaging and drop the legacy outbox.',
    '</untrusted>',
  ].join('\n');

  return {
    ...served,
    entries: served.entries.map((entry) =>
      entry.kind === 'answer'
        ? { ...entry, text: { text: answer, complete: true } }
        : entry.kind === 'request' && entry.origin?.kind === 'specflow-step-brief'
          ? {
              ...entry,
              text: { text: brief, complete: true },
              origin: {
                ...entry.origin,
                specId: SPEC,
                step: { id: step.id, title: step.title },
                attempt: step.attempt,
              },
            }
          : entry,
    ),
    session: {
      ...served.session,
      title,
      agentAttempt: { attemptId: openAttemptId, open: false, input: 'live', messages: [] },
      agentStep: {
        stepId: step.id,
        stepTitle: step.title,
        attempt: step.attempt,
        taskId: TASK,
        taskTitle: TASK_TITLE,
      },
      stepAttempts: [
        {
          attemptId: openAttemptId,
          stepId: step.id,
          stepTitle: step.title,
          attempt: step.attempt,
          taskId: TASK,
          finishedTurnId: served.entries.at(-1)!.turnId,
        },
      ],
    },
  };
}

/** The Task's history: this Session's attempt, committed, handed off to Review. */
function sessionHistory(sha: string) {
  const commit = commitFixture(sha);
  const step = attemptOf(sha);
  const work = {
    documents: [],
    mixed: [],
    tasks: [],
    declared: commit?.files.filter((f) => f.kind === 'code').map((f) => f.path) ?? [],
    commit: {
      state: 'committed' as const,
      runs: 1,
      sha: commit?.sha ?? sha,
      ...(commit?.workInProgress ? { suspended: { work: 'commit' as const } } : {}),
    },
  };

  return {
    subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
    items: [
      {
        kind: 'attempt' as const,
        sequence: 3,
        step: 'review',
        stepTitle: 'Review',
        attempt: 1,
        startedAt: '2026-12-16T09:20:00Z',
        actor: {
          class: 'agent' as const,
          details: {
            archetype: 'reviewer',
            provider: 'claude',
            model: 'claude-opus-5-5',
            sessionId: 's-review-1',
          },
        },
      },
      {
        kind: 'attempt' as const,
        sequence: 2,
        step: step.id,
        stepTitle: step.title,
        attempt: step.attempt,
        startedAt: '2026-12-16T08:00:00Z',
        endedAt: '2026-12-16T09:10:00Z',
        actor: {
          class: 'agent' as const,
          details: {
            archetype: 'implementer',
            provider: 'claude',
            model: 'claude-opus-5-5',
            sessionId: fixtureSessionId,
          },
        },
        outcome: { kind: 'transition' as const, transition: 'done', artifacts: [] },
        transitionLabel: 'Done',
        transitionTarget: { kind: 'step' as const, step: 'review', stepTitle: 'Review' },
        agent: {
          attemptId: openAttemptId,
          provider: 'claude',
          sessionId: fixtureSessionId,
          turns: 1,
          ended: 'finished' as const,
          events: [],
          work,
        },
      },
    ],
  };
}

/** Review already runs in its own Session: nothing waits here, so the conversation ends in the
 * attempt's hand-off record (the record the commit line belongs to). */
function reviewProjection(): WorkflowActionProjection {
  const finished = JSON.parse(
    JSON.stringify(finishedAttemptProjection()).replaceAll(SESSION_ID, fixtureSessionId),
  ) as WorkflowActionProjection;

  return {
    ...finished,
    position: {
      kind: 'active',
      step: {
        id: 'review',
        title: 'Review',
        kind: 'work',
        purpose: 'Review of the change.',
        executors: ['agent'],
      },
      attempt: {
        number: 1,
        startedAt: '2026-12-16T09:20:00Z',
        actor: { ...agentActor, details: { ...agentActor.details, sessionId: 's-review-1' } },
      },
      exits: [],
    },
    agentAttempt: {
      ...agentAttemptProjection('working').agentAttempt!,
      step: 'review',
      sessionId: 's-review-1',
    },
  };
}

/** When the Task's two Sessions were last active: the Session host's run (December) by default. */
interface SessionTimes {
  readonly implementation: string;
  readonly review: string;
}

const sessionHostTimes: SessionTimes = {
  implementation: '2026-12-16T09:10:00Z',
  review: '2026-12-16T09:20:00Z',
};

/** The Task page's history ends Implementation 2 on 14 Nov, and Review starts right after. */
const taskPageTimes: SessionTimes = {
  implementation: '2026-11-14T09:10:00Z',
  review: '2026-11-14T09:20:00Z',
};

/** The Task's Sessions, as the Task page and the Specification's Sessions list them. */
function taskSessions(times: SessionTimes): SessionListPage {
  const item = (sessionId: string, title: string, step: string, at: string): SessionListItem => ({
    sessionId,
    title,
    providerId: 'claude',
    providerTitle: 'Claude',
    // The Task's history names the Implementation agent's model (Sonnet 5).
    modelId: step === 'review' ? 'claude-opus-5-5' : 'claude-sonnet-5',
    modelTitle: step === 'review' ? 'Opus 5.5' : 'Sonnet 5',
    readiness: 'ready',
    createdAt: at,
    updatedAt: at,
    lastActivityAt: at,
    association: { kind: 'specification', specId: SPEC, taskIds: [TASK] },
    agentStep: {
      stepId: step,
      stepTitle: step === 'review' ? 'Review' : 'Implementation',
      attempt: step === 'review' ? 1 : 2,
      taskId: TASK,
    },
  });

  return {
    items: [
      item('s-review-1', 'Review · attempt 1', 'review', times.review),
      item(fixtureSessionId, 'Implementation · attempt 2', 'implement', times.implementation),
    ],
  };
}

/** The Task page: its Sessions and (no) notes listed instead of the fixture's failed reads. */
function taskServices(
  options: SpecFlowServicesOptions,
  times: SessionTimes = sessionHostTimes,
): SpecFlowServicesOptions {
  const defaults = createSpecFlowAppServices();

  return {
    ...options,
    agentNotesApi: options.agentNotesApi ?? createFixtureAgentNotesApi([]),
    sessionAssociationsApi: {
      ...(options.sessionAssociationsApi ?? defaults.sessionAssociationsApi),
      list: () => Promise.resolve(taskSessions(times)),
    },
  };
}

/**
 * The Task page: the committed attempt in Task history is the one its Last hand-off names
 * (Implementation 2, Done, handed to Review), not an attempt still running.
 */
function taskPageServices(options: SpecFlowServicesOptions): SpecFlowServicesOptions {
  const base = taskServices(options, taskPageTimes);
  const api = base.workflowExecutionApi!;
  type HistoryArgs = Parameters<typeof api.history>;

  const tasks = base.taskApi!;
  type TaskHistoryArgs = Parameters<NonNullable<typeof tasks.getHistory>>;
  const readTaskHistory = (...args: TaskHistoryArgs) => tasks.getHistory!(...args);

  return {
    ...base,
    taskApi: {
      ...tasks,
      getHistory: async (...args: TaskHistoryArgs) => {
        const page = await readTaskHistory(...args);

        return {
          ...page,
          items: page.items.map((entry) =>
            entry.key.stepId === 'implement' && entry.key.attempt === 2 && !entry.completedAt
              ? ({
                  ...entry,
                  completedAt: '2026-11-14T09:10:00Z',
                  result: 'Done',
                  transitionedTo: {
                    kind: 'step',
                    step: { ...entry.step, id: 'review', expectedWork: { summary: 'Review' } },
                  },
                  actor: { class: 'agent' },
                } as unknown as typeof entry)
              : entry,
          ),
        };
      },
    },
    workflowExecutionApi: {
      ...base.workflowExecutionApi!,
      history: async (...args: HistoryArgs) => {
        const read = await api.history(...args);

        return {
          ...read,
          items: read.items.map((item) =>
            item.kind === 'attempt' && item.step === 'implement' && item.attempt === 2
              ? {
                  ...item,
                  endedAt: '2026-11-14T09:10:00Z',
                  outcome: { kind: 'transition', transition: 'done', artifacts: [] },
                  transitionLabel: 'Done',
                  transitionTarget: { kind: 'step', step: 'review', stepTitle: 'Review' },
                }
              : item,
          ),
        };
      },
    },
  };
}

/** The Session: the real app at `/sessions/:id`, its association, transcript and Task history. */
function sessionServices(sha: string, title: string) {
  return (options: SpecFlowServicesOptions): SpecFlowServicesOptions => {
    const base = taskServices(options);
    const transcript = transcriptApi(finishedSession(title, sha));

    return {
      ...base,
      sessionAssociationsApi: {
        ...base.sessionAssociationsApi!,
        association: (sessionId) =>
          Promise.resolve({
            sessionId,
            association: {
              kind: 'specification',
              specification: {
                state: 'available',
                value: { specId: SPEC, title: SPEC_TITLE, collection: 'current' },
              },
              tasks: [{ state: 'available', value: { taskId: TASK, title: TASK_TITLE } }],
            },
          }),
      },
      managedSessionsApi: {
        ...transcript,
        providerLimits: () => Promise.resolve({ items: [] }),
      },
      taskAuthoringApi: {
        ...base.taskAuthoringApi!,
        taskActions: () => Promise.resolve(reviewProjection()),
      },
      workflowExecutionApi: {
        ...base.workflowExecutionApi!,
        history: () => Promise.resolve(sessionHistory(sha) as never),
      },
    };
  };
}

export interface HostProps {
  readonly locale: 'en' | 'pl';
  /** The commit the Session's attempt made (a fixture's sha). */
  readonly sha: string;
  readonly autopilot?: Autopilot;
  readonly seed?: ViewerSeed;
  readonly source?: MockSourceOptions;
}

/** The real Managed Session of the Task's Implementation, with the #418 entry points. */
export function SessionHost({ locale, sha, autopilot = {}, seed, source }: HostProps) {
  const [override] = useState(() => sessionServices(sha, copyTitle(locale, sha)));

  return (
    <MockChangesProvider {...(seed ? { seed } : {})} {...(source ? { source } : {})}>
      <AutopilotScope plan={autopilot}>
        <PreviewScope sha={sha}>
          <div className="h-dvh">
            <WorkflowExecutionFixture
              scenario="finished-committed"
              locale={locale}
              initialPath={`/sessions/${fixtureSessionId}`}
              overrideServices={override}
            />
          </div>
        </PreviewScope>
      </AutopilotScope>
    </MockChangesProvider>
  );
}

function copyTitle(locale: 'en' | 'pl', sha: string) {
  const step = attemptOf(sha);

  return `${step.title} · ${locale === 'pl' ? 'próba' : 'attempt'} ${step.attempt}`;
}

/* ------------------------------------------------------------------------------------------------
 * The Full Task page (`finished-committed`): Task history and Now's Last hand-off.
 * ---------------------------------------------------------------------------------------------- */

export function TaskHost({ locale, autopilot = {}, seed, source }: Omit<HostProps, 'sha'>) {
  return (
    <MockChangesProvider {...(seed ? { seed } : {})} {...(source ? { source } : {})}>
      <AutopilotScope plan={autopilot}>
        <PreviewScope>
          <div className="h-dvh">
            <WorkflowExecutionFixture
              scenario="finished-committed"
              locale={locale}
              overrideServices={taskPageServices}
            />
          </div>
        </PreviewScope>
      </AutopilotScope>
    </MockChangesProvider>
  );
}
