import { useMemo } from 'react';
import { waitFor } from 'storybook/test';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { HttpClientError } from '@nevo/http-client';
import type { CloseMerge, RepositoryBlocker, WorktreeFiles } from '@nevo/specflow-contracts/specs';
import type { GitOperationKind, UncommittedAttempt } from '@nevo/specflow-contracts/documents';
import type { WorkspaceList } from '@nevo/specflow-contracts/workspaces';
import type { ProviderLimits, SessionListItem } from '@nevo/specflow-contracts/sessions';
import type { SpecificationWorkspaceResponse } from '@nevo/specflow-contracts/specs/workspace';
import type {
  SecuredWork,
  WorkSecureOption,
  WorkflowActionProjection,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import { ApiError } from '../../../api';
import { createFixtureSpecsOverviewApi } from '../../../../test-support/specs/overview/api';
import { createAuthStore } from '../../../auth/store';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices, type SpecFlowServicesOptions } from '../../../services';
import type { CheckoutGitApi } from '../../git/read-model';
import { fakeBranchRemoteApi } from '../../git/remote/remote.stories-support';
import { createTaskDetailFixture } from '../detail/taskDetail.test-support';
import {
  authoringApi,
  taskDocumentApi,
  taskResponse,
  workspaceResponse,
} from '../pages/ProjectTaskAuthoring.stories-support';
import { managedProviders } from '../../sessions/start/catalogue/providerDescriptors.stories-support';
import type { WorkflowExecutionApi } from './api';
import {
  askingWorktree,
  branchBlockers,
  keepOnlyWorktree,
  longWorktree,
  quietWorktree,
  scratchWorktree,
} from './specification/close/close.stories-support';
import {
  AGENT_FILES,
  ATTEMPT_ID,
  STORY_SHA,
  PLAN_SESSION_ID,
  PLAN_SESSION_TITLE,
  agentAttemptProjection,
  confirmationAttemptHistory,
  confirmationWithCommit,
  finishedAttemptHistory,
  finishedAttemptProjection,
  NEVO_2_SESSIONS,
  nevo2AttemptsHistory,
  specificationAttemptsHistory,
  takenOverAttemptHistory,
  type AttemptCase,
  type ConfirmationCommit,
} from './agent/agentAttempt.stories-support';
import {
  HOLDER_SESSION_ID,
  HOLDER_SESSION_TITLE,
  HOLDER_TASK,
  SESSION_ID,
  SESSION_TITLE,
  agentOptions,
  ownerWorkOption,
  stepOfAgentCase,
  type AgentCase,
} from './agent/agentStart.stories-support';
import {
  SPEC,
  TASK,
  closeBlockers,
  dominik,
  specificationWorkflowProjection,
  taskResourceFor,
  taskWorkflowProjection,
  type SpecificationWorkflowScenario,
  type TaskWorkflowScenario,
} from './projections.stories-support';

/*
 * Manual workflow execution of a project Runtime in the routed application (shell, navigation,
 * Specification Overview and Full Task routes); only the Runtime ports are fakes. Some fakes keep
 * state so a story can walk a refusal or a round trip (a workflow that changes during the first
 * start; a gate met after its document was created).
 */

/**
 * The Close dialog of a completed Specification, one per outcome of its check: the preview never
 * answers (`checking`), waits for document commits, fails, names repository preconditions, or plans
 * a Close that merges, has nothing to merge, archives in the main folder or without Git; `closing`
 * plans one whose Close never answers.
 */
export type CloseStoryScenario =
  | 'close-checking'
  | 'close-commit-pending'
  | 'close-commit-failed'
  | 'close-check-failed'
  /** The agents' discarded work cannot be read: Close cannot name what it deletes (ADR 0037). */
  | 'close-discarded-unreadable'
  | 'close-engine-uncommitted'
  | 'close-repository'
  | 'close-repository-no-workspaces'
  | 'close-repository-target'
  | 'close-repository-other-branches'
  | 'close-repository-no-branches'
  | 'close-agent-commit'
  | 'close-agent-commit-repository'
  | 'close-files'
  | 'close-files-long'
  | 'close-keep-only'
  | 'close-scratch'
  | 'close-repository-branch'
  | 'close-integrates'
  | 'close-nothing-to-merge'
  | 'close-primary'
  | 'close-git-off'
  | 'close-closing';

/**
 * Implementation ready to start on the Task page, one per case of Run with agent
 * (`agent/agentStart.stories-support`); `agent-refused` is the fresh case whose start the Runtime
 * refuses because the checkout is dirty.
 */
export type AgentStoryScenario = `agent-${AgentCase}` | 'agent-refused';

/**
 * The step run by an agent in each state its Now block explains (`agent/agentAttempt.stories-support`);
 * `attempt-confirmation` is the Specification Overview whose Breakdown result waits for the owner.
 */
export type AttemptStoryScenario = `attempt-${AttemptCase}`;

/** Review ready after an agent finished Implementation: its commit made, or failed (Retry commit). */
export type FinishedStoryScenario =
  'finished-committed' | 'finished-commit-failed' | 'finished-commit-pending';

/**
 * The owner's own rework attempt of Implementation, which they hand to the agent: the agent can run
 * (`hand-fresh`), or the owner's changes are not committed (`hand-owner-work`).
 */
export type HandStoryScenario = 'hand-fresh' | 'hand-owner-work';

/**
 * The Task whose Implementation the owner took over from the agent, with its history; the
 * Specification whose Activity history lists its agent's attempts, one per way an attempt ends.
 */
export type HistoryStoryScenario =
  'history-taken-over' | 'history-specification' | 'history-nevo-2' | 'history-model-used';

/** Another subject's agent holds the project: its outcome is unknown (Overview), or it works (Task). */
export type HoldStoryScenario = 'hold-outcome-unknown' | 'hold-working';

export type WorkflowStoryScenario =
  | HandStoryScenario
  | HistoryStoryScenario
  | HoldStoryScenario
  | FinishedStoryScenario
  | AttemptStoryScenario
  | TaskWorkflowScenario
  | AgentStoryScenario
  | 'start-drift'
  | 'spike-gate-round-trip'
  /** The owner interrupted attempt 2 (Switch agent…, ADR 0036): its work in progress committed. */
  | 'interrupted-committed'
  | 'interrupted-commit-failed'
  | SpecificationWorkflowScenario
  | CloseStoryScenario;

const closeScenarios: readonly string[] = [
  'close-checking',
  'close-commit-pending',
  'close-commit-failed',
  'close-check-failed',
  'close-discarded-unreadable',
  'close-engine-uncommitted',
  'close-repository',
  'close-repository-no-workspaces',
  'close-repository-target',
  'close-repository-other-branches',
  'close-repository-no-branches',
  'close-agent-commit',
  'close-agent-commit-repository',
  'close-files',
  'close-files-long',
  'close-keep-only',
  'close-scratch',
  'close-repository-branch',
  'close-integrates',
  'close-nothing-to-merge',
  'close-primary',
  'close-git-off',
  'close-closing',
];
/** Those over nevo-2's history. */
const nevo2Scenarios: readonly string[] = ['history-nevo-2', 'history-model-used'];

const specScenarios: readonly string[] = [
  'attempt-confirmation',
  'history-specification',
  'history-nevo-2',
  'history-model-used',
  'hold-outcome-unknown',
  'waiting',
  'close-blocked',
  'abandoned',
  'completed',
  'tasks-open',
  ...closeScenarios,
];

const SOURCE = 'nevo-1/single-sign-on';
/** The registered workspaces the repository stories name: the Specification's worktree, the main folder. */
const SPEC_WORKSPACE = '7b1e2c3d-4f5a-4b6c-8d7e-9f0a1b2c3d4e';
const PRIMARY_WORKSPACE = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';

/** `GET /api/workspaces`: where the repository stories' checkouts are. */
const storyWorkspaces: WorkspaceList = {
  projectFolderId: PRIMARY_WORKSPACE,
  workspaces: [
    {
      workspaceId: PRIMARY_WORKSPACE,
      kind: 'primary',
      name: 'acme-portal',
      path: 'D:\\repos\\acme-portal',
      available: true,
      isRuntimeWorkspace: true,
      specifications: [],
    },
    {
      workspaceId: SPEC_WORKSPACE,
      kind: 'linked',
      name: 'nevo-1',
      path: 'D:\\repos\\acme-portal\\.nevo\\worktrees\\nevo-1',
      available: true,
      isRuntimeWorkspace: false,
      specifications: [{ specId: SPEC, title: 'Single sign-on' }],
    },
  ],
};

const noBranch: Extract<RepositoryBlocker, { kind: 'integration-target-missing' }> = {
  kind: 'integration-target-missing',
  sourceCheckout: 'linked',
  candidates: [],
  otherBranches: [],
  otherBranchCount: 0,
};

/** The repository preconditions of each repository story. */
function repositoryBlockersOf(scenario: WorkflowStoryScenario): readonly RepositoryBlocker[] {
  switch (scenario) {
    // Eight files in the main folder the Specification merges into: five named, "and 3 more".
    case 'close-repository-target':
      return [
        {
          kind: 'uncommitted-changes',
          checkout: 'integration-target',
          workspaceId: PRIMARY_WORKSPACE,
          paths: [
            'package.json',
            'pnpm-lock.yaml',
            'src/app/routes.tsx',
            'src/app/session/cookie.ts',
            'src/app/session/refresh.ts',
            'src/app/session/refresh.test.ts',
            'docs/notes.md',
          ].map((path) => ({ path, scope: 'other' as const })),
          count: 8,
          specificationCount: 0,
        },
      ];
    // No candidate: only the other local branches, three of 240 listed.
    case 'close-repository-other-branches':
      return [
        {
          ...noBranch,
          otherBranches: ['develop', 'release/2026.10', 'release/2026.11'],
          otherBranchCount: 240,
        },
      ];
    case 'close-repository-no-branches':
      return [noBranch];
    case 'close-repository-branch':
      return branchBlockers;
    default:
      return storyRepositoryBlockers;
  }
}

/** The Session of the attempt whose agent's status is unknown: its Now opens it. */
const attemptSession: SessionListItem = {
  sessionId: SESSION_ID,
  title: SESSION_TITLE,
  providerId: 'claude',
  providerTitle: 'Claude',
  modelId: 'claude-sonnet-5',
  modelTitle: 'Sonnet 5',
  readiness: 'ready',
  createdAt: '2026-11-13T10:00:00.000Z',
  updatedAt: '2026-11-13T10:00:00.000Z',
  lastActivityAt: '2026-11-13T10:00:00.000Z',
  association: { kind: 'specification', specId: SPEC, taskIds: [TASK] },
  agentStep: { stepId: 'implement', stepTitle: 'Implementation', attempt: 2, taskId: TASK },
};

/** Implementation of t-04: the agent finished, but Git refused its commit (five files). */
const storyFailedAttempt: UncommittedAttempt = {
  attemptId: ATTEMPT_ID,
  specId: SPEC,
  taskId: 't-04',
  step: 'implement',
  attempt: 2,
  stepTitle: 'Implementation',
  code: 'COMMIT_BLOCKED',
  count: 7,
  paths: [
    'specs/active/single-sign-on/tasks/t-04/task.md',
    'specs/active/single-sign-on/tasks/t-04/screens.md',
    'src/auth/refresh.ts',
    'src/auth/state.ts',
    'src/auth/refresh.test.ts',
    'src/auth/session.ts',
    'src/auth/cookie.ts',
  ],
};

/** The repository preconditions of the `close-repository` story: three files and no branch. */
export const storyRepositoryBlockers: readonly RepositoryBlocker[] = [
  {
    kind: 'uncommitted-changes',
    checkout: 'specification',
    workspaceId: SPEC_WORKSPACE,
    paths: [
      { path: 'specs/active/single-sign-on/overview.md', scope: 'specification' },
      { path: 'specs/active/single-sign-on/behaviour.md', scope: 'specification' },
      { path: 'scratch-notes.txt', scope: 'other' },
    ],
    count: 3,
    specificationCount: 2,
  },
  {
    kind: 'integration-target-missing',
    sourceCheckout: 'linked',
    candidates: [
      { branch: 'release/2026.11', facts: ['remote-default', 'started-from'], remote: 'origin' },
      { branch: 'develop', facts: ['primary-checkout'] },
    ],
    otherBranches: ['experiment/oidc-spike', 'hotfix/login-timeout', 'main'],
    otherBranchCount: 3,
  },
];

function mergeOf(scenario: WorkflowStoryScenario): CloseMerge {
  switch (scenario) {
    case 'close-nothing-to-merge':
      return {
        status: 'integrates',
        sourceBranch: SOURCE,
        targetBranch: 'release/2026.11',
        commitsAhead: 0,
      };
    case 'close-primary':
      return { status: 'not-integrated', reason: 'primary-checkout', sourceBranch: 'develop' };
    case 'close-git-off':
      return { status: 'not-integrated', reason: 'git-off', checkout: 'linked' };
    default:
      return {
        status: 'integrates',
        sourceBranch: SOURCE,
        targetBranch: 'release/2026.11',
        commitsAhead: 4,
      };
  }
}

/** The files of the worktree the Close removes; none where it removes no worktree. */
function worktreeOf(scenario: WorkflowStoryScenario): WorktreeFiles | undefined {
  switch (scenario) {
    case 'close-files':
      return askingWorktree;
    case 'close-files-long':
      return longWorktree;
    case 'close-keep-only':
      return keepOnlyWorktree;
    case 'close-scratch':
      return scratchWorktree;
    case 'close-primary':
    case 'close-git-off':
      return undefined;
    default:
      return quietWorktree;
  }
}

/** The Close preview each Specification story answers with. */
function closePreviewOf(scenario: WorkflowStoryScenario) {
  switch (scenario) {
    case 'close-checking':
      return never();
    case 'close-commit-pending':
      return Promise.reject(
        refusal('DOCUMENT_COMMITS_PENDING', { details: { cause: 'commit-pending' } }),
      );
    // Document commits of the checkout failed (#356): two of this Specification and one of another
    // are resolved in their Documents, a manual commit with the CLI.
    case 'close-commit-failed':
      return Promise.reject(
        refusal('DOCUMENT_COMMITS_PENDING', {
          details: {
            cause: 'commit-failed',
            operations: [
              { operationId: '3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f', kind: 'manual-commit' },
              {
                operationId: '0f9e8d7c-6b5a-4f3e-8d2c-1b0a9f8e7d6c',
                kind: 'document-change',
                specId: SPEC,
              },
              {
                operationId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
                kind: 'document-change',
                specId: SPEC,
              },
              {
                operationId: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
                kind: 'document-change',
                specId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
                title: 'Passkeys spike',
              },
            ],
            operationCount: 6,
          },
        }),
      );
    case 'close-check-failed':
      return Promise.reject(refusal('GIT_UNAVAILABLE'));
    case 'close-discarded-unreadable':
      return Promise.reject(refusal('CLOSE_SECURED_WORK_UNREADABLE'));
    // Another Specification's Task and step changes, left uncommitted with automatic commits off.
    case 'close-engine-uncommitted':
      return Promise.reject(
        refusal('DOCUMENT_COMMITS_PENDING', {
          details: {
            cause: 'commit-uncommitted',
            uncommitted: {
              reasons: ['auto-commit-off'],
              policy: { documents: 'manual', source: 'default' },
              owners: [
                {
                  kind: 'specification',
                  specId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
                  title: 'Passkeys spike',
                  workflowState: 11,
                  documents: 0,
                  stepInProgress: true,
                  count: 11,
                  paths: [
                    'specs/active/passkeys-spike/.execution/specification.yaml',
                    'specs/active/passkeys-spike/.execution/tasks/oidc-callback.yaml',
                    'specs/active/passkeys-spike/tasks/index.yaml',
                    'specs/active/passkeys-spike/tasks/oidc-callback/task.md',
                    'specs/active/passkeys-spike/tasks/oidc-callback/task.yaml',
                    'specs/active/passkeys-spike/tasks/sign-in-screen/task.md',
                    'specs/active/passkeys-spike/tasks/sign-in-screen/task.yaml',
                    'specs/active/passkeys-spike/tasks/session-refresh/task.md',
                  ],
                },
              ],
              unreadable: 0,
            },
          },
        }),
      );
    // Agent work whose commit failed, with another specification's files that wait too.
    case 'close-agent-commit':
      return Promise.reject(
        refusal('DOCUMENT_COMMITS_PENDING', {
          details: {
            cause: 'commit-uncommitted',
            uncommitted: {
              reasons: ['auto-commit-off'],
              policy: { documents: 'manual', source: 'default' },
              owners: [
                {
                  kind: 'specification',
                  specId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
                  title: 'Passkeys spike',
                  workflowState: 3,
                  documents: 0,
                  stepInProgress: true,
                  count: 3,
                  paths: [
                    'specs/active/passkeys-spike/tasks/index.yaml',
                    'specs/active/passkeys-spike/tasks/oidc-callback/task.md',
                    'specs/active/passkeys-spike/tasks/oidc-callback/task.yaml',
                  ],
                },
              ],
              attempts: [storyFailedAttempt],
              unreadable: 0,
            },
          },
        }),
      );
    case 'close-agent-commit-repository':
      return Promise.reject(
        refusal('CLOSE_PREFLIGHT', {
          repository: [
            {
              kind: 'uncommitted-changes',
              checkout: 'specification',
              workspaceId: SPEC_WORKSPACE,
              paths: [
                { path: 'scratch-notes.txt', scope: 'other' },
                { path: 'package.json', scope: 'other' },
              ],
              count: 2,
              specificationCount: 0,
              attempts: [storyFailedAttempt],
            },
          ],
        }),
      );
    case 'close-repository':
    case 'close-repository-no-workspaces':
    case 'close-repository-target':
    case 'close-repository-other-branches':
    case 'close-repository-no-branches':
    case 'close-repository-branch':
      return Promise.reject(
        refusal('CLOSE_PREFLIGHT', { repository: repositoryBlockersOf(scenario) }),
      );
    case 'abandoned':
    case 'completed':
    case 'close-files':
    case 'close-files-long':
    case 'close-keep-only':
    case 'close-scratch':
    case 'close-integrates':
    case 'close-nothing-to-merge':
    case 'close-primary':
    case 'close-git-off':
    case 'close-closing':
      return Promise.resolve({
        operationId: '6f1c1f43-6c4e-4c5c-9f60-1d3f3a9a1b20',
        merge: mergeOf(scenario),
        ...(worktreeOf(scenario) ? { worktree: worktreeOf(scenario) } : {}),
      });
    default:
      return Promise.reject(refusal('CLOSE_BLOCKED', { blockers: closeBlockers }));
  }
}

/** The projection scenario behind a Specification story. */
function specificationScenario(scenario: WorkflowStoryScenario): SpecificationWorkflowScenario {
  return scenario === 'attempt-confirmation' ||
    scenario === 'hold-outcome-unknown' ||
    scenario === 'history-specification' ||
    nevo2Scenarios.includes(scenario)
    ? 'waiting'
    : closeScenarios.includes(scenario)
      ? 'completed'
      : specScenarios.includes(scenario)
        ? (scenario as SpecificationWorkflowScenario)
        : 'waiting';
}

/**
 * The screen's Now block once it renders. A Task's compact NOW is named by its step
 * ("Implementation"), a Specification's by "Now" or its phase, so plays find it by its slot.
 */
export function findNowBlock(canvasElement: HTMLElement): Promise<HTMLElement> {
  return waitFor(
    () => {
      const now = canvasElement.querySelector<HTMLElement>('[data-workflow-now]');
      if (!now) {
        throw new Error('The Now block has not rendered yet');
      }

      return now;
    },
    { timeout: 10000 },
  );
}

export function refusal(code: string, data: Record<string, unknown> = {}) {
  return new ApiError({
    kind: 'conflict',
    operation: 'workflow',
    outcome: 'not-applied',
    retryable: false,
    status: 409,
    code,
    cause: new HttpClientError('refused', {
      kind: 'http',
      status: 409,
      data: { error: code, code, message: 'display only', ...data },
    }),
  });
}

const never = () => new Promise<never>(() => undefined);

/** The Tasks page read, as far as the blocked Close story uses it: the held Task's reason. */
/**
 * The blocked Specification's held Task (t-03) as the Tasks list delivers it, with its hold reason:
 * the same row the workspace lists, so every section reading the list renders it.
 */
async function heldTaskList(specId: string) {
  const workspace = await specificationWorkspace('close-blocked');
  const tasks = workspace.sections.tasks;
  const held =
    tasks.state === 'available'
      ? tasks.data.groups.flatMap((group) => group.tasks).find((task) => task.id === 't-03')
      : undefined;

  return {
    specId,
    groups: [
      {
        id: 'held',
        name: 'On hold or cancelled',
        summary: 'compact' as const,
        collapsed: true,
        tasks: held
          ? [
              {
                ...listEntryOf(held),
                holdReason: 'Waiting for the identity provider sandbox account from IT.',
              },
            ]
          : [],
      },
    ],
    progress: { completed: 0, total: 0, cancelled: 0, ended: 0, onHold: 0 },
    attention: [],
  };
}

/** The projection of a subject while the agent of another subject (t-07) holds its checkout. */
function withHold(
  base: WorkflowActionProjection,
  kind: 'agent-working' | 'agent-outcome-unknown',
): WorkflowActionProjection {
  return {
    ...base,
    checkoutHold: {
      kind,
      subject: { specId: SPEC, ...HOLDER_TASK },
      sessionId: HOLDER_SESSION_ID,
    },
  };
}

/** Implementation after the owner took it over: the owner's attempt 3 (the agent's was 2). */
function ownerAttempt3(base: WorkflowActionProjection): WorkflowActionProjection {
  if (base.position.kind !== 'active') {
    return base;
  }

  return {
    ...base,
    position: {
      ...base.position,
      attempt: {
        ...base.position.attempt,
        number: 3,
        startedAt: '2026-11-13T12:15:00Z',
        takenOverFrom: { attempt: 2 },
      },
    },
    actions: {
      ...base.actions,
      ...(base.actions.finish ? { finish: { ...base.actions.finish, attempt: 3 } } : {}),
    },
  };
}

/** The agent case of an agent story, and what the projection (which reads no Git) says of it. */
function agentCaseOf(scenario: WorkflowStoryScenario): AgentCase | undefined {
  if (scenario === 'agent-refused') {
    return 'fresh';
  }

  return scenario.startsWith('agent-') ? (scenario.slice('agent-'.length) as AgentCase) : undefined;
}

/**
 * The workflow history as far as a subject's Last hand-off reads it: the attempt (or return) that
 * made it, with its feedback.
 */
function handoffHistory(projection: WorkflowActionProjection): WorkflowHistory {
  const handoff = projection.handoff;
  const subject = projection.subject;
  const items: WorkflowHistory['items'] =
    handoff?.kind === 'transition'
      ? [
          {
            kind: 'attempt',
            sequence: 1,
            step: handoff.from.step,
            stepTitle: handoff.from.title,
            attempt: handoff.from.attempt,
            startedAt: handoff.from.at ?? '2026-11-13T11:00:00Z',
            ...(handoff.from.at ? { endedAt: handoff.from.at } : {}),
            ...(handoff.from.actor ? { actor: handoff.from.actor } : {}),
            outcome: {
              kind: 'transition',
              transition: handoff.transition,
              ...(handoff.result ? { result: handoff.result } : {}),
              ...(handoff.feedback ? { feedback: handoff.feedback } : {}),
              artifacts: handoff.artifacts,
            },
            ...(handoff.label ? { transitionLabel: handoff.label } : {}),
            ...(handoff.verdict ? { transitionVerdict: handoff.verdict } : {}),
          },
        ]
      : handoff?.kind === 'return'
        ? [
            {
              kind: 'return',
              sequence: 1,
              at: handoff.at,
              to: 'implement',
              ...(handoff.feedback ? { feedback: handoff.feedback } : {}),
            },
          ]
        : [];
  // Then the attempt the run is at (repeats of its step before it), so the path ends where it is.
  const { position } = projection;
  const at =
    position.kind === 'active' || position.kind === 'awaiting-confirmation' ? position : undefined;
  const earlier: WorkflowHistory['items'] = at
    ? Array.from({ length: at.attempt.number - 1 }, (_, index) => ({
        kind: 'attempt' as const,
        sequence: 0,
        step: at.step.id,
        stepTitle: at.step.title,
        attempt: index + 1,
        startedAt: '2026-11-12T09:00:00Z',
        endedAt: '2026-11-12T12:00:00Z',
      }))
    : [];
  const current: WorkflowHistory['items'] = at
    ? [
        {
          kind: 'attempt',
          sequence: 0,
          step: at.step.id,
          stepTitle: at.step.title,
          attempt: at.attempt.number,
          startedAt: at.attempt.startedAt,
          ...(at.attempt.actor ? { actor: at.attempt.actor } : {}),
        },
      ]
    : [];
  // Oldest first in sequence; the read answers newest first.
  const ordered = [...earlier, ...items, ...current].map((item, index) => ({
    ...item,
    sequence: index + 1,
  }));

  return { subject, items: ordered.reverse() };
}

/** The projection reads no Git: a dirty checkout shows only in the check and the refused start. */
const projectedAgent = (agentCase: AgentCase) =>
  agentOptions[agentCase === 'dirty' || agentCase === 'dirty-taken-over' ? 'fresh' : agentCase];

/** What a stopped attempt's Switch agent… commits as work in progress (the check's paths). */
const INTERRUPT_PATHS = [
  'specs/active/single-sign-on/tasks/t-04/screens.md',
  'specs/active/single-sign-on/tasks/t-04/task.md',
  ...AGENT_FILES,
].sort();

/** The Task ready to continue after the owner interrupted attempt 2 (ADR 0036). */
function interruptedProjection(
  projection: WorkflowActionProjection,
  failed = false,
  secured?: 'set-aside' | 'discard',
): WorkflowActionProjection {
  return {
    ...projection,
    // A failed commit of its work holds the workflow, as every attempt commit's (D15).
    ...(failed
      ? {
          attemptCommit: {
            reason: 'attempt-commit-failed' as const,
            code: 'COMMIT_BLOCKED',
            attemptId: ATTEMPT_ID,
            subject: { specId: SPEC, taskId: TASK },
            step: 'implement',
            attempt: 2,
            stepTitle: 'Implementation',
          },
        }
      : {}),
    interrupted: {
      attemptId: ATTEMPT_ID,
      step: 'implement',
      attempt: 2,
      provider: 'claude',
      model: 'sonnet',
      at: '2026-12-15T11:40:00Z',
      work: secured ?? 'commit',
      commit: failed
        ? { state: 'failed', code: 'COMMIT_BLOCKED' }
        : secured !== undefined
          ? { state: 'committed', sha: STORY_SHA }
          : { state: 'committed', sha: STORY_SHA, files: INTERRUPT_PATHS.length },
    },
  };
}

/** The checkout's Git in a story: off unless the story gives one (`features/git` stories). */
const GIT_OFF: CheckoutGitApi = {
  state: () => Promise.resolve({ git: 'off' }),
  commit: () => new Promise(() => undefined),
};

/**
 * The checkout after an interrupted attempt's commit failed: its five files are still uncommitted
 * and the attempt's (`commit-failed`), as Commit as owner… lists them.
 */
export const INTERRUPTED_FAILED_GIT: CheckoutGitApi = {
  state: () =>
    Promise.resolve({
      git: 'on',
      canCommit: true,
      canViewWorktree: true,
      branch: 'feature/nevo-3-single-sign-on',
      base: 'main',
      revision: 'revision-interrupted',
      files: INTERRUPT_PATHS.map((path) => ({
        path,
        status: 'M' as const,
        kind: 'attempt' as const,
        attemptId: ATTEMPT_ID,
      })),
      attempts: [
        {
          attemptId: ATTEMPT_ID,
          step: 'implement',
          attempt: 2,
          taskId: TASK,
          state: 'commit-failed',
          paths: [...INTERRUPT_PATHS],
        },
      ],
      waits: {
        runWithAgent: 'attempt-commit-failed',
        close: 'attempt-commit-failed',
        confirm: 'attempt-commit-failed',
      },
    }),
  commit: () => new Promise(() => undefined),
};

/** A clean checkout in the middle of a Git operation started in a terminal, as the Engine names it. */
export const gitDuringOperation = (kind: GitOperationKind): CheckoutGitApi => ({
  state: () =>
    Promise.resolve({
      git: 'on',
      canCommit: true,
      canViewWorktree: true,
      branch: 'feature/nevo-3-single-sign-on',
      base: 'main',
      revision: 'revision-during-operation',
      files: [],
      attempts: [],
      operation: { kind, startedBy: 'git' },
      waits: {
        runWithAgent: 'git-operation-in-progress',
        commit: 'git-operation-in-progress',
        confirm: 'git-operation-in-progress',
        close: 'git-operation-in-progress',
      },
    }),
  commit: () => new Promise(() => undefined),
});

function services(
  scenario: WorkflowStoryScenario,
  confirmationCommit?: ConfirmationCommit,
  storyGit: CheckoutGitApi = GIT_OFF,
  readProviderLimits?: () => Promise<ProviderLimits>,
  work: StoryWork = {},
  overrideServices?: (options: SpecFlowServicesOptions) => SpecFlowServicesOptions,
) {
  const git =
    scenario === 'interrupted-commit-failed' && storyGit === GIT_OFF
      ? INTERRUPTED_FAILED_GIT
      : storyGit;
  const state = { version: 4, findings: false };
  const agentCase = agentCaseOf(scenario);
  const handOver = scenario === 'hand-fresh' || scenario === 'hand-owner-work';
  const taskScenario = (): TaskWorkflowScenario =>
    handOver
      ? 'hand-agent'
      : agentCase
        ? 'ready-agent'
        : scenario === 'history-taken-over' || scenario === 'hold-working'
          ? 'rework'
          : scenario === 'start-drift'
            ? 'first-start'
            : scenario === 'spike-gate-round-trip'
              ? state.findings
                ? 'spike-gate-met'
                : 'spike-gate'
              : (scenario as TaskWorkflowScenario);
  const finished =
    scenario === 'finished-committed' ||
    scenario === 'finished-commit-failed' ||
    scenario === 'finished-commit-pending';
  const attemptOf = (): AttemptCase | undefined =>
    scenario.startsWith('attempt-')
      ? (scenario.slice('attempt-'.length) as AttemptCase)
      : undefined;
  const taskProjection = (): WorkflowActionProjection =>
    finished
      ? finishedAttemptProjection(
          scenario === 'finished-commit-failed'
            ? { reason: 'attempt-commit-failed', code: work.finishedCode ?? 'COMMIT_BLOCKED' }
            : scenario === 'finished-commit-pending'
              ? { reason: 'attempt-commit-pending' }
              : undefined,
          work.finishedSecure === 'set-aside'
            ? 'work-set-aside'
            : work.finishedSecure === 'discard'
              ? 'work-discard'
              : undefined,
        )
      : attemptOf()
        ? withProposedWork(agentAttemptProjection(attemptOf()!), work.proposedWork)
        : scenario === 'interrupted-committed' || scenario === 'interrupted-commit-failed'
          ? interruptedProjection(
              taskWorkflowProjection('ready-agent', {
                version: state.version,
                agent: agentOptions.fresh,
              }),
              scenario === 'interrupted-commit-failed',
              work.interruptedSecure,
            )
          : scenario === 'history-taken-over'
            ? ownerAttempt3(taskWorkflowProjection('rework'))
            : taskWorkflowProjection(taskScenario(), {
                version: state.version,
                ...(agentCase ? { agent: projectedAgent(agentCase) } : {}),
                ...(handOver ? { agent: agentOptions.fresh } : {}),
              });
  const authoring = authoringApi('started');
  const workflowExecutionApi: WorkflowExecutionApi = {
    start: (_subject, input) => {
      if (scenario === 'start-drift' && input.expectedWorkflowRevision === 'rev-build-4') {
        // The workflow changed while the dialog was open.
        state.version = 5;

        return Promise.reject(refusal('WORKFLOW_DEFINITION_CHANGED'));
      }

      return never();
    },
    finish: never,
    returnTo: never,
    reevaluateWait: never,
    abandon: never,
    // The check reads the checkout too, so a dirty one shows up here and not in the projection.
    checkAgentExecution: () =>
      handOver
        ? Promise.resolve({
            position: { step: 'implement', attempt: 2, handOver: true as const },
            agent: scenario === 'hand-owner-work' ? ownerWorkOption : agentOptions.fresh,
          })
        : agentCase
          ? Promise.resolve({
              position: { step: stepOfAgentCase(agentCase).id },
              agent: agentOptions[agentCase],
            })
          : never(),
    startAgentExecution: () =>
      scenario === 'agent-refused'
        ? Promise.reject(
            refusal('WORKFLOW_AGENT_UNAVAILABLE', { details: { agent: agentOptions.dirty } }),
          )
        : never(),
    stopAgentExecution: never,
    taskChange: never,
    answerTaskChange: never,
    findings: never,
    decideFinding: never,
    answerFinding: never,
    retryAttemptCommit: never,
    confirmResult: never,
    takeOverAgentExecution: never,
    // Switch agent… on a stopped attempt: its five files are committed as work in progress, and
    // the next attempt would start a new Session with the role's agent.
    checkAgentInterrupt: () =>
      scenario.startsWith('attempt-')
        ? Promise.resolve({
            interrupt: {
              kind: 'available' as const,
              work: 'commit' as const,
              paths: [...INTERRUPT_PATHS],
              count: INTERRUPT_PATHS.length,
              digest: 'a'.repeat(64),
              // Only the agent's own files are set aside or discarded; SpecFlow's documents are
              // committed.
              secure: work.switchDiscard ?? {
                kind: 'available' as const,
                count: AGENT_FILES.length,
                paths: [...AGENT_FILES].sort(),
              },
            },
            successor: { step: 'implement', agent: agentOptions.fresh },
          })
        : never(),
    interruptAgentExecution: never,
    checkHeldSuspensionSecure: () =>
      Promise.resolve(
        work.heldDiscard ?? {
          kind: 'available' as const,
          count: AGENT_FILES.length,
          paths: [...AGENT_FILES].sort(),
        },
      ),
    listSecuredWork: () => Promise.resolve({ items: [...(work.discarded ?? [])] }),
    restoreSecuredWork: never,
    dropSecuredWork: never,
    history: (subject) =>
      scenario === 'attempt-confirmation'
        ? Promise.resolve(confirmationAttemptHistory(confirmationCommit ?? 'committed') as never)
        : scenario === 'history-taken-over'
          ? Promise.resolve(takenOverAttemptHistory() as never)
          : scenario === 'history-specification'
            ? Promise.resolve(specificationAttemptsHistory() as never)
            : scenario === 'history-nevo-2'
              ? Promise.resolve(nevo2AttemptsHistory() as never)
              : scenario === 'history-model-used'
                ? Promise.resolve(
                    nevo2AttemptsHistory({
                      model: 'opus',
                      reportedModel: 'claude-opus-5-5',
                    }) as never,
                  )
                : finished
                  ? Promise.resolve(
                      finishedAttemptHistory(
                        scenario === 'finished-committed'
                          ? { state: 'committed', sha: STORY_SHA, documents: 2, files: 3 }
                          : scenario === 'finished-commit-pending'
                            ? { state: 'pending' }
                            : { state: 'failed', code: work.finishedCode ?? 'COMMIT_BLOCKED' },
                      ) as never,
                    )
                  : // Any other subject: the attempt behind its Last hand-off, so View feedback opens it.
                    Promise.resolve(
                      handoffHistory(
                        subject.taskId
                          ? taskProjection()
                          : specificationWorkflowProjection(specificationScenario(scenario)),
                      ),
                    ),
    rejectResult: never,
    withdrawAnswer: never,
    // The preview names the discarded work Close deletes and the set-aside work that blocks it
    // (ADR 0037), as the Engine lists them.
    closePreview: () =>
      closePreviewOf(scenario).then((planned) => {
        const summaries = (work.discarded ?? []).map(({ restore, ...item }) => ({
          ref: `refs/nevo/${restore.kind === 'requested' ? 'restore-requested' : item.disposition === 'set-aside' ? 'set-aside' : 'discarded'}/${item.subject.specId}/${item.subject.kind === 'task' ? `task/${item.subject.taskId}` : 'specification'}/${item.attemptId}`,
          ...item,
        }));
        const setAside = [
          ...summaries
            .filter((item) => item.disposition === 'set-aside')
            .map((item) => ({ kind: 'set-aside' as const, work: item })),
          ...(work.unreadableSetAside ?? []).map((ref) => ({ kind: 'unreadable' as const, ref })),
        ];

        return {
          ...planned,
          securedWork: summaries.filter((item) => item.disposition === 'discard'),
          ...(setAside.length > 0 ? { setAsideWork: setAside } : {}),
        };
      }),
    // An agent Session still works in the worktree of the blocked Specification.
    closeOccupancy: () =>
      Promise.resolve({
        blockers:
          scenario === 'close-blocked'
            ? [{ kind: 'session-turn-running', subjectIds: ['session-1'], message: 'display only' }]
            : [],
      }),
    close: never,
    pendingClose: () => Promise.resolve({}),
    closeOperation: never,
    resumeClose: never,
    cancelClose: never,
    worktreeClosePreview: never,
    closeWorktree: never,
  };
  const defaults = createSpecFlowAppServices();

  const options: SpecFlowServicesOptions = {
    checkoutGitApi: git,
    branchRemoteApi: fakeBranchRemoteApi(undefined),
    authStore: createAuthStore(defaults.authApi, {
      authenticationRequired: false,
      authenticated: false,
      user: { id: 'story', name: 'Demo' },
      loginMethods: { password: { enabled: false }, oidc: [] },
    }),
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
    // The agent attempts' Task pages list the Task's Sessions (one only where the story is about it)
    // instead of a failed read.
    ...(scenario.startsWith('attempt-') || scenario.startsWith('interrupted-')
      ? {
          sessionAssociationsApi: {
            ...defaults.sessionAssociationsApi,
            list: () =>
              Promise.resolve({ items: scenario === 'attempt-unknown' ? [attemptSession] : [] }),
          },
        }
      : {}),
    specsOverviewApi: createFixtureSpecsOverviewApi(),
    specificationApi: {
      getSpecificationWorkspace: async () => ({
        ...(await specificationWorkspace(scenario)),
        // As the Runtime tells it: only with Git on.
        ...(git === GIT_OFF ? {} : { checkout: { kind: 'linked' } }),
      }),
    },
    // Where the checkouts are (`workspace.view`); refused without that capability.
    workspaceApi: {
      list: () =>
        scenario === 'close-repository-no-workspaces'
          ? Promise.reject(refusal('FORBIDDEN'))
          : Promise.resolve(storyWorkspaces),
    },
    taskApi: {
      // The blocked story reads its held Task's hold reason; an open Overview group reads its Tasks.
      getTaskList: (specId, query) =>
        scenario === 'close-blocked'
          ? heldTaskList(specId)
          : query.group
            ? groupTaskList(scenario, specId, query.group)
            : never(),
      getTask: () => {
        // The definition the projection runs, so the inspector's steps agree with its position.
        const response = taskResponse('started', taskProjection());

        return Promise.resolve({
          ...response,
          task: { ...response.task, title: 'Token exchange endpoint and session cookie' },
          resource: taskResourceFor(taskScenario()),
          ...(response.snapshot
            ? {
                snapshot: {
                  ...response.snapshot,
                  summary:
                    'Exchange the provider code for a session, set the cookie and refresh it before expiry.',
                },
              }
            : {}),
        });
      },
      getHistory: (_spec, _task, token) =>
        Promise.resolve({
          token,
          items: historyItems(scenario === 'history-taken-over'),
          nextCursor: null,
          coverage: 'complete',
        }),
    },
    taskAuthoringApi: {
      ...authoring,
      specificationActions: () =>
        Promise.resolve(
          scenario === 'hold-outcome-unknown'
            ? withHold(specificationWorkflowProjection('waiting'), 'agent-outcome-unknown')
            : scenario === 'attempt-confirmation'
              ? confirmationCommit
                ? confirmationWithCommit(confirmationCommit)
                : agentAttemptProjection('confirmation')
              : { ...specificationWorkflowProjection(specificationScenario(scenario)) },
        ),
      taskActions: () =>
        Promise.resolve(
          scenario === 'hold-working'
            ? withHold(taskProjection(), 'agent-working')
            : taskProjection(),
        ),
      addDocuments: () => {
        state.findings = true;

        return Promise.resolve({
          operationId: 'op-findings',
          revision: 'tree-2',
          documents: [{ id: 'findings', path: 'findings.md', type: 'findings', revision: 'f9' }],
          removedDocumentIds: [],
          folders: [],
          commit: { state: 'not-requested' },
        } as never);
      },
    },
    workflowExecutionApi,
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      ...(readProviderLimits ? { providerLimits: readProviderLimits } : {}),
      providers: () =>
        Promise.resolve({
          items:
            scenario === 'agent-provider-not-ready'
              ? managedProviders.map((provider) =>
                  provider.providerId === 'claude'
                    ? { ...provider, readiness: 'authenticationRequired' as const }
                    : provider,
                )
              : managedProviders,
        }),
    },
    documentApi: taskDocumentApi,
  };

  return createSpecFlowAppServices(overrideServices ? overrideServices(options) : options);
}

function historyItems(takenOver = false) {
  const fixture = createTaskDetailFixture('rich-human');
  const entry = (
    id: string,
    stepId: string,
    title: string,
    attempt: number,
    at: string,
    result: string | null,
    feedback: string | null,
    actor: { class: 'agent' | 'human'; actorId?: string } = {
      class: 'human',
      actorId: 'local:dominik',
    },
  ) => ({
    id,
    key: { ...fixture.key, stepId, attempt },
    step: {
      ...fixture.step,
      id: stepId,
      executors: ['agent' as const, 'human' as const],
      expectedWork: { summary: title },
    },
    startedAt: at,
    completedAt: result ? at : null,
    result,
    transitionedTo: null,
    feedback,
    actor,
    resources: [],
    provenance: [{ source: 'workflow_history' as const, sourceId: id }],
  });

  return [
    ...(takenOver
      ? [
          entry('h5', 'implement', 'Implementation', 3, '2026-11-13T12:15:00Z', null, null),
          {
            ...entry('h4', 'implement', 'Implementation', 2, '2026-11-13T11:52:00Z', null, null, {
              class: 'agent',
            }),
            completedAt: '2026-11-13T12:15:00Z',
          },
        ]
      : [entry('h4', 'implement', 'Implementation', 2, '2026-11-13T11:52:00Z', null, null)]),
    entry(
      'h3',
      'review',
      'Review',
      1,
      '2026-11-13T11:40:00Z',
      'Changes requested',
      'The refresh path drops the original return URL when the cookie expires mid-request. Keep it in the state parameter and add a test for the expiry case.',
    ),
    entry(
      'h2',
      'implement',
      'Implementation',
      1,
      '2026-11-13T10:15:00Z',
      'Ready for review',
      'Endpoint, cookie and refresh are in place.',
    ),
    entry('h1', 'design', 'Design', 1, '2026-11-12T17:20:00Z', 'Approach agreed', null),
  ];
}

type WorkspaceTasks = Extract<
  SpecificationWorkspaceResponse['sections']['tasks'],
  { state: 'available' }
>['data'];

/** A workspace Task as the Tasks page row: neutral facts, the story reads its title, type and status. */
function listEntryOf(task: WorkspaceTasks['groups'][number]['tasks'][number]) {
  return {
    id: task.id,
    title: task.title,
    type: task.type ?? { id: 'task', title: 'Task' },
    dependsOn: task.dependsOn ?? [],
    status: task.status,
    facts: {
      preparation: 'ready' as const,
      escalated: false,
      position: { state: 'not-started' as const },
      startable: false,
      startBlockers: [],
      definitionChanged: false,
    },
  };
}

/** The Tasks page read of one group (`?group=`), from the scenario's own Tasks. */
async function groupTaskList(scenario: WorkflowStoryScenario, specId: string, groupId: string) {
  const workspace = await specificationWorkspace(scenario);
  const tasks = workspace.sections.tasks;
  const group =
    tasks.state === 'available' ? tasks.data.groups.find((item) => item.id === groupId) : undefined;

  return {
    specId,
    groups: group ? [{ ...group, tasks: group.tasks.map(listEntryOf) }] : [],
    progress: { completed: 0, total: 0, cancelled: 0, ended: 0, onHold: 0 },
    attention: [],
  };
}

/**
 * The Tasks section as the Runtime keeps it consistent: the groups, the counts Now and the Close
 * facts read (`completed`/`total` without the cancelled ones), and the Overview's compact summary
 * of the same groups.
 */
function tasksSection(
  data: WorkspaceTasks,
  groups: WorkspaceTasks['groups'],
): SpecificationWorkspaceResponse['sections']['tasks'] {
  const all = groups.flatMap((group) => group.tasks);
  const count = (id: string) => all.filter((task) => task.status.id === id).length;
  const cancelled = count('cancelled');

  return {
    state: 'available',
    data: {
      ...data,
      groups,
      completed: count('completed'),
      total: all.length - cancelled,
      cancelled,
      onHold: count('on-hold'),
      // As the Runtime builds it: a `row` group previews its first two Tasks (and starts open), a
      // `compact` one is its count (and starts collapsed).
      overview: {
        rows: groups
          .filter((group) => group.summary === 'row' && group.tasks.length > 0)
          .map((group) => ({
            groupId: group.id,
            name: group.name,
            count: group.tasks.length,
            tasks: group.tasks.slice(0, 2).map(listEntryOf),
            more: Math.max(0, group.tasks.length - 2),
          })),
        compact: groups
          .filter((group) => group.summary !== 'row' && group.tasks.length > 0)
          .map((group) => ({
            groupId: group.id,
            name: group.name,
            count: group.tasks.length,
          })),
      },
    },
  };
}

/**
 * The Activity history events of the history stories: a "Session started" per Session (those of an
 * attempt are represented by it and left out of the timeline; a chat Session outside the workflow
 * keeps its event) and "Specification created".
 */
function historyActivity(
  scenario: WorkflowStoryScenario,
): SpecificationWorkspaceResponse['sections']['activity'] {
  const started = (id: string, title: string, occurredAt: string) => ({
    id: `session-started.${id}`,
    occurredAt,
    kind: 'session' as const,
    event: 'session_started' as const,
    title,
    description: 'Session started',
    targetId: id,
    relatedSessionId: id,
  });
  const created = (daysAgo: number) => {
    const day = new Date();
    day.setDate(day.getDate() - daysAgo);
    const pad = (value: number) => String(value).padStart(2, '0');

    return {
      id: 'specification-created',
      occurredAt: `${String(day.getFullYear())}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`,
      kind: 'info' as const,
      event: 'specification_created' as const,
      title: 'Specification created',
      description: '',
    };
  };

  if (nevo2Scenarios.includes(scenario)) {
    return {
      state: 'available',
      data: {
        items: [
          ...NEVO_2_SESSIONS.map((session) => started(session.id, session.title, session.at)),
          created(1),
        ],
      },
    };
  }

  if (scenario === 'history-specification') {
    const chat = new Date();
    chat.setHours(0, 20, 0, 0);

    return {
      state: 'available',
      data: {
        items: [
          started('s-chat', 'Questions about the install matrix', chat.toISOString()),
          started(PLAN_SESSION_ID, PLAN_SESSION_TITLE, chat.toISOString()),
          created(2),
        ],
      },
    };
  }

  return { state: 'available', data: { items: [] } };
}

/**
 * The workspace read: the waiting Specification's Tasks, all of them done for a completed one, or
 * the open ones cancelled by abandon. Now, the Overview's Tasks section and the Close dialog read
 * the same counts.
 */
async function specificationWorkspace(
  scenario: WorkflowStoryScenario,
): Promise<SpecificationWorkspaceResponse> {
  const plain = await workspaceResponse('draft-problems');
  // Run with agent reads the branch the commit lands on and the title of the Session it continues.
  const base: SpecificationWorkspaceResponse =
    agentCaseOf(scenario) ||
    scenario.startsWith('hand-') ||
    scenario.startsWith('attempt-') ||
    scenario.startsWith('finished-') ||
    scenario.startsWith('hold-') ||
    scenario.startsWith('history-')
      ? {
          ...plain,
          sections: {
            ...plain.sections,
            repository: {
              state: 'available',
              data: {
                repositoryName: 'acme-portal',
                branch: 'nevo-1/single-sign-on',
                attention: [],
              },
            },
            activity: scenario.startsWith('history-')
              ? historyActivity(scenario)
              : plain.sections.activity,
            sessions: {
              state: 'available',
              data: {
                items: [
                  ...(nevo2Scenarios.includes(scenario)
                    ? NEVO_2_SESSIONS.map((session) => ({
                        id: session.id,
                        title: session.title,
                        status: 'quiet' as const,
                        taskIds: [],
                        providerId: 'claude',
                        // As the live Runtime names them: the provider's own product title.
                        providerTitle: 'Claude Code',
                        modelTitle: 'Opus 5.5',
                        // The effort the owner chose at Create (dogfood 4b: "Opus 5.5 · high").
                        effort: 'high',
                        updatedAt: session.at,
                        lastActivityAt: session.at,
                      }))
                    : []),
                  ...(scenario === 'attempt-confirmation'
                    ? [
                        {
                          id: PLAN_SESSION_ID,
                          title: PLAN_SESSION_TITLE,
                          status: 'quiet' as const,
                          taskIds: [],
                          providerId: 'claude',
                          updatedAt: '2026-11-12T14:05:00.000Z',
                          lastActivityAt: '2026-11-12T14:05:00.000Z',
                        },
                      ]
                    : []),
                  // The Session of the other Task whose agent holds the checkout or left files.
                  ...(scenario.startsWith('hold-') ||
                  scenario === 'agent-checkout-busy' ||
                  scenario === 'agent-dirty-taken-over'
                    ? [
                        {
                          id: HOLDER_SESSION_ID,
                          title: HOLDER_SESSION_TITLE,
                          status:
                            scenario === 'hold-outcome-unknown'
                              ? ('unknown' as const)
                              : scenario === 'agent-dirty-taken-over'
                                ? ('quiet' as const)
                                : ('active' as const),
                          taskIds: [HOLDER_TASK.taskId],
                          providerId: 'claude',
                          providerTitle: 'Claude',
                          modelTitle: 'Sonnet 5',
                          updatedAt: '2026-11-13T10:05:00.000Z',
                          lastActivityAt: '2026-11-13T10:05:00.000Z',
                        },
                      ]
                    : []),
                  {
                    id: SESSION_ID,
                    title: SESSION_TITLE,
                    status: 'quiet',
                    taskIds: [TASK],
                    // A refused resume is Codex's (or Antigravity's), never Claude's.
                    ...(scenario.startsWith('attempt-resume-refused')
                      ? { providerId: 'codex', providerTitle: 'Codex', modelTitle: 'GPT-5 Codex' }
                      : { providerId: 'claude', providerTitle: 'Claude', modelTitle: 'Sonnet 5' }),
                    updatedAt: '2026-11-13T10:00:00.000Z',
                    lastActivityAt: '2026-11-13T10:00:00.000Z',
                  },
                ],
                attention: [],
              },
            },
          },
        }
      : plain;
  if (base.sections.tasks.state !== 'available') {
    return base;
  }

  const data = base.sections.tasks.data;
  // Close (ready): two documents are still only their initial content (the Documents fact).
  const documents = base.sections.documents;
  const documentsSection =
    scenario === 'close-integrates' && documents.state === 'available'
      ? {
          ...documents,
          data: {
            ...documents.data,
            items: documents.data.items.map((item, index) => ({
              ...item,
              contentState:
                index === 1 || index === 2 ? ('baseline' as const) : ('authored' as const),
            })),
          },
        }
      : documents;
  const withTasks = (groups: WorkspaceTasks['groups']): SpecificationWorkspaceResponse => ({
    ...base,
    sections: { ...base.sections, tasks: tasksSection(data, groups), documents: documentsSection },
  });

  if (scenario === 'attempt-confirmation') {
    // The agent's Breakdown wrote five draft Tasks: the Tasks section counts the same five.
    const template = data.groups.flatMap((group) => group.tasks)[0]!;
    const titles = [
      'Token exchange endpoint',
      'Session cookie',
      'Refresh before expiry',
      'Sign-in screen',
      'Audit log of sign-in events',
    ];

    return withTasks([
      {
        id: 'needs-approval',
        name: 'Needs approval',
        summary: 'row' as const,
        collapsed: false,
        tasks: titles.map((title, index) => ({
          ...template,
          id: `t-0${index + 1}`,
          title,
          status: { id: 'draft', label: 'Needs approval', lifecycle: 'pending' as const },
        })),
      },
    ]);
  }

  if (specificationScenario(scenario) === 'completed') {
    const tasks = data.groups
      .flatMap((group) => group.tasks)
      .map((task) => ({
        ...task,
        status: { id: 'completed', label: 'Done', lifecycle: 'completed' as const },
      }));

    return withTasks([
      { id: 'done', name: 'Done', summary: 'compact' as const, collapsed: true, tasks },
    ]);
  }

  if (scenario.startsWith('attempt-') || agentCaseOf(scenario) || scenario.startsWith('hold-')) {
    // The Task the agent works on, by the title its own page shows ("Kept so far" and Run with
    // agent name it).
    return withTasks(
      data.groups.map((group) => ({
        ...group,
        tasks: group.tasks.map((task) =>
          task.id === TASK
            ? { ...task, title: 'Token exchange endpoint and session cookie' }
            : task,
        ),
      })),
    );
  }

  if (scenario !== 'abandoned') {
    return withTasks(data.groups);
  }

  const done = data.groups.filter((group) => group.id === 'done');
  const cancelled = data.groups
    .filter((group) => group.id !== 'done')
    .flatMap((group) => group.tasks)
    .map((task) => ({
      ...task,
      status: { id: 'cancelled', label: 'Cancelled', lifecycle: 'blocked' as const },
    }));

  return withTasks([
    ...done,
    {
      id: 'held',
      name: 'On hold or cancelled',
      summary: 'compact' as const,
      collapsed: true,
      tasks: cancelled,
    },
  ]);
}

/** The routed application on a Task page or the Specification Overview. */
/**
 * The agent's work in a story (ADR 0037): whether a held suspension's and a switch's work can be
 * set aside or discarded (available by default), the subject's set-aside and discarded work (none
 * by default), and whether an interrupted attempt's work was set aside or discarded instead of
 * committed.
 */
export interface StoryWork {
  readonly heldDiscard?: WorkSecureOption;
  readonly switchDiscard?: WorkSecureOption;
  readonly discarded?: readonly SecuredWork[];
  /** `set-aside` refs no attempt record names, which block a Close. */
  readonly unreadableSetAside?: readonly string[];
  readonly interruptedSecure?: 'set-aside' | 'discard';
  /** The finished attempt's waiting post action is a set-aside's or discard's snapshot (Retry). */
  readonly finishedSecure?: 'set-aside' | 'discard';
  /** Why the finished attempt's commit failed (`COMMIT_BLOCKED` by default). */
  readonly finishedCode?: string;
  /** What the agent proposed for the held suspension's work (`workflow finish --work`). */
  readonly proposedWork?: 'commit' | 'set-aside' | 'discard';
}

/** The held suspension with the agent's proposed disposition, preselected by its Confirm. */
function withProposedWork(
  projection: WorkflowActionProjection,
  proposedWork: StoryWork['proposedWork'],
): WorkflowActionProjection {
  return projection.heldSuspension && proposedWork
    ? { ...projection, heldSuspension: { ...projection.heldSuspension, proposedWork } }
    : projection;
}

export function WorkflowExecutionFixture({
  scenario,
  confirmationCommit,
  git,
  locale = 'en',
  readProviderLimits,
  work,
  initialPath,
  overrideServices,
}: {
  readonly scenario: WorkflowStoryScenario;
  /** The UI language (English by default). */
  readonly locale?: 'en' | 'pl';
  /** `attempt-confirmation`: the commit of the agent's result, read from the history. */
  readonly confirmationCommit?: ConfirmationCommit;
  /** The checkout's Git state and commit (off by default). */
  readonly git?: CheckoutGitApi;
  /** Real provider-limit query composition over a controlled story service. */
  readonly readProviderLimits?: () => Promise<ProviderLimits>;
  /** The agent's work: discard options and discarded work (ADR 0037). */
  readonly work?: StoryWork;
  /** Where the app starts instead of the scenario's page (e.g. a Session of the Task). */
  readonly initialPath?: string;
  /** Adjusts the scenario's services (e.g. the Sessions a page lists). */
  readonly overrideServices?: (options: SpecFlowServicesOptions) => SpecFlowServicesOptions;
}) {
  const setup = useMemo(() => {
    const query = createSpecFlowQueryClient();
    query.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
    const path =
      initialPath ??
      (specScenarios.includes(scenario) ? `/specs/${SPEC}` : `/specs/${SPEC}/tasks/${TASK}`);
    const router = createSpecFlowRouter(
      createMemoryHistory({ initialEntries: [path] }),
      services(scenario, confirmationCommit, git, readProviderLimits, work, overrideServices),
    );

    return { query, router };
  }, [scenario, confirmationCommit, git, readProviderLimits, work, initialPath, overrideServices]);

  return (
    <QueryClientProvider client={setup.query}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={locale}>
          <RouterProvider router={setup.router} />
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}

export { dominik };
