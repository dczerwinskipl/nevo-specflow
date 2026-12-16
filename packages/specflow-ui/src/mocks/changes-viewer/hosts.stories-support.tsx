/*
 * PRESENTATION MOCK ONLY (#418, contract §3): the entry points inside the REAL Managed Session and
 * Full Task screens. They reach those screens through `ChangesEntryPreviewProvider`, an inert hook
 * the application never provides. The Session story environment mirrors
 * `ManagedSession.workflowNotice.stories.tsx` (Router dependencies, UI modules, the Task's history);
 * the Task one is `WorkflowExecutionFixture` (`finished-committed`).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fn } from 'storybook/test';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { InformationList, useSecondaryNavigation, useSecondaryStack } from '@nevo/ui';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowRouter } from '../../app/router';
import { builtInUiModuleRegistry } from '../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../app/ui-modules/UiModulesProvider';
import { createSpecFlowAppServices } from '../../services';
import { createWorkspaceIntegrationApi } from '../../../test-support/specs/workspace/api';
import { TextAction } from '../../shared/actions';
import {
  ChangesEntryPreviewProvider,
  type ChangesEntryPreview,
  type CommitEntryPlacement,
  type OpenSecondaryStack,
} from '../../shared/changes-entry';
import { productIcons } from '../../shared/product-icons';
import { ManagedSession } from '../../features/sessions/managed/ManagedSession';
import { ContextNavigationRow } from '../../features/sessions/managed/context/ContextNavigationRow';
import { ContextSection } from '../../features/sessions/managed/context/ContextSectionFrame';
import type { SessionContextViewModel } from '../../features/sessions/managed/context/sessionContextTypes';
import {
  fixtureSessionId,
  providerFixture,
} from '../../features/sessions/managed/managedSession.stories-support';
import { Environment } from '../../features/sessions/managed/managedSession.storyHelpers.stories-support';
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
import { changesStack, type ChangesHost } from './ChangesViewer.stories-support';
import { commitFixture } from './fixtures.stories-support';
import {
  MockChangesProvider,
  setAutopilot,
  takeAutopilot,
  useCopy,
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
    const root = { sha, host };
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
          count={
            <span className="font-mono text-body-sm">
              {commit.sha.slice(0, 7)}
              {commit.workInProgress ? ` · ${copy('work in progress', 'praca w toku')}` : ''}
            </span>
          }
          onClick={() => openChanges(commit.sha)}
        />
      </InformationList>
    </ContextSection>
  );
}

function usePreview(sha?: string): ChangesEntryPreview {
  return useMemo(
    () => ({
      commitAction: ({ sha: line, placement }) => <ViewChanges sha={line} placement={placement} />,
      ...(sha
        ? {
            sessionContextSection: ({ open }) => <ContextChanges sha={sha} open={open} />,
          }
        : {}),
    }),
    [sha],
  );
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

function sessionContext(): SessionContextViewModel {
  return {
    scope: { kind: 'task', taskCount: 1 },
    specification: {
      status: 'ready',
      value: { id: SPEC, key: 'MSG', title: 'ExampleApp messaging' },
    },
    executionScope: {
      status: 'ready',
      value: {
        kind: 'single-task',
        role: 'Implementer',
        task: { id: TASK, key: 'T-02', title: TASK_TITLE },
      },
    },
    // O3: Planned areas no longer list Files / Changes (the real section replaces it).
    plannedAreas: ['handovers', 'artifacts', 'instructions', 'environment'],
  };
}

function finishedSession(title: string): SessionSnapshot {
  const served = normalRunSnapshot();
  const answer =
    '**Implemented.** Every service now uses transactional messaging: the legacy outbox is gone ' +
    'from Identity, ServiceA and ServiceB, with retries configured per service.';
  const brief = [
    '# Brief: Implementation',
    `Subject: Task t-02 "${TASK_TITLE}". Attempt 2.`,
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
                step: { id: 'implement', title: 'Implementation' },
                attempt: 2,
              },
            }
          : entry,
    ),
    session: {
      ...served.session,
      title,
      agentAttempt: { attemptId: openAttemptId, open: false, input: 'live', messages: [] },
      agentStep: {
        stepId: 'implement',
        stepTitle: 'Implementation',
        attempt: 2,
        taskId: TASK,
        taskTitle: TASK_TITLE,
      },
      stepAttempts: [
        {
          attemptId: openAttemptId,
          stepId: 'implement',
          stepTitle: 'Implementation',
          attempt: 2,
          taskId: TASK,
          finishedTurnId: served.entries.at(-1)!.turnId,
        },
      ],
    },
  };
}

/** The Task's history: this Session's Implementation 2, committed, handed off to Review. */
function sessionHistory(sha: string) {
  const commit = commitFixture(sha);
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
        step: 'implement',
        stepTitle: 'Implementation',
        attempt: 2,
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

function SessionRouter({ sha, children }: { sha: string; children: ReactNode }) {
  const [router] = useState(() => {
    const defaults = createSpecFlowAppServices();
    // Review already runs in its own Session: nothing waits here, so the conversation ends in the
    // attempt's hand-off record (the record the commit line belongs to).
    const finished = JSON.parse(
      JSON.stringify(finishedAttemptProjection()).replaceAll(SESSION_ID, fixtureSessionId),
    ) as WorkflowActionProjection;
    const projection: WorkflowActionProjection = {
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

    return createSpecFlowRouter(
      createMemoryHistory({ initialEntries: [`/sessions/${fixtureSessionId}`] }),
      createSpecFlowAppServices({
        specificationApi: {
          getSpecificationWorkspace: async () => {
            const dto =
              await createWorkspaceIntegrationApi().getSpecificationWorkspace('api-integration');

            return {
              ...dto,
              specification: { ...dto.specification, title: 'ExampleApp messaging' },
            };
          },
        },
        taskAuthoringApi: {
          ...defaults.taskAuthoringApi,
          taskActions: () => Promise.resolve(projection),
        },
        managedSessionsApi: {
          ...defaults.managedSessionsApi,
          providers: () =>
            Promise.resolve({
              items: [
                {
                  ...providerFixture('claude'),
                  title: 'Claude',
                  models: [{ modelId: 'claude-opus-5-5', title: 'Opus 5.5', efforts: ['high'] }],
                },
              ],
            }),
          providerLimits: () => Promise.resolve({ items: [] }),
        },
        workflowExecutionApi: {
          ...defaults.workflowExecutionApi,
          history: () => Promise.resolve(sessionHistory(sha) as never),
        },
      }),
    );
  });

  return (
    <RouterContextProvider router={router}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>{children}</UiModulesProvider>
    </RouterContextProvider>
  );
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
  const preview = usePreview(sha);
  const [api] = useState(() => transcriptApi(finishedSession(copyTitle(locale))));

  return (
    <MockChangesProvider {...(seed ? { seed } : {})} {...(source ? { source } : {})}>
      <AutopilotScope plan={autopilot}>
        <ChangesEntryPreviewProvider value={preview}>
          <Environment locale={locale}>
            <SessionRouter sha={sha}>
              <ManagedSession
                sessionId={fixtureSessionId}
                owner="changes-viewer-mock"
                api={api}
                sessionContext={sessionContext()}
                workflowSpecification={{ specId: SPEC, collection: 'current' }}
                onOpenSpecification={fn()}
                onOpenDocuments={fn()}
              />
            </SessionRouter>
          </Environment>
        </ChangesEntryPreviewProvider>
      </AutopilotScope>
    </MockChangesProvider>
  );
}

function copyTitle(locale: 'en' | 'pl') {
  return locale === 'pl' ? 'Implementation · próba 2' : 'Implementation · attempt 2';
}

/* ------------------------------------------------------------------------------------------------
 * The Full Task page (`finished-committed`): Task history and Now's Last hand-off.
 * ---------------------------------------------------------------------------------------------- */

export function TaskHost({ locale, autopilot = {}, seed, source }: Omit<HostProps, 'sha'>) {
  const preview = usePreview();

  return (
    <MockChangesProvider {...(seed ? { seed } : {})} {...(source ? { source } : {})}>
      <AutopilotScope plan={autopilot}>
        <ChangesEntryPreviewProvider value={preview}>
          <div className="h-dvh">
            <WorkflowExecutionFixture scenario="finished-committed" locale={locale} />
          </div>
        </ChangesEntryPreviewProvider>
      </AutopilotScope>
    </MockChangesProvider>
  );
}
