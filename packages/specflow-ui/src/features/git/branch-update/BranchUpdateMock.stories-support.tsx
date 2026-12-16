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
  CommitHistory,
  BranchUpdatePreviewDialog,
  ResolveWithAgentDialog,
  StartPointDialog,
  StopAndAbortDialog,
  type BranchCommit,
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

const OWNER = 'Anna Nowak';
const CLAUDE = { provider: 'claude', title: 'Claude Code · Opus 4.7' } as const;
const CODEX = { provider: 'codex', title: 'Codex · GPT-5.5' } as const;

/** A moment `days` before today, at a time of day. */
function at(days: number, hours: number, minutes: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(hours, minutes, 0, 0);

  return date.toISOString();
}

/**
 * The branch's 12 commits not in main (`main..HEAD`) over three days: agent attempts committed
 * under the owner's Git identity (their agent from the trailers), the owner's own commits, the
 * Create and Finish records and an earlier Update from main.
 */
const BRANCH_COMMITS: readonly BranchCommit[] = [
  {
    sha: 'c4e91a7',
    subject: 'feat(identity): map SAML groups to project roles',
    author: OWNER,
    at: at(0, 10, 42),
    kind: 'agent',
    task: 'T-05 · Implementation',
    agent: CLAUDE,
  },
  {
    sha: '8b20f3d',
    subject: 'fix(identity): handle a missing email claim',
    author: OWNER,
    at: at(0, 9, 58),
    kind: 'owner',
  },
  {
    sha: '1f7c5e2',
    subject: 'test(identity): cover SAML assertion replay',
    author: OWNER,
    at: at(0, 9, 15),
    kind: 'agent',
    task: 'T-05 · Review',
    agent: CODEX,
  },
  {
    sha: 'a93d0b6',
    subject: 'spec(record): finish T-04 Implementation',
    author: 'SpecFlow',
    at: at(1, 17, 30),
    kind: 'record',
  },
  {
    sha: '6e1b8c4',
    subject: 'feat(identity): add the enterprise SAML provider',
    author: OWNER,
    at: at(1, 17, 5),
    kind: 'agent',
    task: 'T-04 · Implementation',
    agent: CLAUDE,
  },
  {
    sha: 'd52a7f9',
    subject: 'refactor(identity): extract the token store interface',
    author: OWNER,
    at: at(1, 15, 20),
    kind: 'owner',
  },
  {
    sha: '3c8e4a1',
    subject: `Merge branch '${INTEGRATION}' into ${BRANCH}`,
    author: OWNER,
    at: at(1, 14, 2),
    kind: 'update',
  },
  {
    sha: '9f0d6b3',
    subject: 'feat(identity): sign in with OIDC',
    author: OWNER,
    at: at(1, 11, 40),
    kind: 'agent',
    task: 'T-03 · Implementation',
    agent: CODEX,
  },
  {
    sha: 'b7a2e58',
    subject: 'docs(identity): add the sign-in flow diagram',
    author: OWNER,
    at: at(2, 18, 10),
    kind: 'owner',
  },
  {
    sha: '2d4f9c0',
    subject: 'feat(identity): add the session refresh endpoint',
    author: OWNER,
    at: at(2, 16, 45),
    kind: 'agent',
    task: 'T-02 · Implementation',
    agent: CLAUDE,
  },
  {
    sha: 'e6c13b7',
    subject: 'feat(identity): add the sign-in page',
    author: OWNER,
    at: at(2, 13, 30),
    kind: 'agent',
    task: 'T-01 · Implementation',
    agent: CLAUDE,
  },
  {
    sha: '5a8b2d1',
    subject: 'spec(record): create Single sign-on for project members',
    author: 'SpecFlow',
    at: at(2, 10, 5),
    kind: 'record',
  },
];

/** After Continue: the update's merge commit on top. */
const COMPLETED_COMMITS: readonly BranchCommit[] = [
  {
    sha: '7f3a9c2',
    subject: `Merge branch '${INTEGRATION}' into ${BRANCH}`,
    author: OWNER,
    at: at(0, 11, 20),
    kind: 'update',
  },
  ...BRANCH_COMMITS,
];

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
      return { kind: 'completed' };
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
  historyOpen,
}: {
  readonly scenario: BranchUpdateScenario;
  readonly locale: Locale;
  readonly historyOpen: boolean;
}) {
  const { t } = useTranslation();
  const agent: Resolver = { agent: AGENT_NAME, session: sessionTitle[locale] };
  const state = stateOf(scenario, agent);
  const { repo, workingTree, counts } = screenOf(scenario, state);
  // The history is Git's: unchanged while an update runs; the merge commit joins it on Continue.
  const commits = state.kind === 'completed' ? COMPLETED_COMMITS : BRANCH_COMMITS;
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
        history={{
          title: t('git.history.heading', { count: commits.length }),
          description: t('git.history.notInIntegration', { integration: INTEGRATION }),
          content: <CommitHistory commits={commits} integration={INTEGRATION} />,
        }}
        historyOpen={historyOpen}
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
  historyOpen = false,
}: {
  readonly scenario: BranchUpdateScenario;
  readonly locale?: Locale;
  /** The commit history open where it is a closed section (narrow). */
  readonly historyOpen?: boolean;
}) {
  return (
    <StoryLocalization locale={locale}>
      <Screen scenario={scenario} locale={locale} historyOpen={historyOpen} />
    </StoryLocalization>
  );
}
