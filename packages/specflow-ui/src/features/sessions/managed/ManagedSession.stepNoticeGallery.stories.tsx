import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { AppWorkspace, Typography, WorkspaceHeader } from '@nevo/ui';
import type {
  AgentOption,
  WorkflowActionProjection,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import type { AppLocale } from '../../../i18n';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { createSpecFlowAppServices } from '../../../services';
import type { CheckoutGitApi } from '../../git/read-model';
import { gitDuringOperation } from '../../tasks/execution/ProjectWorkflowExecution.stories-support';
import { SPEC, TASK } from '../../tasks/execution/projections.stories-support';
import {
  agentActor,
  agentAttemptProjection,
  finishedAttemptProjection,
  pinStoryClock,
} from '../../tasks/execution/agent/agentAttempt.stories-support';
import { SESSION_ID, agentOptions } from '../../tasks/execution/agent/agentStart.stories-support';
import {
  RESULT_ARTIFACTS,
  resultAttemptHistory,
  resultTask,
} from '../../tasks/contributions/session-conversation/resultPreview.stories-support';
import type {
  ComposerBusyReason,
  SessionWorkflowNoticeContext,
} from '../extensions/sessionWorkflowNotices';
import {
  SessionWorkflowHistoryEntries,
  SessionWorkflowNotices,
} from './conversation/SessionWorkflowNotices';
import {
  Environment,
  NARROW_VIEWPORT,
  WIDE_VIEWPORT,
} from './managedSession.storyHelpers.stories-support';

/**
 * `SpecFlow/Workflow/Step notice`: every variant of the workflow notice above the agent Session's
 * Composer (workflow-execution.md "Continue from the agent's Session"): once the Session's attempt
 * is over, and (`continue-*`) while it is open here and its agent stopped. Each is on the Composer's
 * notice surface in the Composer's column, after the hand-off record the conversation shows once
 * nothing is left to do here (the same family: one card, the same rows). Every variant is the
 * Task's Implementation (attempt 2) of this Session; each reads its own projection and history.
 */

type HistoryItem = WorkflowHistory['items'][number];
type AttemptItem = Extract<HistoryItem, { kind: 'attempt' }>;

const SHA = '37ca67b0e4d1a9c2f8b3e5d7a6c4b2e1f0d9c8a7';
const OPUS = { provider: 'claude', model: 'claude-opus-5-5', effort: 'high' } as const;

/** Implementation 2 of this Session: Done, handed off to Review; its commit `commit`. */
function implementationDone(commit?: 'committed' | 'pending'): AttemptItem {
  return {
    kind: 'attempt',
    sequence: 2,
    step: 'implement',
    stepTitle: 'Implementation',
    attempt: 2,
    startedAt: '2026-11-14T08:00:00Z',
    endedAt: '2026-11-14T09:10:00Z',
    actor: { ...agentActor, details: { ...agentActor.details, sessionId: SESSION_ID } },
    outcome: { kind: 'transition', transition: 'done', artifacts: [] },
    transitionLabel: 'Done',
    transitionTarget: { kind: 'step', step: 'review', stepTitle: 'Review' },
    ...(commit
      ? {
          agent: {
            attemptId: 'a-implementation-2',
            provider: 'claude',
            sessionId: SESSION_ID,
            turns: 1,
            ended: 'finished' as const,
            events: [],
            work: {
              documents: [],
              mixed: [],
              tasks: [],
              declared: [],
              commit:
                commit === 'committed'
                  ? { state: 'committed' as const, runs: 1, sha: SHA }
                  : { state: 'pending' as const, runs: 1 },
            },
          },
        }
      : {}),
  };
}

const historyOf = (...items: readonly HistoryItem[]): WorkflowHistory => ({
  subject: { kind: 'task', specId: SPEC, taskId: TASK },
  items: [...items].sort((a, b) => b.sequence - a.sequence),
});

/** The finished projection with `agent` as the next step's (Review's) option. */
function nextWith(
  agent: AgentOption,
  base = finishedAttemptProjection(),
): WorkflowActionProjection {
  return base.position.kind === 'ready'
    ? { ...base, position: { ...base.position, next: { ...base.position.next, agent } } }
    : base;
}

/** Review's reviewer, run in a new session only. */
const reviewer = {
  ...agentOptions.fresh,
  launch: { ...OPUS, archetype: 'reviewer' },
} as AgentOption;

/** A step another role may run in a new session or in this one: two starts. */
const twoStarts: AgentOption = {
  kind: 'available',
  launch: { archetype: 'technical-writer', ...OPUS },
  baseline: 'unchecked',
  session: {
    preferred: { kind: 'fresh' },
    canStartFresh: true,
    canReuseCurrent: true,
    reuse: [
      {
        sessionId: SESSION_ID,
        source: 'current',
        origin: {
          step: 'implement',
          stepTitle: 'Implementation',
          attempt: 2,
          at: '2026-12-23T10:00:00.000Z',
        },
        available: true,
        launch: { archetype: 'technical-writer', ...OPUS },
      },
    ],
  },
};

/** Every start in the Specification waits for `reason` (another Task's commit, or a suspension). */
function startHeld(
  reason: 'attempt-commit-pending' | 'attempt-commit-failed' | 'held-suspension',
): WorkflowActionProjection {
  const ready = nextWith(reviewer);
  const unavailable = { reason };

  return {
    ...ready,
    ...(reason !== 'held-suspension'
      ? {
          attemptCommit: {
            reason,
            attemptId: 'a-other',
            subject: { specId: SPEC, taskId: 't-09' },
            step: 'implement',
            attempt: 1,
            stepTitle: 'Implementation',
          },
        }
      : {}),
    actions: {
      ...ready.actions,
      ...(ready.actions.start ? { start: { ...ready.actions.start, unavailable } } : {}),
    },
  };
}

/** The next step and the names around it as long as a configuration may make them. */
function longNames(): WorkflowActionProjection {
  const base = nextWith(reviewer);
  if (base.position.kind !== 'ready' || base.handoff?.kind !== 'transition') {
    return base;
  }

  return {
    ...base,
    handoff: {
      ...base.handoff,
      from: {
        ...base.handoff.from,
        title: 'Implementacja endpointu wymiany tokenów, ciasteczka sesji i dziennika audytu',
      },
      label: 'Gotowe do niezależnego przeglądu bezpieczeństwa i zgodności',
    },
    position: {
      ...base.position,
      next: {
        ...base.position.next,
        step: {
          ...base.position.next.step,
          title: 'Niezależny przegląd bezpieczeństwa i zgodności z kryteriami akceptacji',
        },
      },
    },
  };
}

/** A `fail` result: the record's blocking mark. */
function failed(): WorkflowActionProjection {
  const base = nextWith(reviewer);

  return base.handoff?.kind === 'transition'
    ? {
        ...base,
        handoff: { ...base.handoff, transition: 'blocked', label: 'Blocked', result: 'fail' },
      }
    : base;
}

/**
 * This Session's Implementation (attempt 2) waits for the owner's confirmation; `hold`: the commit
 * of its work runs or failed; `effects`: Confirm also approves drafts and records a decision.
 */
function confirmation(
  hold?: 'attempt-commit-pending' | 'attempt-commit-failed',
  effects = false,
): WorkflowActionProjection {
  const finished = finishedAttemptProjection();
  const waiting = agentAttemptProjection('confirmation').position;
  if (waiting.kind !== 'awaiting-confirmation') {
    return finished;
  }

  const action = {
    step: 'implement',
    attempt: 2,
    ...(hold ? { unavailable: { reason: hold } } : {}),
  };

  return {
    ...finished,
    position: {
      ...waiting,
      step: { ...waiting.step, id: 'implement', title: 'Implementation' },
      attempt: { ...waiting.attempt, number: 2, actor: agentActor },
      proposal: {
        ...waiting.proposal,
        transition: {
          ...waiting.proposal.transition,
          id: 'done',
          label: 'Done',
          target: { kind: 'step', step: 'review' },
          targetTitle: 'Review',
        },
        artifacts: [...RESULT_ARTIFACTS],
      },
      confirms: effects
        ? {
            approvesDrafts: ['t-05', 't-06', 't-07'],
            taskDecisions: [{ taskId: 't-02', status: 'on-hold' as const }],
          }
        : {},
    },
    actions: { confirm: action, reject: action },
  };
}

interface Variant {
  readonly id: string;
  readonly name: string;
  readonly projection: WorkflowActionProjection;
  readonly history: WorkflowHistory;
  readonly canManage?: boolean;
  /** `record`: the hand-off record in the conversation (nothing left to do here). */
  readonly place?: 'notice' | 'record';
  /** The Composer's state beside a Continue notice (an open attempt whose agent stopped here). */
  readonly composer?: {
    readonly messageContinuesAttempt?: boolean;
    readonly busy?: ComposerBusyReason;
  };
  /** The Git state of the checkout (none by default). */
  readonly git?: CheckoutGitApi;
}

const committed = historyOf(implementationDone('committed'));

const variants: readonly Variant[] = [
  {
    id: 'record',
    name: 'Hand-off record in the conversation (for comparison: a viewer, nothing to start here)',
    projection: nextWith(reviewer),
    history: committed,
    canManage: false,
    place: 'record',
  },
  {
    id: 'next',
    name: 'Next step: one start',
    projection: nextWith(reviewer),
    history: committed,
  },
  {
    id: 'next-two',
    name: 'Next step: two starts (new session, continue here)',
    projection: nextWith(twoStarts),
    history: committed,
  },
  {
    id: 'next-no-commit',
    name: 'Next step: no commit of its own (Git off)',
    projection: nextWith(reviewer),
    history: historyOf(implementationDone()),
  },
  {
    id: 'next-fail',
    name: 'Next step after a fail result',
    projection: failed(),
    history: committed,
  },
  {
    id: 'held-pending',
    name: 'Next step held: another agent’s work is being saved',
    projection: startHeld('attempt-commit-pending'),
    history: committed,
  },
  {
    id: 'held-failed',
    name: 'Next step held: another agent’s work was not saved',
    projection: startHeld('attempt-commit-failed'),
    history: committed,
  },
  {
    id: 'held-suspension',
    name: 'Next step held: a suspension waits for the owner',
    projection: startHeld('held-suspension'),
    history: committed,
  },
  {
    id: 'long-names',
    name: 'Next step: long configured names',
    projection: longNames(),
    history: committed,
  },
  {
    id: 'saving',
    name: 'The agent finished: its work is being saved',
    projection: finishedAttemptProjection({ reason: 'attempt-commit-pending' }),
    history: historyOf(implementationDone('pending')),
  },
  {
    id: 'saving-git-operation',
    name: 'The agent finished: its commit waits for a Git operation',
    projection: finishedAttemptProjection({ reason: 'attempt-commit-pending' }),
    history: historyOf(implementationDone('pending')),
    git: gitDuringOperation('merge'),
  },
  {
    id: 'save-failed',
    name: 'The agent finished: its work was not saved',
    projection: finishedAttemptProjection({
      reason: 'attempt-commit-failed',
      code: 'GIT_COMMIT_FAILED',
    }),
    history: historyOf(implementationDone('pending')),
  },
  {
    id: 'confirm',
    name: 'Result to confirm',
    projection: confirmation(),
    history: resultAttemptHistory(),
  },
  {
    id: 'confirm-effects',
    name: 'Result to confirm: Confirm does more',
    projection: confirmation(undefined, true),
    history: resultAttemptHistory(),
  },
  {
    id: 'confirm-saving',
    name: 'Result to confirm: its work is being saved',
    projection: confirmation('attempt-commit-pending'),
    history: historyOf(implementationDone('pending')),
  },
  {
    id: 'confirm-save-failed',
    name: 'Result to confirm: its work was not saved',
    projection: confirmation('attempt-commit-failed'),
    history: historyOf(implementationDone('pending')),
  },
  {
    id: 'confirm-viewer',
    name: 'Result to confirm, as a viewer',
    projection: confirmation(),
    history: resultAttemptHistory(),
    canManage: false,
  },
  // The Continue notice: the attempt is still open here and its agent stopped.
  {
    id: 'continue-stopped',
    name: 'Agent stopped: Resume agent, or a message',
    projection: agentAttemptProjection('stopped'),
    history: committed,
    composer: { messageContinuesAttempt: true },
  },
  {
    id: 'continue-git-operation',
    name: 'Agent stopped: Resume waits for a Git operation',
    projection: agentAttemptProjection('stopped'),
    history: committed,
    git: gitDuringOperation('merge'),
  },
  {
    id: 'continue-limit',
    name: 'Agent stopped at the provider’s usage limit',
    projection: agentAttemptProjection('stopped-limit'),
    history: committed,
    composer: { messageContinuesAttempt: true },
  },
  {
    id: 'continue-composer-waiting',
    name: 'Agent stopped: Resume waits for the Composer’s kept message',
    projection: agentAttemptProjection('stopped'),
    history: committed,
    composer: { messageContinuesAttempt: true, busy: 'pending-message' },
  },
  {
    id: 'continue-missing',
    name: 'Agent never started: Retry start',
    projection: agentAttemptProjection('session-missing'),
    history: committed,
  },
  {
    id: 'continue-result-refused',
    name: 'Agent stopped: its result was not accepted',
    projection: agentAttemptProjection('refused'),
    history: committed,
    composer: { messageContinuesAttempt: true },
  },
  {
    id: 'continue-resume-refused',
    name: 'Provider refused to resume: Switch agent… leads',
    projection: agentAttemptProjection('resume-refused'),
    history: committed,
  },
  {
    id: 'continue-resume-refused-no-switch',
    name: 'Provider refused to resume, Switch agent… cannot run: Resume agent leads',
    projection: agentAttemptProjection('resume-refused-no-switch'),
    history: committed,
  },
  {
    id: 'continue-blocked',
    name: 'The agent cannot resume: files changed since it stopped',
    projection: agentAttemptProjection('continue-refused'),
    history: committed,
  },
  {
    id: 'continue-session-gone',
    name: 'The agent cannot resume: its session no longer exists',
    projection: agentAttemptProjection('session-gone'),
    history: committed,
  },
  {
    id: 'continue-suspension',
    name: 'The agent proposes to suspend the step',
    projection: agentAttemptProjection('suspension-held'),
    history: committed,
  },
  {
    id: 'continue-viewer',
    name: 'Agent stopped, as a viewer',
    projection: agentAttemptProjection('stopped'),
    history: committed,
    canManage: false,
  },
];

/** One variant: its own query cache and services (each reads the same Task's projection). */
function VariantFrame({ variant }: { readonly variant: Variant }) {
  const { projection, history } = variant;
  const [query] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  const [router] = useState(() => {
    const defaults = createSpecFlowAppServices();

    return createSpecFlowRouter(
      createMemoryHistory({ initialEntries: [`/sessions/${SESSION_ID}`] }),
      createSpecFlowAppServices({
        // The project Runtime: the Changes viewer is offered (View changes).
        runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' as const }) },
        taskAuthoringApi: {
          ...defaults.taskAuthoringApi,
          taskActions: () => Promise.resolve(galleryProjection(variant.id, projection)),
        },
        taskApi: { ...defaults.taskApi, getTask: () => Promise.resolve(resultTask()) },
        workflowExecutionApi: {
          ...defaults.workflowExecutionApi,
          history: () => Promise.resolve(history),
        },
        ...(variant.git ? { checkoutGitApi: variant.git } : {}),
      }),
    );
  });
  const context: SessionWorkflowNoticeContext = {
    sessionId: SESSION_ID,
    specId: SPEC,
    collection: 'current',
    step: { stepId: 'implement', title: 'Implementation', attempt: 2, taskId: TASK },
    attempts: [
      {
        attemptId: 'a-implementation-2',
        stepId: 'implement',
        // The region's name: each notice of the gallery is told apart (a Session has one).
        stepTitle: variant.place === 'record' ? 'Implementation' : `Implementation (${variant.id})`,
        attempt: 2,
        taskId: TASK,
        finishedTurnId: 'turn-2',
      },
    ],
    refreshAttempts: () => Promise.resolve(),
    messageContinuesAttempt: variant.composer?.messageContinuesAttempt ?? false,
    composerBusy: variant.composer?.busy !== undefined,
    ...(variant.composer?.busy ? { composerBusyReason: variant.composer.busy } : {}),
    canManage: variant.canManage ?? true,
    holdComposer: () => () => undefined,
    blockComposer: () => () => undefined,
    expectAnswer: () => () => undefined,
    dismissMessageRefusal: () => undefined,
  };

  return (
    <QueryClientProvider client={query}>
      <RouterContextProvider router={router}>
        <UiModulesProvider modules={builtInUiModuleRegistry}>
          {variant.place === 'record' ? (
            <SessionWorkflowHistoryEntries {...context} attemptId="a-implementation-2" />
          ) : (
            <SessionWorkflowNotices {...context} />
          )}
        </UiModulesProvider>
      </RouterContextProvider>
    </QueryClientProvider>
  );
}

/**
 * The Continue notice is named by the step the projection says is active: each Continue variant of
 * the gallery gets its own name, as the outcome variants do through their attempt (a Session has one).
 */
function galleryProjection(
  id: string,
  projection: WorkflowActionProjection,
): WorkflowActionProjection {
  const { position } = projection;
  if (!id.startsWith('continue-') || position.kind !== 'active') {
    return projection;
  }

  return {
    ...projection,
    position: { ...position, step: { ...position.step, title: `Implementation (${id})` } },
  };
}

function Gallery() {
  return (
    <AppWorkspace split="dynamic">
      <AppWorkspace.Primary header={<WorkspaceHeader title="Step notice" />}>
        <div className="mx-auto grid w-full max-w-content-standard gap-5 px-5 py-5">
          {variants.map((variant) => (
            <div key={variant.id} className="grid gap-1.5" data-notice-variant={variant.id}>
              <Typography as="h2" variant="label-sm" className="text-content-muted">
                {variant.name}
              </Typography>
              <VariantFrame variant={variant} />
            </div>
          ))}
        </div>
      </AppWorkspace.Primary>
    </AppWorkspace>
  );
}

interface StoryArgs {
  readonly locale: AppLocale;
}

const meta = {
  title: 'SpecFlow/Workflow/Step notice',
  component: Gallery,
  render: (_args: StoryArgs) => <Gallery />,
  parameters: { layout: 'fullscreen' },
  // The usage limit's reset reads the same in every run.
  beforeEach: pinStoryClock,
  decorators: [
    (Story, { args }) => (
      <Environment locale={args.locale}>
        <Story />
      </Environment>
    ),
  ],
  args: { locale: 'en' },
} satisfies Meta<StoryArgs>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Every variant at 1440, in English, after the hand-off record. */
export const AllVariants: Story = {
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const of = (id: string) =>
      within(canvasElement.querySelector<HTMLElement>(`[data-notice-variant="${id}"]`)!);
    await expect(await of('next').findByRole('button', { name: 'Run with agent…' })).toBeVisible();
    await expect(await of('confirm').findByRole('button', { name: 'Confirm' })).toBeVisible();
  },
};

/** Every variant at 412, in Polish. */
export const AllVariantsPhone: Story = {
  args: { locale: 'pl' },
  globals: NARROW_VIEWPORT,
};
