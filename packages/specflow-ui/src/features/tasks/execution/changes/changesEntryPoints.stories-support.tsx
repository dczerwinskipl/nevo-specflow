/*
 * The Changes viewer's entry points (#418, changes-viewer.md, "Where the viewer opens") in the real application: the
 * Managed Session at `/sessions/:id` (the hand-off record's View changes, Context's Changes) and
 * the Full Task page (Task history, Now). Both run on `WorkflowExecutionFixture`
 * (`finished-committed`) with the Changes viewer's in-memory Runtime (`storyCommitChangesApi`).
 */
import { useState } from 'react';
import type {
  SessionListItem,
  SessionListPage,
  SessionSnapshot,
} from '@nevo/specflow-contracts/sessions';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowAppServices, type SpecFlowServicesOptions } from '../../../../services';
import { storyCommitChangesApi } from '../../../git/changes/ChangesViewer.stories-support';
import { commitFixture } from '../../../git/changes/fixtures.stories-support';
import { createFixtureAgentNotesApi } from '../../../notes/page/noteEntries.stories-support';
import { fixtureSessionId } from '../../../sessions/managed/managedSession.stories-support';
import {
  normalRunSnapshot,
  openAttemptId,
  transcriptApi,
} from '../../../sessions/managed/managedSession.transcript.stories-support';
import { SPEC, TASK } from '../projections.stories-support';
import {
  agentActor,
  agentAttemptProjection,
  finishedAttemptProjection,
} from '../agent/agentAttempt.stories-support';
import { SESSION_ID } from '../agent/agentStart.stories-support';
import { WorkflowExecutionFixture } from '../ProjectWorkflowExecution.stories-support';

const TASK_TITLE = 'Move every service to transactional messaging';
const SPEC_TITLE = 'Single sign-on';

/** The attempt the Session ran: the one that made the story's commit. */
function attemptOf(sha: string) {
  const commit = commitFixture(sha);
  const title = commit?.stepTitle ?? 'Implementation';

  return {
    id: title === 'Implementation' ? 'implement' : title.toLowerCase(),
    title,
    attempt: commit?.attempt ?? 1,
    workInProgress: commit?.workInProgress === true,
  };
}

function finishedSession(title: string, sha: string): SessionSnapshot {
  const served = normalRunSnapshot();
  const step = attemptOf(sha);
  const answer =
    '**Implemented.** Every service now uses transactional messaging: the legacy outbox is gone ' +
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

/** The Task's history: this Session's attempt, committed (or not), handed off to Review. */
function sessionHistory(sha: string | undefined) {
  const step = attemptOf(sha ?? '');
  const work = {
    documents: [],
    mixed: [],
    tasks: [],
    declared: [],
    commit: sha
      ? {
          state: 'committed' as const,
          runs: 1,
          sha,
          ...(step.workInProgress ? { suspended: { work: 'commit' as const } } : {}),
        }
      : { state: 'none' as const, runs: 0 },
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

/** Review already runs in its own Session: the conversation ends in the hand-off record. */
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

/** The Task's Sessions, as the Task page lists them. */
function taskSessions(at: string): SessionListPage {
  const item = (sessionId: string, title: string, step: string): SessionListItem => ({
    sessionId,
    title,
    providerId: 'claude',
    providerTitle: 'Claude',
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
      item('s-review-1', 'Review · attempt 1', 'review'),
      item(fixtureSessionId, 'Implementation · attempt 2', 'implement'),
    ],
  };
}

/** Every host: the viewer's in-memory Runtime, the Task's Sessions and (no) notes. */
function hostServices(options: SpecFlowServicesOptions, at: string): SpecFlowServicesOptions {
  const defaults = createSpecFlowAppServices();

  return {
    ...options,
    commitChangesApi: storyCommitChangesApi(),
    agentNotesApi: options.agentNotesApi ?? createFixtureAgentNotesApi([]),
    sessionAssociationsApi: {
      ...(options.sessionAssociationsApi ?? defaults.sessionAssociationsApi),
      list: () => Promise.resolve(taskSessions(at)),
    },
  };
}

/** The Session: its association, transcript and the Task's history with the attempt's commit. */
function sessionServices(sha: string | undefined, title: string, historyUnreadable = false) {
  return (options: SpecFlowServicesOptions): SpecFlowServicesOptions => {
    const base = hostServices(options, '2026-12-16T09:20:00Z');
    const transcript = transcriptApi(finishedSession(title, sha ?? ''));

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
        history: () =>
          historyUnreadable
            ? Promise.reject(new Error('The workflow history cannot be read'))
            : Promise.resolve(sessionHistory(sha) as never),
      },
    };
  };
}

/**
 * The Task page: the committed attempt in the Task history is the one Now's Last hand-off and
 * Last completed name (Implementation 2, Done, handed to Review).
 */
function taskPageServices(options: SpecFlowServicesOptions): SpecFlowServicesOptions {
  const base = hostServices(options, '2026-11-14T09:20:00Z');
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
      ...api,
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

export interface EntryHostProps {
  readonly locale: 'en' | 'pl';
  /** The commit the Session's attempt made (a fixture's sha); absent: the attempt committed nothing. */
  readonly sha?: string;
  /** The Task's workflow history cannot be read (Context's Changes warns). */
  readonly historyUnreadable?: boolean;
}

/** The real Managed Session of the Task's Implementation, after its agent committed. */
export function SessionEntryHost({ locale, sha, historyUnreadable }: EntryHostProps) {
  const step = attemptOf(sha ?? '');
  const title = `${step.title} · ${locale === 'pl' ? 'próba' : 'attempt'} ${step.attempt}`;
  const [override] = useState(() => sessionServices(sha, title, historyUnreadable));

  return (
    <div className="h-dvh">
      <WorkflowExecutionFixture
        scenario="finished-committed"
        locale={locale}
        initialPath={`/sessions/${fixtureSessionId}`}
        overrideServices={override}
      />
    </div>
  );
}

/** The real Full Task page (`finished-committed`): Now and the Task history. */
export function TaskEntryHost({ locale }: Pick<EntryHostProps, 'locale'>) {
  return (
    <div className="h-dvh">
      <WorkflowExecutionFixture
        scenario="finished-committed"
        locale={locale}
        overrideServices={taskPageServices}
      />
    </div>
  );
}
