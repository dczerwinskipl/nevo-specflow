import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { HttpClientError } from '@nevo/http-client';
import type {
  BranchRemoteErrorBody,
  BranchUpdateErrorBody,
  BranchUpdateOperation,
  BranchUpdatePreview,
  BranchUpdateStatusView,
  ContinueReadiness,
} from '@nevo/specflow-contracts/specs';
import {
  AppContent,
  AppShell,
  AppWorkspace,
  AppWorkspaceBody,
  AppWorkspaceProvider,
  WorkspaceHeader,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { ApiError } from '../../../api';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import { sessionFixture } from '../../sessions/managed/managedSession.stories-support';
import {
  claudeDescriptor,
  managedProviders,
} from '../../sessions/start/catalogue/providerDescriptors.stories-support';
import { providerLimitsScenario } from '../../sessions/limits/providerLimits.stories-support';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import type {
  BranchCommit,
  BranchCommitRange,
  BranchComparison,
  BranchUpdateAbortReport,
  BranchUpdateApi,
} from './api';
import type { CommitChangesApi } from '../changes/api';
import { fakeChangedFile, fakeWorktree, samplePatch } from '../changes/api.stories-support';
import { CommitHistoryPanel } from './CommitHistoryPanel';
import type { ResolverSessionOption } from './ResolveWithAgentDialog';
import { branchUpdateKeys, type BranchRemoteApi, type CheckoutGitApi } from '../read-model';
import {
  DetailBody,
  DetailHeader,
  FileReviewProvider,
  RepositoryContent,
  useRepositoryPage,
  useRepositorySelection,
  type RepositoryPageState,
  type Selection,
} from '../repository';
import {
  AGENT_TURN,
  fakeBranchRemoteApi,
  remoteRefusal,
  remoteScenarios,
  type RemoteScenario,
} from '../remote/remote.stories-support';

/*
 * The branch update (#264) on the real Repository screen components with the Runtime replaced by
 * an in-memory branch update: each scenario is a status the Runtime returns, and the commands move
 * it the way the Engine does (Update stops on conflicts, Continue completes, Abort restores).
 */

export const SPEC_ID = '6b7f4f62-3a52-4f3c-9d55-0b9a8f3a2c11';
export const INTEGRATION = 'main';
export const BRANCH = 'feature/nevo-3-single-sign-on';
// A Session of the shared Specification fixture, so the app shell story names it too.
const RESOLVER_SESSION = 'recent';
/** The resolver Turn the update recorded at its admission (the one a usage limit stopped). */
const RESOLVER_TURN = '00000000-0000-4000-8000-0000000000ab';
const AT = '2026-12-16T10:00:00.000Z';
/** Ahead of any day a story runs on, so the reset still reads as to come. */
const LIMIT_RESETS_AT = '2099-01-01T15:00:00.000Z';

const sha = (seed: string) => seed.repeat(40).slice(0, 40);
/** The merge base of the branch and the integration branch the previews name. */
export const MERGE_BASE = sha('3c1a2b4');
/** What a file of a merge holds, as `fakeWorktree` has it too. */
const CONTENT = '1'.repeat(64);
const fingerprint = (seed: string) => seed.repeat(64).slice(0, 64);

/** The branch of the same name on the remote, as Pull and merge merges it. */
export const UPSTREAM: BranchUpdateOperation['integration'] = {
  branch: BRANCH,
  source: 'upstream',
  remote: 'origin',
  commit: sha('d4'),
};

/** The integration branch as the last fetch read it from the remote. */
export const PUBLISHED_INTEGRATION: BranchUpdateOperation['integration'] = {
  branch: INTEGRATION,
  source: 'configured',
  remote: 'origin',
  commit: sha('b2'),
};

const CONFLICTS: BranchUpdateOperation['conflicts'] = [
  { path: 'src/Persistence/Inbox.cs', kind: 'content' },
  { path: 'src/Persistence/Outbox.cs', kind: 'content' },
  { path: 'Directory.Packages.props', kind: 'content' },
  { path: 'docs/assets/sign-in-flow.png', kind: 'binary' },
  { path: 'src/Identity/LegacyTokenStore.cs', kind: 'delete-modify' },
  {
    path: 'src/Identity/Providers/Saml/EnterpriseSamlProvider.cs',
    kind: 'rename',
    from: 'src/Identity/Providers/EnterpriseSaml.cs',
  },
];

const MANY: BranchUpdateOperation['conflicts'] = Array.from({ length: 412 }, (_, index) => ({
  path: `src/Modules/Module${String(Math.floor(index / 12) + 1).padStart(2, '0')}/Handlers/Handler${String((index % 12) + 1).padStart(2, '0')}.cs`,
  kind: 'content' as const,
}));

const SKIPPED = [
  'src/Agents/AskAgent.cs',
  'src/Agents/AskAgentBroker.cs',
  'src/Agents/Routing.cs',
  'src/Sessions/TurnAdmission.cs',
  'src/Sessions/TurnClaims.cs',
  'docs/agents/ask-agent.md',
];

export function previewOf(overrides: Partial<BranchUpdatePreview> = {}): BranchUpdatePreview {
  return {
    specId: SPEC_ID,
    workspaceId: 'workspace-1',
    checkout: 'linked',
    branch: BRANCH,
    head: sha('a1'),
    integration: { branch: INTEGRATION, source: 'configured', commit: sha('b2') },
    relation: {
      ahead: 12,
      behind: 5,
      upToDate: false,
      mergeBase: MERGE_BASE,
      bothSides: { count: 3, paths: CONFLICTS.slice(0, 3).map((file) => file.path) },
    },
    startPoint: { status: 'unavailable', reason: 'not-created-checkout' },
    blockers: [],
    consequences: [],
    fingerprint: fingerprint('1'),
    ...overrides,
  };
}

type Blocker = BranchUpdatePreview['blockers'][number];
/** The Engine's own words must not show. */
const held = (kind: Blocker['kind'], details: Partial<Blocker> = {}): Blocker => ({
  kind,
  summary: 'ENGINE SUMMARY.',
  reason: 'ENGINE REASON.',
  remedy: 'ENGINE REMEDY.',
  ...details,
});
const RECORDS_CHANGED = held('spec-records-changed', {
  paths: [
    'specs/nevo-6-calendar-and-reservations/spec.md',
    'specs/nevo-6-calendar-and-reservations/state.json',
  ],
});

type Merged = NonNullable<BranchUpdatePreview['merged']>;
type TakenBack = NonNullable<Merged['takenBack']>;

/** The branch when `main` has its merged pull requests and it does not have them back yet. */
const afterMerge = (
  takenBack?: TakenBack,
  rewritten?: NonNullable<BranchUpdatePreview['merged']>['rewritten'],
): BranchUpdatePreview =>
  previewOf({
    relation: {
      ahead: 12,
      behind: 1,
      upToDate: false,
      mergeBase: MERGE_BASE,
      bothSides: { count: 0, paths: [] },
    },
    merged: {
      references: takenBack?.references ?? ['#82'],
      ...(takenBack ? { takenBack } : {}),
      ...(rewritten ? { rewritten } : {}),
    },
  });

const REWRITTEN = {
  count: 2,
  paths: ['src/booking/Calendar.tsx', 'src/booking/calendar.css'],
};

const takenBackOf = (overrides: Partial<TakenBack> = {}): TakenBack => ({
  references: ['#82'],
  count: 3,
  paths: [
    'src/booking/ReservationForm.tsx',
    'src/booking/availability.ts',
    'src/booking/availability.test.ts',
  ],
  canKeep: true,
  remove: { bothSides: { count: 0, paths: [] }, consequences: [] },
  ...overrides,
});

export function operationOf(overrides: Partial<BranchUpdateOperation> = {}): BranchUpdateOperation {
  return {
    operationId: '0f9e1c2d-3b4a-4c5d-8e6f-7a8b9c0d1e2f',
    specId: SPEC_ID,
    occupants: [SPEC_ID],
    stage: 'conflicts',
    branch: BRANCH,
    head: sha('a1'),
    integration: { branch: INTEGRATION, source: 'configured', commit: sha('b2') },
    base: 'git',
    conflicts: CONFLICTS,
    resolvers: [],
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

/**
 * What Continue checks, as the Engine reads it. A file named resolved is a text file without
 * markers (its unmerged entry stays until Continue stages it), or a binary, delete/modify or
 * rename conflict whose resolution was staged; any other binary, delete/modify or rename conflict
 * waits for a choice unless `accept` keeps it as Git left it. A resolved file is `edited`.
 */
export function readinessOf(
  conflicts: BranchUpdateOperation['conflicts'],
  resolved: readonly string[] | 'all',
  overrides: Partial<ContinueReadiness> = {},
  accept: readonly string[] = [],
): ContinueReadiness {
  const done = (path: string) => resolved === 'all' || resolved.includes(path);
  const states = conflicts.map((conflict) => {
    const text = conflict.kind === 'content';
    const resolution: ContinueReadiness['conflicts'][number]['resolution'] = done(conflict.path)
      ? 'resolved'
      : text
        ? 'open'
        : accept.includes(conflict.path)
          ? 'accepted'
          : 'choice-required';

    return {
      path: conflict.path,
      kind: conflict.kind,
      resolution,
      markers: resolution === 'open',
      unmerged: text || !done(conflict.path),
      present: conflict.kind !== 'delete-modify',
      ...(conflict.kind === 'delete-modify' ? {} : { content: CONTENT }),
      edited: done(conflict.path),
    };
  });
  const paths = (resolution: string) =>
    states.filter((state) => state.resolution === resolution).map((state) => state.path);
  const base: ContinueReadiness = {
    conflicts: states,
    markersRemaining: paths('open'),
    choiceRequired: paths('choice-required'),
    acceptedAsIs: paths('accepted'),
    invalidAccept: [],
    outsideChanges: [],
    included: [],
    invalidInclude: [],
    turnRunning: false,
    ready: false,
    reviewFingerprint: fingerprint(resolved === 'all' ? '2' : '3'),
    ...overrides,
  };

  return {
    ...base,
    ready:
      !base.turnRunning &&
      base.markersRemaining.length === 0 &&
      base.choiceRequired.length === 0 &&
      base.outsideChanges.length === 0,
    ...(overrides.ready !== undefined ? { ready: overrides.ready } : {}),
  };
}

const commit = (
  index: number,
  subject: string,
  specflow?: BranchCommit['specflow'],
): BranchCommit => ({
  sha: sha(String(index % 10)),
  shortSha: sha(String(index % 10)).slice(0, 7),
  subject,
  author: { name: 'Dominik', email: 'owner@example.invalid' },
  authoredAt: new Date(Date.parse(AT) - index * 3_600_000).toISOString(),
  parents: [sha('f')],
  merge: false,
  ...(specflow ? { specflow } : {}),
});

const BRANCH_COMMITS: readonly BranchCommit[] = [
  commit(1, 'feat(identity): enterprise SAML sign-in', {
    // An attempt commit's trailers as the Engine writes them: the action and the model alone.
    action: 'attempt-commit',
    // A Task of the shared Specification fixture, so the app shell story names it too.
    task: { taskId: 'TASK-04' },
    agent: { model: 'claude-opus-4-7' },
    resolvers: [],
  }),
  commit(2, 'Update the sign-in flow diagram'),
  {
    ...commit(3, "Merge branch 'main' into feature/nevo-3-single-sign-on", {
      action: 'branch-update',
      integration: { branch: INTEGRATION },
      conflicts: 2,
      resolvers: [
        { sessionId: RESOLVER_SESSION, agents: [{ provider: 'claude', model: 'claude-opus-4-7' }] },
      ],
    }),
    merge: true,
  },
  commit(26, 'docs(specification): create Single sign-on', {
    kind: 'specification-create',
    resolvers: [],
  }),
];

/** Long names everywhere a name is shown: the screen truncates or wraps each, never overflows. */
const LONG_BRANCH =
  'feature/nevo-3-single-sign-on-for-enterprise-tenants-with-saml-and-scim-provisioning';
const LONG_MODEL = 'claude-opus-4-7-20261201-extended-context-preview';
const LONG_CONFLICTS: BranchUpdateOperation['conflicts'] = [
  {
    path: 'src/Identity/Providers/Saml/Configuration/Tenants/EnterpriseTenantSamlConfigurationValidator.cs',
    kind: 'content',
  },
  {
    path: 'docs/architecture/decisions/0042-single-sign-on-for-enterprise-tenants-with-saml.md',
    kind: 'content',
  },
];
const LONG_COMMITS: readonly BranchCommit[] = [
  commit(
    1,
    'feat(identity): validate every enterprise tenant SAML configuration before the first sign-in attempt reaches the provider',
    {
      action: 'attempt-commit',
      task: { taskId: 'TASK-03' },
      agent: { model: LONG_MODEL },
      resolvers: [],
    },
  ),
  {
    ...commit(3, `Merge branch 'main' into ${LONG_BRANCH}`, {
      action: 'branch-update',
      integration: { branch: INTEGRATION },
      conflicts: 2,
      resolvers: [
        { sessionId: RESOLVER_SESSION, agents: [{ provider: 'claude', model: LONG_MODEL }] },
      ],
    }),
    merge: true,
  },
];

const INCOMING: readonly BranchCommit[] = [
  commit(4, 'feat(billing): prorate seat changes mid-cycle (#412)'),
  commit(5, 'fix(identity): keep the return URL after a session refresh (#409)'),
];

export const statusOf = (preview: BranchUpdatePreview): BranchUpdateStatusView => ({
  kind: 'preview',
  preview,
  canUpdate: true,
  canCompare: true,
});
export const openOf = (
  operation: BranchUpdateOperation,
  readiness?: ContinueReadiness,
  observed?: Extract<BranchUpdateStatusView, { kind: 'operation' }>['observed'],
): BranchUpdateStatusView => ({
  kind: 'operation',
  canUpdate: true,
  canCompare: true,
  operation,
  ...(readiness ? { readiness } : {}),
  ...(observed ? { observed } : {}),
});

/** Fixture data a person would have typed in their language: the resolving Session's title. */
const SESSION_TITLE = { en: 'Resolve conflicts with main', pl: 'Rozwiąż konflikty z main' };
const LONG_SESSION_TITLE =
  'Resolve the conflicts between main and the enterprise single sign-on branch, keeping the tenant validation';

const resolver = {
  sessionId: RESOLVER_SESSION,
  recordedAt: AT,
  agents: [{ provider: 'claude', model: 'claude-opus-4-7' }],
  turnId: RESOLVER_TURN,
};

/** The scenarios: what the Runtime returns when the screen opens. */
export const branchUpdateScenarios = {
  'up-to-date': () =>
    statusOf(
      previewOf({
        relation: {
          ahead: 12,
          behind: 0,
          upToDate: true,
          mergeBase: MERGE_BASE,
          bothSides: { count: 0, paths: [] },
        },
      }),
    ),
  behind: () => statusOf(previewOf()),
  /** After the branch's pull request was merged on the host. */
  'behind-merged': () => statusOf(afterMerge()),
  /** Whether it was merged before could not be checked. */
  'merged-unknown': () => statusOf(previewOf({ mergedUnknown: true })),
  /** `main` has other text by now where the merged work was. */
  rewritten: () => statusOf(afterMerge(undefined, REWRITTEN)),
  /** Both: some of it is gone, some was changed. */
  'taken-back-rewritten': () => statusOf(afterMerge(takenBackOf(), REWRITTEN)),
  /** One merge was read, whether another is there could not be checked. */
  'taken-back-unknown': () =>
    statusOf({ ...afterMerge(takenBackOf(), REWRITTEN), mergedUnknown: true }),
  /** The remote's branch, once diverged, has commits that a rebase replaced here. */
  'upstream-replaced': () => statusOf(previewOf({ replacedHere: true })),
  /** More files than a dialog has room for. */
  'taken-back-long': () =>
    statusOf(
      afterMerge(
        takenBackOf({
          count: 260,
          paths: Array.from(
            { length: 200 },
            (_, index) => `src/booking/reservations/steps/step-${index + 1}/ReservationStep.tsx`,
          ),
        }),
      ),
    ),
  /** `main` no longer has a part of the merged work, for example after a revert. */
  'taken-back': () => statusOf(afterMerge(takenBackOf())),
  'taken-back-several': () =>
    statusOf(afterMerge(takenBackOf({ references: ['#80', '#82'], count: 203 }))),
  /** `main` changed the same places since, so only removing them is offered. */
  'taken-back-only-remove': () => statusOf(afterMerge(takenBackOf({ canKeep: false }))),
  /** Removing them also changes Project Home. */
  'taken-back-warning': () =>
    statusOf(
      afterMerge(
        takenBackOf({
          remove: {
            bothSides: { count: 0, paths: [] },
            consequences: [
              {
                kind: 'project-home',
                requiresConfirmation: true,
                summary: 'Project Home changes',
                paths: ['.nevo/config.yaml'],
                count: 1,
                definitionsChanged: false,
              },
            ],
          },
        }),
      ),
    ),
  /** The caller may read the branch but not change it (no `spec.update-branch`). */
  'read-only': () => ({ ...statusOf(previewOf()), canUpdate: false }),
  'behind-advanced': () =>
    statusOf(
      previewOf({
        startPoint: {
          status: 'available',
          startCommit: sha('c3'),
          startedFrom: 'feature/nevo-2-ask-agent',
          bothSides: { count: 1, paths: ['Directory.Packages.props'] },
          skipped: SKIPPED.map((path, index) => ({
            path,
            change: 'M',
            alsoChangedOnBranch: index < 2,
            integrationUnchanged: index === 2 || index === 4,
          })),
          specRecordsChanged: [],
          consequences: [],
        },
      }),
    ),
  'behind-blocked': () =>
    statusOf(
      previewOf({
        blockers: [
          {
            kind: 'uncommitted-changes',
            summary: '3 uncommitted files',
            reason: 'The merge needs a clean checkout.',
            remedy: 'Commit or stash them.',
            paths: ['a.ts', 'b.ts', 'c.ts'],
          },
          {
            kind: 'document-commits-failed',
            summary: '1 document commit failed',
            reason: 'A saved document change could not be committed.',
            remedy: 'Retry or recover it in Documents.',
            count: 1,
          },
        ],
      }),
    ),
  /** `main` has the Specification's own records: changed there, or not known to be its own merge. */
  'records-changed': () => statusOf(previewOf({ blockers: [RECORDS_CHANGED] })),
  'records-unknown': () =>
    statusOf(previewOf({ blockers: [RECORDS_CHANGED], mergedUnknown: true })),
  /** Every reason the update can wait for that has no action here. */
  'behind-held': () =>
    statusOf(
      previewOf({
        blockers: [
          held('attempt-waiting', {
            attempts: [
              {
                attemptId: 'attempt-1',
                specId: SPEC_ID,
                step: 'implement',
                attempt: 1,
                stepTitle: 'Implementacja',
                code: 'commit-failed',
                paths: ['src/booking/slots.ts'],
              },
            ],
          }),
          held('attempt-records-unreadable'),
          held('branch-protected', { branch: BRANCH }),
          held('operation-in-progress'),
          held('branch-detached'),
        ],
      }),
    ),
  'behind-warnings': () =>
    statusOf(
      previewOf({
        consequences: [
          {
            kind: 'documents-pending',
            requiresConfirmation: false,
            summary: '2 pending',
            count: 2,
          },
          {
            kind: 'shared-checkout',
            requiresConfirmation: false,
            summary: 'Shared checkout',
            specIds: ['spec-2'],
          },
          {
            kind: 'project-home',
            requiresConfirmation: true,
            summary: 'Project Home changes',
            paths: ['.nevo/config.yaml', '.nevo/workflows/task.yaml'],
            count: 2,
            definitionsChanged: true,
            pinnedRuns: [
              { specId: SPEC_ID, taskId: 'task-4', workflowId: 'task', state: 'running' },
            ],
          },
        ],
      }),
    ),
  'refused-not-configured': () =>
    statusOf(
      previewOf({
        relation: undefined,
        integration: undefined,
        blockers: [
          {
            kind: 'integration-target-missing',
            summary: 'No integration branch',
            reason: 'git.integrationTargetBranch is not set.',
            remedy: 'Set it in .nevo/config.yaml.',
          },
        ],
      }),
    ),
  'refused-missing': () =>
    statusOf(
      previewOf({
        relation: undefined,
        blockers: [
          {
            kind: 'integration-branch-not-found',
            summary: 'There is no branch main.',
            reason: 'Neither the remote nor this repository has it.',
            remedy: 'Fetch, or create it locally.',
          },
        ],
      }),
    ),
  updating: () => openOf(operationOf({ stage: 'merge-initiated', conflicts: [] })),
  conflicts: () => openOf(operationOf(), readinessOf(CONFLICTS, [])),
  'many-conflicts': () => openOf(operationOf({ conflicts: MANY }), readinessOf(MANY, [])),
  resolving: () =>
    openOf(
      operationOf({ resolvers: [resolver] }),
      readinessOf(
        CONFLICTS,
        CONFLICTS.slice(0, 2).map((file) => file.path),
        { turnRunning: true },
      ),
    ),
  ready: () =>
    openOf(
      operationOf({ resolvers: [resolver] }),
      readinessOf(CONFLICTS, 'all', {
        outsideChanges: [
          { path: 'src/Persistence/OutboxWriter.cs', change: 'modified', present: true },
        ],
      }),
    ),
  /** The text conflicts resolved; the binary, delete/modify and rename ones wait for a choice. */
  'choose-version': () =>
    openOf(
      operationOf({ resolvers: [resolver] }),
      readinessOf(
        CONFLICTS,
        CONFLICTS.filter((file) => file.kind === 'content').map((file) => file.path),
      ),
    ),
  /** The renamed file alone is left to choose. */
  'choose-renamed': () =>
    openOf(
      operationOf({ resolvers: [resolver] }),
      readinessOf(
        CONFLICTS,
        CONFLICTS.filter((file) => file.kind !== 'rename').map((file) => file.path),
      ),
    ),
  'agent-limit': () =>
    openOf(
      operationOf({ resolvers: [resolver] }),
      readinessOf(
        CONFLICTS,
        CONFLICTS.slice(0, 2).map((file) => file.path),
      ),
    ),
  'blocked-markers': () =>
    openOf(
      operationOf({ resolvers: [resolver] }),
      readinessOf(
        CONFLICTS,
        CONFLICTS.slice(2).map((file) => file.path),
      ),
    ),
  'blocked-index': () =>
    openOf(
      operationOf({ resolvers: [resolver] }),
      readinessOf(CONFLICTS, 'all', {
        outsideChanges: [
          { path: 'src/Persistence/OutboxWriter.cs', change: 'staged', present: true },
        ],
      }),
    ),
  /** Git merged, and SpecFlow ended before it recorded that. */
  unconfirmed: () =>
    openOf(operationOf({ conflicts: [], reason: 'merge-unconfirmed' }), readinessOf([], 'all')),
  recovery: () =>
    openOf(operationOf({ stage: 'recovery-required', reason: 'process-gone' }), undefined),
  /** Someone committed the merge with plain Git: Check again records it. */
  'concluded-outside': () => openOf(operationOf(), undefined, 'concluded-outside'),
  'long-names': () =>
    openOf(
      operationOf({
        branch: LONG_BRANCH,
        conflicts: LONG_CONFLICTS,
        resolvers: [{ ...resolver, agents: [{ provider: 'claude', model: LONG_MODEL }] }],
      }),
      readinessOf(LONG_CONFLICTS, []),
    ),
} satisfies Record<string, () => BranchUpdateStatusView>;

/**
 * The status of a project with a remote: the preview compares with `origin/main`, and an agent that
 * holds the branch blocks the update as it blocks the push.
 */
const withRemote = (
  status: BranchUpdateStatusView,
  remote: RemoteScenario | undefined,
): BranchUpdateStatusView =>
  remote !== undefined && status.kind === 'preview' && status.preview.integration
    ? {
        ...status,
        preview: {
          ...status.preview,
          integration: PUBLISHED_INTEGRATION,
          ...(remote === 'agent-working' ? { blockers: [AGENT_TURN] } : {}),
        },
      }
    : status;

export type BranchUpdateScenario = keyof typeof branchUpdateScenarios;

export function refusal(status: 409, body: BranchUpdateErrorBody): ApiError {
  return new ApiError({
    kind: 'conflict',
    operation: 'specs.branchUpdate.command',
    outcome: 'not-applied',
    retryable: false,
    code: body.code,
    cause: new HttpClientError(body.error, { kind: 'http', status, data: body }),
  });
}

/** Every command the fake received, in order, with its input. */
export interface BranchUpdateCall {
  readonly name: string;
  readonly input?: unknown;
}

/**
 * An in-memory Runtime of one branch update. `refuse` makes a command fail once with that body
 * (the Engine's refusal), the way a stale preview or a running Turn refuses.
 */
export function fakeBranchUpdateApi(
  initial: BranchUpdateStatusView,
  options: {
    readonly refuse?: Partial<Record<string, BranchUpdateErrorBody>>;
    readonly calls?: BranchUpdateCall[];
    /**
     * Receives `endTurn` (the resolver's Turn ends, as after Stop agent) and `stage` (a file is
     * staged outside SpecFlow: in the editor, by the agent), `write` (somebody changes a file of
     * the merge) and `moveTo` (the branch is in another state from the next read on).
     */
    readonly control?: {
      endTurn?: () => void;
      stage?: (path: string) => void;
      write?: (path: string) => void;
      moveTo?: (next: BranchUpdateStatusView) => void;
    };
    /** An update merges without a conflict. */
    readonly merges?: boolean;
    /** An update never answers and is at this stage of its journal; `undefined`: it still checks. */
    readonly runsAt?: { readonly stage: BranchUpdateOperation['stage'] | undefined };
    /** The branch's own commits (`main..HEAD`), when not the default fixture. */
    readonly commits?: readonly BranchCommit[];
    /** The commits of the other ranges, when not the default fixture. */
    readonly lists?: Partial<Record<Exclude<BranchCommitRange, 'branch'>, readonly BranchCommit[]>>;
    /** What the branch has that the integration branch does not; without it the read fails. */
    readonly comparison?: () => BranchComparison;
  } = {},
): BranchUpdateApi {
  let status = initial;
  let readiness = initial.kind === 'operation' ? initial.readiness : undefined;
  let branchCommits = options.commits ?? BRANCH_COMMITS;
  const refuse = { ...options.refuse };
  const calls = options.calls ?? [];
  const record = (name: string, input?: unknown) => {
    calls.push({ name, input });
    const body = refuse[name];
    if (body) {
      delete refuse[name];

      throw refusal(409, body);
    }
  };

  const open = () => {
    if (status.kind !== 'operation') {
      throw refusal(409, { error: 'No update', code: 'BRANCH_UPDATE_NOT_FOUND' });
    }

    return status.operation;
  };

  if (options.control) {
    options.control.moveTo = (next) => {
      status = next;
    };

    options.control.endTurn = () => {
      readiness = { ...(readiness ?? readinessOf(CONFLICTS, [])), turnRunning: false };
      status = openOf(open(), readiness);
    };

    options.control.write = (path) => {
      const read = readiness ?? readinessOf(CONFLICTS, []);
      readiness = {
        ...read,
        conflicts: read.conflicts.map((state) =>
          state.path === path ? { ...state, content: '7'.repeat(64) } : state,
        ),
        reviewFingerprint: fingerprint('7'),
      };
      status = openOf(open(), readiness);
    };

    options.control.stage = (path) => {
      const read = readiness ?? readinessOf(CONFLICTS, []);
      const conflicts = read.conflicts.map((state) =>
        state.path === path
          ? { ...state, resolution: 'resolved' as const, unmerged: false }
          : state,
      );
      readiness = {
        ...read,
        conflicts,
        choiceRequired: read.choiceRequired.filter((entry) => entry !== path),
        reviewFingerprint: fingerprint('9'),
      };
      status = openOf(open(), readiness);
    };
  }

  const abortReport = (): BranchUpdateAbortReport => {
    const operation = { ...open(), stage: 'aborted' as const, outcome: 'aborted' as const };
    status = statusOf(previewOf());
    readiness = undefined;

    return {
      operation,
      headRestored: true,
      mergeStateCleared: true,
      untrackedLeft: ['src/Persistence/OutboxWriter.generated.cs'],
      modifiedLeft: [],
    };
  };

  return {
    // This Runtime has the branch of one Specification.
    statusByName: () => Promise.reject(new Error('No branch by its name')),
    updateByName: () => Promise.reject(new Error('No branch by its name')),
    status: (_specId, _signal, from) =>
      Promise.resolve(
        from === 'upstream' && status.kind === 'preview'
          ? {
              ...status,
              preview: {
                ...previewOf({
                  integration: UPSTREAM,
                  ...(status.preview.replacedHere ? { replacedHere: true as const } : {}),
                }),
                relation: {
                  ahead: 5,
                  behind: 2,
                  upToDate: false,
                  mergeBase: MERGE_BASE,
                  bothSides: { count: 1, paths: ['Directory.Packages.props'] },
                },
              },
            }
          : status,
      ),
    stage: (_specId, operationId) =>
      Promise.resolve(
        options.runsAt
          ? {
              operationId,
              running: true,
              ...(options.runsAt.stage === undefined ? {} : { stage: options.runsAt.stage }),
            }
          : status.kind === 'operation' && status.operation.operationId === operationId
            ? { operationId, stage: status.operation.stage, running: false }
            : { operationId, running: false },
      ),
    update: async (_specId, input) => {
      record('update', input);
      if (options.runsAt) {
        return new Promise<never>(() => undefined);
      }

      const operation = operationOf({
        operationId: input.operationId,
        base: input.base,
        ...(input.from === 'upstream' ? { integration: UPSTREAM } : {}),
        ...(options.merges ? { stage: 'completed', outcome: 'merged', conflicts: [] } : {}),
      });
      if (options.merges) {
        const merged = branchUpdateScenarios['up-to-date']();
        status =
          merged.kind === 'preview'
            ? { ...merged, preview: { ...merged.preview, fingerprint: fingerprint('8') } }
            : merged;

        return Promise.resolve({ kind: 'operation', operation });
      }

      readiness = readinessOf(CONFLICTS, []);
      status = openOf(operation, readiness);

      return Promise.resolve({ kind: 'operation', operation });
    },
    readiness: (_specId, _operationId, { include, accept }) => {
      const read = readiness ?? readinessOf(CONFLICTS, []);
      const conflicts = read.conflicts.map((state) =>
        state.resolution === 'choice-required' && accept.includes(state.path)
          ? { ...state, resolution: 'accepted' as const }
          : state,
      );
      const base = {
        ...read,
        conflicts,
        choiceRequired: conflicts
          .filter((state) => state.resolution === 'choice-required')
          .map((state) => state.path),
        acceptedAsIs: conflicts
          .filter((state) => state.resolution === 'accepted')
          .map((state) => state.path),
      };
      const outside = base.outsideChanges.filter(
        (change) => change.change === 'staged' || !include.includes(change.path),
      );
      const included = [
        ...base.included,
        ...base.outsideChanges.filter(
          (change) => change.change !== 'staged' && include.includes(change.path),
        ),
      ];

      const choices = included.length - read.included.length + base.acceptedAsIs.length;
      // As the Engine: a choice naming what it cannot take is never ready.
      const invalidAccept = accept.filter((path) => !base.acceptedAsIs.includes(path));

      return Promise.resolve({
        ...base,
        outsideChanges: outside,
        included,
        invalidAccept,
        ready:
          !base.turnRunning &&
          base.markersRemaining.length === 0 &&
          base.choiceRequired.length === 0 &&
          outside.length === 0 &&
          invalidAccept.length === 0,
        // What the owner reviews changes with what is included and kept.
        reviewFingerprint:
          choices === 0
            ? base.reviewFingerprint
            : fingerprint(`${base.reviewFingerprint.slice(0, 2)}${String(choices)}`),
      });
    },
    continue: async (_specId, _operationId, input) => {
      record('continue', input);

      const operation = { ...open(), stage: 'completed' as const, outcome: 'merged' as const };
      // The merge commit Continue made tops the branch's history.
      branchCommits = [
        {
          ...commit(0, `Merge branch '${INTEGRATION}' into ${operation.branch}`, {
            action: 'branch-update',
            integration: { branch: INTEGRATION },
            conflicts: operation.conflicts.length,
            resolvers: operation.resolvers.map((record) => ({
              sessionId: record.sessionId,
              agents: record.agents,
            })),
          }),
          merge: true,
        },
        ...branchCommits,
      ];
      status = statusOf(
        previewOf({
          relation: {
            ahead: 13,
            behind: 0,
            upToDate: true,
            mergeBase: MERGE_BASE,
            bothSides: { count: 0, paths: [] },
          },
        }),
      );

      return Promise.resolve(operation);
    },
    abort: async (_specId, _operationId, input) => {
      record('abort', input);

      return Promise.resolve(abortReport());
    },
    recover: async (_specId, operationId) => {
      record('recover', { operationId });

      readiness = readinessOf(CONFLICTS, []);
      status = openOf({ ...open(), stage: 'conflicts' }, readiness);

      return Promise.resolve(open());
    },
    resolver: async (_specId, _operationId, input) => {
      record('resolver', input);

      const operation = { ...open(), resolvers: [resolver] };
      readiness = { ...(readiness ?? readinessOf(CONFLICTS, [])), turnRunning: true };
      status = openOf(operation, readiness);

      return Promise.resolve({
        operation,
        sessionId: RESOLVER_SESSION,
        turnId: 'turn-1',
        session: input.session.kind === 'fresh' ? 'fresh' : 'reuse',
      });
    },
    stopAndAbort: async (_specId, _operationId, input) => {
      record('stopAndAbort', input);

      return Promise.resolve(abortReport());
    },
    commits: (_specId, input) => {
      const listed =
        input.range === 'branch'
          ? branchCommits
          : (options.lists?.[input.range] ?? (input.range === 'incoming' ? INCOMING : []));
      const q = input.q?.toLowerCase();
      const all = q
        ? listed.filter((one) =>
            [one.sha, one.subject, one.author.name].some((text) => text.toLowerCase().includes(q)),
          )
        : listed;
      const start = input.cursor ? Number(input.cursor) : 0;
      const limit = input.limit ?? 50;
      const page = all.slice(start, start + limit);
      const next = start + limit < all.length ? String(start + limit) : undefined;

      return Promise.resolve({
        range: input.range,
        ...(input.range === 'branch' || input.range === 'incoming'
          ? {
              integration: {
                branch: INTEGRATION,
                commit:
                  (status.kind === 'operation' ? status.operation : status.preview).integration
                    ?.commit ?? sha('b2'),
              },
            }
          : {}),
        head: sha('a1'),
        total: all.length,
        commits: [...page],
        ...(next ? { nextCursor: next } : {}),
        canViewChanges: true,
      });
    },
    comparison: () =>
      options.comparison
        ? Promise.resolve(options.comparison())
        : Promise.reject(new Error('No comparison in this fixture')),
  };
}

/** The agent the fixture commits and the resolver ran with, as the catalogue names it. */
const CLAUDE_CODE: ProviderDescriptor = {
  ...claudeDescriptor,
  models: [
    ...claudeDescriptor.models,
    {
      modelId: 'claude-opus-4-7',
      title: 'Opus 4.7',
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
  ],
};
/** The provider catalogue the stories' agents are named from ("Claude · Opus 4.7"). */
export const PROVIDERS = [
  CLAUDE_CODE,
  ...managedProviders.filter((provider) => provider.providerId !== 'claude'),
];

/** The resolver Session after its Turn ended without completing, as the Runtime returns it. */
export function stoppedSession(
  how: 'failed' | 'interrupted',
  error?: SessionSnapshot['entries'][number]['error'],
): SessionSnapshot {
  const base = sessionFixture();

  return {
    ...base,
    session: { ...base.session, sessionId: RESOLVER_SESSION, providerId: 'claude' },
    entries: [
      {
        id: '00000000-0000-4000-8000-0000000000aa',
        turnId: RESOLVER_TURN,
        ordinal: 1,
        revision: 1,
        kind: 'outcome',
        createdAt: AT,
        text: { text: how, complete: true },
        ...(error ? { error } : {}),
      },
    ],
  };
}

/** Its Turn failed on the provider's usage limit, which resets at `resetsAt`. */
export const limitStoppedSession = (resetsAt: string): SessionSnapshot =>
  stoppedSession('failed', {
    code: 'PROVIDER_ERROR',
    message: 'Usage limit reached.',
    reason: 'provider-limit',
    limit: { kind: 'usage', resetsAt },
  });

/** The resolver Session while its Turn runs. */
export function workingSession(): SessionSnapshot {
  const base = sessionFixture();

  return {
    ...base,
    session: { ...base.session, sessionId: RESOLVER_SESSION, providerId: 'claude' },
    activeTurn: {
      turnId: '00000000-0000-4000-8000-0000000000ac',
      state: 'active',
      revision: 1,
      startedAt: AT,
    },
  };
}

/** The uncommitted files while a merge waits: they hold what its readiness says. */
const mergeOnDisk = (
  api: BranchUpdateApi,
): Pick<CommitChangesApi, 'worktreeManifest' | 'worktreePatches'> => ({
  worktreeManifest: async (specId: string) => {
    const status = await api.status(specId);
    const files = status.kind === 'operation' ? status.readiness : undefined;

    return fakeWorktree(
      [...(files?.conflicts ?? []), ...(files?.outsideChanges ?? [])].map(({ path, content }) => ({
        path,
        content,
      })),
    );
  },
  worktreePatches: (_specId, { files }) =>
    Promise.resolve({
      files: files.map(({ path }) => {
        const patch = samplePatch(fakeChangedFile(path));

        return { path, state: 'patch' as const, patch, bytes: patch.length };
      }),
    }),
});

/** The app's services with the fake branch update and the story provider catalogue. */
export function branchUpdateServices(
  api: BranchUpdateApi,
  /** The resolver Session's snapshot; `pending` never answers (Stop agent stays Stopping). */
  resolverSession?: SessionSnapshot | 'pending',
  /** What the cancellation of the resolver's Turn does (Stop agent). */
  cancel?: () => void,
  /** The project's Git remote; without it there is none. */
  remote: BranchRemoteApi = fakeBranchRemoteApi(undefined),
) {
  const defaults = createSpecFlowAppServices();

  return createSpecFlowAppServices({
    branchUpdateApi: api,
    branchRemoteApi: remote,
    commitChangesApi: { ...defaults.commitChangesApi, ...mergeOnDisk(api) },
    checkoutGitApi: checkoutOf(api),
    changeRequestsApi: {
      ...defaults.changeRequestsApi,
      list: () => Promise.resolve({ status: 'unavailable', reason: 'switched-off' }),
    },
    managedSessionsApi: {
      ...defaults.managedSessionsApi,
      providers: () => Promise.resolve({ items: PROVIDERS }),
      providerLimits: () => Promise.resolve(providerLimitsScenario('typical')),
      snapshot: () =>
        resolverSession === 'pending'
          ? new Promise<never>(() => undefined)
          : resolverSession
            ? Promise.resolve(resolverSession)
            : Promise.reject(new Error('No Session in this story')),
      cancel: (_sessionId, turnId) => {
        cancel?.();

        return Promise.resolve({ turnId });
      },
    },
  });
}

/** The page and the choice on it, without a router: the choice is what the address would say. */
function useRepositoryFixture({
  longNames = false,
  sessions,
  operation,
  onAnswered = () => undefined,
}: RepositoryScreenProps = {}) {
  const { i18n } = useTranslation();
  const [asked, setAsked] = useState<Selection>({});
  const page = useRepositoryPage(SPEC_ID, {
    sessions: sessions ?? [
      {
        id: RESOLVER_SESSION,
        title: longNames ? LONG_SESSION_TITLE : SESSION_TITLE[i18n.language === 'pl' ? 'pl' : 'en'],
        providerId: 'claude',
        modelId: 'claude-opus-4-7',
        effort: 'high',
      },
    ],
    links: {
      onOpenSession: () => undefined,
      onOpenDocuments: () => undefined,
      onOpenPullRequest: () => undefined,
      onOpenOverview: () => undefined,
    },
    asked: { operation, onAnswered },
    onShow: setAsked,
  });

  return { page, selection: useRepositorySelection(page.model, page, asked, setAsked) };
}

const REGISTERED = { repositoryName: 'nevo-crm', checkout: { kind: 'linked' as const } };

/** The Repository page as the route composes it, without the workspace around it. */
interface RepositoryScreenProps {
  readonly longNames?: boolean;
  readonly sessions?: readonly ResolverSessionOption[];
  /** What another page asked for with a link. */
  readonly operation?: 'update' | 'create';
  readonly onAnswered?: () => void;
  /** What a test puts beside the page, where the workspace has the changes. */
  readonly beside?: (page: RepositoryPageState) => ReactNode;
}

export function RepositoryScreenFixture(props: RepositoryScreenProps) {
  return (
    <AppWorkspaceProvider>
      <RepositoryScreen {...props} />
    </AppWorkspaceProvider>
  );
}

function RepositoryScreen(props: RepositoryScreenProps) {
  const { page, selection } = useRepositoryFixture(props);

  return (
    <div className="max-w-md p-4">
      <RepositoryContent
        page={page}
        selection={selection}
        registered={
          props.longNames
            ? {
                ...REGISTERED,
                repositoryName: 'nevo-customer-relationship-management-platform-monorepo',
              }
            : REGISTERED
        }
        title="Single sign-on"
      />
      {props.beside?.(page)}
    </div>
  );
}

/** The branch moved: a preview has another fingerprint, whatever else it says. */
const readAgain = (status: BranchUpdateStatusView): BranchUpdateStatusView =>
  status.kind === 'preview'
    ? { ...status, preview: { ...status.preview, fingerprint: fingerprint('7') } }
    : status;

/** The checkout that goes with the branch: its merge while it is open, and the files that wait. */
const checkoutOf = (branches: BranchUpdateApi): CheckoutGitApi => ({
  state: async (specId) => {
    const status = await branches.status(specId);
    const { branch = BRANCH } = status.kind === 'preview' ? status.preview : status.operation;
    const waiting =
      status.kind === 'preview'
        ? status.preview.blockers.flatMap(({ kind, paths }) =>
            kind === 'uncommitted-changes' ? (paths ?? []) : [],
          )
        : [];

    return {
      git: 'on',
      canCommit: true,
      canViewWorktree: true,
      branch,
      revision: 'r1',
      files: waiting.map((path) => ({ path, status: 'M', kind: 'outside' })),
      attempts: [],
      waits: {},
      ...(status.kind === 'operation'
        ? { operation: { kind: 'merge', startedBy: 'specflow' } }
        : {}),
    };
  },
  commit: () => Promise.reject(new Error('Nothing is committed in this story')),
});

/** One scenario of the branch update on the Repository screen, in English or Polish. */
export function BranchUpdateFixture({
  scenario,
  locale = 'en',
  historyOpen = false,
  later,
  runsAt,
}: {
  readonly scenario: BranchUpdateScenario;
  /** Update branch runs and stays at this stage. */
  readonly runsAt?: { readonly stage: BranchUpdateOperation['stage'] | undefined };
  /** What the window finds when it gets the focus back: a new preview, also of the same scenario. */
  readonly later?: BranchUpdateScenario;
  readonly locale?: 'en' | 'pl';
  readonly historyOpen?: boolean;
}) {
  const [queryClient] = useState(() => createSpecFlowQueryClient());
  const [control] = useState<{ moveTo?: (next: BranchUpdateStatusView) => void }>({});
  useEffect(() => {
    if (!later) {
      return undefined;
    }

    // The branch moved meanwhile, and what the screen shows is old enough to be read again.
    const onFocus = () => {
      control.moveTo?.(readAgain(branchUpdateScenarios[later]()));
      void queryClient.invalidateQueries({ queryKey: branchUpdateKeys.all(SPEC_ID) });
    };

    window.addEventListener('visibilitychange', onFocus);

    return () => window.removeEventListener('visibilitychange', onFocus);
  }, [later, control, queryClient]);
  const services = useMemo(() => {
    const services = branchUpdateServices(
      fakeBranchUpdateApi(branchUpdateScenarios[scenario](), {
        ...(scenario === 'long-names' ? { commits: LONG_COMMITS } : {}),
        control,
        ...(runsAt ? { runsAt } : {}),
      }),
      scenario === 'agent-limit'
        ? limitStoppedSession(LIMIT_RESETS_AT)
        : scenario === 'resolving'
          ? 'pending'
          : undefined,
    );

    // The commit history's View changes is the project Runtime's (the demo has no checkout).
    return historyOpen
      ? {
          ...services,
          runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' as const }) },
        }
      : services;
  }, [scenario, historyOpen, control]);

  return (
    <QueryClientProvider client={queryClient}>
      <TestServicesRouterContext services={services}>
        <StoryLocalization locale={locale}>
          <RepositoryScreenFixture longNames={scenario === 'long-names'} />
          {historyOpen ? (
            <div className="max-w-content-standard border-t border-divider-section">
              <CommitHistoryPanel of={SPEC_ID} onViewChanges={() => undefined} />
            </div>
          ) : null}
        </StoryLocalization>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

/** The Repository page in the app's workspace, with the changes of what is chosen beside it. */
export function RepositoryPageFixture({
  scenario = 'behind',
  remote,
  pushFails,
  locale = 'en',
}: {
  readonly scenario?: BranchUpdateScenario;
  /** The project has a Git remote, in this state. */
  readonly remote?: RemoteScenario;
  /** The next push is refused with it. */
  readonly pushFails?: BranchRemoteErrorBody;
  readonly locale?: 'en' | 'pl';
}) {
  const [queryClient] = useState(() => createSpecFlowQueryClient());
  const services = useMemo(() => {
    const base = branchUpdateServices(
      fakeBranchUpdateApi(withRemote(branchUpdateScenarios[scenario](), remote)),
      undefined,
      undefined,
      fakeBranchRemoteApi(
        remote && remoteScenarios[remote](),
        pushFails ? { pushFails: remoteRefusal(pushFails) } : {},
      ),
    );

    return {
      ...base,
      runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' as const }) },
    };
  }, [scenario, remote, pushFails]);

  return (
    <QueryClientProvider client={queryClient}>
      <TestServicesRouterContext services={services}>
        <StoryLocalization locale={locale}>
          <div className="h-dvh">
            <AppShell navigation={<div className="p-4">SpecFlow</div>}>
              <AppWorkspaceProvider>
                <RepositoryWorkspace />
              </AppWorkspaceProvider>
            </AppShell>
          </div>
        </StoryLocalization>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

function RepositoryWorkspace() {
  const { page, selection } = useRepositoryFixture();

  return (
    <FileReviewProvider page={page} selection={selection}>
      <AppWorkspace fit="available" split="balanced" primaryMaxPx={selection.pageWidth}>
        <AppWorkspace.Primary header={<WorkspaceHeader title="Single sign-on" />}>
          <AppContent className="w-full">
            <AppWorkspaceBody scroll="area">
              <RepositoryContent
                page={page}
                selection={selection}
                registered={REGISTERED}
                title="Single sign-on"
              />
            </AppWorkspaceBody>
          </AppContent>
        </AppWorkspace.Primary>
        {selection.isSplit ? (
          <AppWorkspace.Secondary header={<DetailHeader of={SPEC_ID} shown={selection.shown} />}>
            <DetailBody
              of={SPEC_ID}
              shown={selection.shown}
              openKey={selection.openKey}
              onMovedBranch={page.readAgain}
            />
          </AppWorkspace.Secondary>
        ) : null}
      </AppWorkspace>
    </FileReviewProvider>
  );
}
