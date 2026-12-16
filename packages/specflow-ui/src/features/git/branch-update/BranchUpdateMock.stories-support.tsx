import { Typography } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { startCatalogueFromProviders } from '../../sessions';
import { managedProviders } from '../../sessions/start/catalogue/providerDescriptors.stories-support';
import type { RepoContext } from '../../specs/read-model';
import { RepositoryView, type RepositoryWorkingTree } from '../views/RepositoryView';
import {
  AbortDialog,
  BranchStatus,
  BranchUpdatePreviewDialog,
  ResolveWithAgentDialog,
  StartPointDialog,
  StopAndAbortDialog,
  type BranchUpdateMockState,
  type Commit,
  type ConflictFile,
  type PreviewConsequences,
  type Resolver,
  type SkippedFile,
} from './BranchUpdateMock';

/*
 * TEMPORARY MOCK (#264): static fixtures of the branch update in the Repository screen. The
 * Repository panel is the real `RepositoryView`; the branch status and the open update are mocked.
 * Every fact of the screen follows the scenario (a merge in progress is never Clean).
 */

export const INTEGRATION = 'main';
export const BRANCH = 'feature/nevo-3-single-sign-on';

type Locale = 'en' | 'pl';

const REPO: RepoContext = {
  branch: BRANCH,
  baseBranch: INTEGRATION,
  uncommittedCount: 0,
  repositoryName: 'nevo-crm',
  linkedPr: { number: 128, title: 'Single sign-on for project members' },
  freshness: 'fresh',
};

const COMMITS: readonly Commit[] = [
  { sha: '9c1e2f4', subject: 'feat(billing): prorate seat changes mid-cycle (#412)' },
  { sha: '41ab7d0', subject: 'fix(identity): keep the return URL after a session refresh (#409)' },
  { sha: 'e07c3b9', subject: 'build(deps): bump the npm-minor-patch group (#407)' },
  { sha: '5d2a8e1', subject: 'refactor(persistence): split the outbox writer (#405)' },
  { sha: 'b88f310', subject: 'docs(identity): document enterprise sign-in providers (#401)' },
];

const CONFLICTS: readonly ConflictFile[] = [
  { path: 'src/Persistence/Inbox.cs', kind: 'content', resolved: false },
  { path: 'src/Persistence/Outbox.cs', kind: 'content', resolved: false },
  { path: 'Directory.Packages.props', kind: 'content', resolved: false },
  { path: 'docs/assets/sign-in-flow.png', kind: 'binary', resolved: false },
  { path: 'src/Identity/LegacyTokenStore.cs', kind: 'delete-modify', resolved: false },
  {
    path: 'src/Identity/Providers/Saml/EnterpriseSamlProvider.cs',
    from: 'src/Identity/Providers/EnterpriseSaml.cs',
    kind: 'rename',
    resolved: false,
  },
];

/** Several hundred conflicts: a long-lived branch against a large integration change. */
const MANY: readonly ConflictFile[] = Array.from({ length: 412 }, (_, index) => ({
  path: `src/Modules/Module${String(Math.floor(index / 12) + 1).padStart(2, '0')}/Handlers/Handler${String((index % 12) + 1).padStart(2, '0')}.cs`,
  kind: 'content' as const,
  resolved: false,
}));

const resolved = (files: readonly ConflictFile[], open: readonly string[] = []) =>
  files.map((file) => ({ ...file, resolved: !open.includes(file.path) }));

const OUTSIDE = ['src/Persistence/OutboxWriter.cs', 'tests/Persistence.Tests/OutboxTests.cs'];

const PREVIEW: PreviewConsequences = { behind: 5, bothSides: 3 };

const WARNINGS: PreviewConsequences = {
  ...PREVIEW,
  otherSpecs: ['Audit log export'],
  stashes: [
    {
      name: 'Implementation · attempt 2 · 3 files',
      paths: [
        'src/Persistence/Outbox.cs',
        'src/Persistence/OutboxWriter.cs',
        'tests/Persistence.Tests/OutboxTests.cs',
      ],
    },
  ],
  projectHome: {
    paths: ['.nevo/config.yaml', '.nevo/workflows/task.yaml'],
    runs: ['Task T-04 · Implementation', 'Task T-06 · Review'],
  },
};

const SKIPPED: readonly SkippedFile[] = [
  'src/Agents/AskAgent.cs',
  'src/Agents/AskAgentBroker.cs',
  'src/Agents/Routing.cs',
  'src/Sessions/TurnAdmission.cs',
  'src/Sessions/TurnClaims.cs',
  'src/Ui/AskAgentPanel.tsx',
  'tests/Agents.Tests/AskAgentTests.cs',
  'tests/Agents.Tests/RoutingTests.cs',
  'tests/Sessions.Tests/TurnAdmissionTests.cs',
  'docs/agents/ask-agent.md',
  'docs/agents/routing.md',
  'Directory.Packages.props',
].map((path) => ({ path, dropped: 0 }));

/** An upstream that holds only part of F's work: 3 of its 12 files differ from main. */
const PARTIAL: readonly SkippedFile[] = SKIPPED.map((file) =>
  file.path === 'src/Agents/Routing.cs'
    ? { ...file, dropped: 14 }
    : file.path === 'src/Sessions/TurnClaims.cs'
      ? { ...file, dropped: 3 }
      : file.path === 'tests/Agents.Tests/RoutingTests.cs'
        ? { ...file, dropped: 27 }
        : file,
);

/** Scenarios in the order the owner meets them. */
export const branchUpdateScenarios = [
  'up-to-date',
  'behind',
  'behind-advanced',
  'behind-blocked',
  'preview',
  'preview-warnings',
  'preview-stale',
  'updating',
  'start-point',
  'start-point-partial',
  'start-point-confirmed',
  'refused-not-configured',
  'refused-missing',
  'conflicts',
  'resolve-with-agent',
  'resolving-locally',
  'resolving',
  'stop-and-abort',
  'stopping',
  'stop-failed',
  'agent-stopped',
  'abort-confirm',
  'agent-crashed',
  'agent-limit',
  'many-conflicts',
  'ready',
  'ready-confirmed',
  'blocked-markers',
  'blocked-turn',
  'blocked-index',
  'recovery',
  'completed',
  'aborted',
] as const;

export type BranchUpdateScenario = (typeof branchUpdateScenarios)[number];

const AGENT_NAME = 'Claude Code · Opus 4.7';

const CATALOGUE = startCatalogueFromProviders(managedProviders);

/** Fixture data a person would have typed in their language: the resolving Session's title. */
const sessionTitle = {
  en: 'Resolve conflicts with main',
  pl: 'Rozwiąż konflikty z main',
} as const;

function stateOf(scenario: BranchUpdateScenario, agent: Resolver): BranchUpdateMockState {
  const behind = (extra: Partial<Extract<BranchUpdateMockState, { kind: 'behind' }>> = {}) =>
    ({ kind: 'behind', bothSides: 3, commits: COMMITS, blockers: [], ...extra }) as const;
  const partway = resolved(
    CONFLICTS,
    CONFLICTS.slice(2).map((file) => file.path),
  );
  const half = resolved(
    CONFLICTS,
    CONFLICTS.slice(3).map((file) => file.path),
  );

  switch (scenario) {
    case 'up-to-date':
      return { kind: 'up-to-date' };
    case 'behind':
    case 'preview':
    case 'preview-warnings':
    case 'preview-stale':
    case 'updating':
      return behind();
    case 'behind-advanced':
      return behind({ bothSides: 553, startPoint: true, advancedOpen: true });
    case 'start-point':
    case 'start-point-partial':
    case 'start-point-confirmed':
      return behind({ bothSides: 553, startPoint: true });
    case 'behind-blocked':
      return behind({
        blockers: [
          { kind: 'uncommitted', count: 3 },
          { kind: 'agent-running' },
          { kind: 'closing' },
          { kind: 'git-operation' },
        ],
      });
    case 'refused-not-configured':
      return { kind: 'refused', reason: 'not-configured', candidates: ['main', 'develop'] };
    case 'refused-missing':
      return { kind: 'refused', reason: 'missing-ref' };
    case 'conflicts':
    case 'resolve-with-agent':
      return { kind: 'conflicts', conflicts: CONFLICTS };
    case 'resolving-locally':
      return { kind: 'conflicts', conflicts: CONFLICTS, local: true };
    case 'resolving':
    case 'stop-and-abort':
      return { kind: 'resolving', conflicts: partway, resolver: agent };
    case 'stopping':
      return { kind: 'resolving', conflicts: partway, resolver: agent, stop: 'stopping' };
    case 'stop-failed':
      return { kind: 'resolving', conflicts: partway, resolver: agent, stop: 'failed' };
    case 'agent-stopped':
    case 'abort-confirm':
      return { kind: 'agent-stopped', conflicts: partway, resolver: agent, cause: 'owner' };
    case 'blocked-turn':
      return { kind: 'resolving', conflicts: resolved(CONFLICTS), resolver: agent };
    case 'agent-crashed':
      return { kind: 'agent-stopped', conflicts: half, resolver: agent, cause: 'crashed' };
    case 'agent-limit':
      return {
        kind: 'agent-stopped',
        conflicts: half,
        resolver: agent,
        cause: 'limit',
        resetsAt: '14:00',
      };
    case 'many-conflicts':
      return { kind: 'conflicts', conflicts: MANY };
    case 'ready':
      return { kind: 'review', conflicts: resolved(CONFLICTS), resolver: agent, outside: OUTSIDE };
    case 'ready-confirmed':
      return {
        kind: 'review',
        conflicts: resolved(CONFLICTS),
        resolver: agent,
        outside: OUTSIDE,
        included: OUTSIDE,
        reviewed: true,
      };
    case 'blocked-markers':
      return {
        kind: 'review',
        conflicts: resolved(CONFLICTS, [
          'src/Persistence/Outbox.cs',
          'docs/assets/sign-in-flow.png',
        ]),
        outside: [],
      };
    case 'blocked-index':
      return {
        kind: 'review',
        conflicts: resolved(CONFLICTS),
        outside: [],
        indexChanged: ['src/Billing/SeatProration.cs'],
      };
    case 'recovery':
      return { kind: 'recovery' };
    case 'completed':
      return {
        kind: 'completed',
        sha: '7f3a9c2',
        subject: `spec(update): merge ${INTEGRATION} into ${BRANCH}`,
        conflicts: CONFLICTS.length,
        resolver: agent,
      };
    case 'aborted':
      return { kind: 'aborted', sha: '3e81b0d' };
  }
}

/** The screen's facts for the scenario: one source, so the panel never contradicts the update. */
function screenOf(scenario: BranchUpdateScenario, state: BranchUpdateMockState) {
  const conflicts =
    state.kind === 'conflicts' ||
    state.kind === 'resolving' ||
    state.kind === 'review' ||
    state.kind === 'agent-stopped'
      ? state.conflicts.length
      : 0;
  const outside = state.kind === 'review' ? state.outside.length : 0;
  const repo: RepoContext =
    scenario === 'refused-not-configured'
      ? (({ baseBranch: _base, ...rest }) => rest)(REPO)
      : scenario === 'behind-blocked'
        ? { ...REPO, uncommittedCount: 3 }
        : REPO;
  const workingTree: RepositoryWorkingTree | undefined =
    conflicts > 0
      ? { state: 'merge', count: conflicts + outside }
      : state.kind === 'recovery'
        ? { state: 'merge', count: CONFLICTS.length }
        : undefined;
  const counts =
    state.kind === 'up-to-date'
      ? { ahead: 12, behind: 0 }
      : state.kind === 'completed'
        ? { ahead: 13, behind: 0 }
        : { ahead: 12, behind: 5 };

  return { repo, workingTree, counts };
}

function Screen({
  scenario,
  locale,
}: {
  readonly scenario: BranchUpdateScenario;
  readonly locale: Locale;
}) {
  const { t } = useTranslation();
  const agent: Resolver = { agent: AGENT_NAME, session: sessionTitle[locale] };
  const state = stateOf(scenario, agent);
  const { repo, workingTree, counts } = screenOf(scenario, state);
  const startPoint =
    scenario === 'start-point' ||
    scenario === 'start-point-partial' ||
    scenario === 'start-point-confirmed';

  return (
    <div className="grid gap-4 px-4 py-6 sm:px-8">
      <Typography as="h1" variant="title-lg" className="font-semibold text-content-primary">
        {t('specification.repositoryHeading')}
      </Typography>
      <RepositoryView
        showHeading={false}
        repoContext={{ ...repo, syncStatus: t('git.panel.localOnly') }}
        onGoToChanges={() => undefined}
        branchStatus={
          <BranchStatus
            state={state}
            ahead={counts.ahead}
            behind={counts.behind}
            integration={INTEGRATION}
          />
        }
        {...(workingTree ? { workingTree } : {})}
      />
      {scenario === 'stop-and-abort' ? <StopAndAbortDialog /> : null}
      {scenario === 'abort-confirm' ? <AbortDialog /> : null}
      {scenario === 'resolve-with-agent' ? (
        <ResolveWithAgentDialog count={CONFLICTS.length} catalogue={CATALOGUE} />
      ) : null}
      {scenario === 'preview' ||
      scenario === 'updating' ||
      scenario === 'preview-stale' ||
      scenario === 'preview-warnings' ? (
        <BranchUpdatePreviewDialog
          integration={INTEGRATION}
          branch={BRANCH}
          consequences={scenario === 'preview-warnings' ? WARNINGS : PREVIEW}
          pending={scenario === 'updating'}
          stale={scenario === 'preview-stale'}
        />
      ) : null}
      {startPoint ? (
        <StartPointDialog
          integration={INTEGRATION}
          branch={BRANCH}
          commit="a1b2c3d"
          startedFrom="feature/nevo-2-ask-agent"
          bothSides={{ normal: 553, startPoint: 4 }}
          consented={scenario === 'start-point-confirmed'}
          detailsOpen={scenario === 'start-point-partial'}
          files={scenario === 'start-point-partial' ? PARTIAL : SKIPPED}
          {...(scenario === 'start-point-partial' ? { consequences: WARNINGS } : {})}
        />
      ) : null}
    </div>
  );
}

/** The Repository screen with the mocked branch update, in English or Polish. */
export function BranchUpdateMockFixture({
  scenario,
  locale = 'en',
}: {
  readonly scenario: BranchUpdateScenario;
  readonly locale?: Locale;
}) {
  return (
    <StoryLocalization locale={locale}>
      <Screen scenario={scenario} locale={locale} />
    </StoryLocalization>
  );
}
