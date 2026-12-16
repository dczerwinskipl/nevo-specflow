import { Typography } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import type { RepoContext } from '../../specs/read-model';
import { RepositoryView, type RepositoryWorkingTree } from '../views/RepositoryView';
import {
  BranchStatus,
  BranchUpdateCard,
  BranchUpdatePreviewDialog,
  StartPointDialog,
  StopAndAbortDialog,
  type BranchUpdateMockState,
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

const REPO: RepoContext = {
  branch: BRANCH,
  baseBranch: INTEGRATION,
  uncommittedCount: 0,
  syncStatus: 'Local only',
  repositoryName: 'nevo-crm',
  linkedPr: { number: 128, title: 'Single sign-on for project members' },
  freshness: 'fresh',
};

const COMMITS = [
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
    path: 'src/Identity/Providers/EnterpriseSaml.cs → src/Identity/Providers/Saml/EnterpriseSamlProvider.cs',
    kind: 'rename',
    resolved: false,
  },
];

const resolved = (files: readonly ConflictFile[], open: readonly string[] = []) =>
  files.map((file) => ({ ...file, resolved: !open.includes(file.path) }));

const AGENT: Resolver = {
  agent: 'Claude Code · Opus 4.7',
  session: 'Resolve conflicts with main',
  running: true,
};

const OUTSIDE = ['src/Persistence/OutboxWriter.cs', 'tests/Persistence.Tests/OutboxTests.cs'];

const behind = (extra: Partial<Extract<BranchUpdateMockState, { kind: 'behind' }>> = {}) =>
  ({
    kind: 'behind',
    ahead: 12,
    behind: 5,
    bothSides: 3,
    commits: COMMITS,
    blockers: [],
    ...extra,
  }) as const;

const PREVIEW: PreviewConsequences = { behind: 5, bothSides: 3 };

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

export type BranchUpdateScenario =
  | 'up-to-date'
  | 'behind'
  | 'behind-advanced'
  | 'behind-blocked'
  | 'preview'
  | 'preview-warnings'
  | 'updating'
  | 'conflicts'
  | 'resolving-locally'
  | 'resolving'
  | 'stop-and-abort'
  | 'ready'
  | 'ready-confirmed'
  | 'blocked-markers'
  | 'blocked-turn'
  | 'blocked-index'
  | 'agent-crashed'
  | 'agent-limit'
  | 'start-point'
  | 'start-point-partial'
  | 'start-point-confirmed'
  | 'refused-not-configured'
  | 'refused-missing'
  | 'refused-start-point'
  | 'completed';

export const branchUpdateScenarios: readonly BranchUpdateScenario[] = [
  'up-to-date',
  'behind',
  'behind-advanced',
  'behind-blocked',
  'preview',
  'preview-warnings',
  'updating',
  'conflicts',
  'resolving-locally',
  'resolving',
  'stop-and-abort',
  'ready',
  'ready-confirmed',
  'blocked-markers',
  'blocked-turn',
  'blocked-index',
  'agent-crashed',
  'agent-limit',
  'start-point',
  'start-point-partial',
  'start-point-confirmed',
  'refused-not-configured',
  'refused-missing',
  'refused-start-point',
  'completed',
];

function cardState(scenario: BranchUpdateScenario): BranchUpdateMockState {
  switch (scenario) {
    case 'up-to-date':
      return { kind: 'up-to-date', ahead: 12 };
    case 'behind':
    case 'preview':
    case 'preview-warnings':
    case 'updating':
      return behind();
    case 'behind-advanced':
      return behind({ bothSides: 553, startPoint: 'available', advancedOpen: true });
    case 'start-point':
    case 'start-point-partial':
    case 'start-point-confirmed':
      return behind({ bothSides: 553, startPoint: 'available' });
    case 'behind-blocked':
      return behind({
        blockers: [
          { kind: 'uncommitted', count: 3 },
          { kind: 'agent-running' },
          { kind: 'closing' },
          { kind: 'git-operation' },
        ],
      });
    case 'conflicts':
      return { kind: 'conflicts', conflicts: CONFLICTS };
    case 'resolving-locally':
      return { kind: 'conflicts', conflicts: CONFLICTS, local: true };
    case 'resolving':
    case 'stop-and-abort':
      return {
        kind: 'resolving',
        conflicts: resolved(
          CONFLICTS,
          CONFLICTS.slice(2).map((file) => file.path),
        ),
        resolver: AGENT,
      };
    case 'blocked-turn':
      return { kind: 'resolving', conflicts: resolved(CONFLICTS), resolver: AGENT };
    case 'ready':
      return {
        kind: 'review',
        conflicts: resolved(CONFLICTS),
        resolver: { ...AGENT, running: false },
        outside: OUTSIDE,
      };
    case 'ready-confirmed':
      return {
        kind: 'review',
        conflicts: resolved(CONFLICTS),
        resolver: { ...AGENT, running: false },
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
    case 'agent-crashed':
      return {
        kind: 'agent-stopped',
        conflicts: resolved(
          CONFLICTS,
          CONFLICTS.slice(3).map((file) => file.path),
        ),
        resolver: AGENT,
        cause: 'crashed',
      };
    case 'agent-limit':
      return {
        kind: 'agent-stopped',
        conflicts: resolved(
          CONFLICTS,
          CONFLICTS.slice(3).map((file) => file.path),
        ),
        resolver: AGENT,
        cause: 'limit',
        resetsAt: '14:00',
      };
    case 'refused-not-configured':
      return { kind: 'refused', reason: 'not-configured', candidates: ['main', 'develop'] };
    case 'refused-missing':
      return { kind: 'refused', reason: 'missing-ref' };
    case 'refused-start-point':
      return behind({ bothSides: 553, startPoint: 'unavailable', advancedOpen: true });
    case 'completed':
      return {
        kind: 'completed',
        sha: '7f3a9c2',
        subject: `spec(update): merge ${INTEGRATION} into ${BRANCH}`,
        conflicts: CONFLICTS.length,
        resolver: { ...AGENT, running: false },
      };
  }
}

/** The screen's facts for the scenario: one source, so the panel never contradicts the update. */
function screenOf(scenario: BranchUpdateScenario, state: BranchUpdateMockState) {
  const merge =
    state.kind === 'conflicts' ||
    state.kind === 'resolving' ||
    state.kind === 'review' ||
    state.kind === 'agent-stopped';
  const outside = state.kind === 'review' ? state.outside.length : 0;
  const repo: RepoContext =
    scenario === 'refused-not-configured'
      ? (({ baseBranch: _base, ...rest }) => rest)(REPO)
      : scenario === 'behind-blocked'
        ? { ...REPO, uncommittedCount: 3 }
        : REPO;
  const workingTree: RepositoryWorkingTree | undefined = merge
    ? { state: 'merge', count: CONFLICTS.length + outside }
    : undefined;

  return { merge, repo, workingTree };
}

function Screen({ scenario }: { readonly scenario: BranchUpdateScenario }) {
  const { t } = useTranslation();
  const state = cardState(scenario);
  const { merge, repo, workingTree } = screenOf(scenario, state);
  const status =
    state.kind === 'behind' ? (
      <BranchStatus
        ahead={state.ahead}
        behind={state.behind}
        bothSides={state.bothSides}
        integration={INTEGRATION}
        commits={state.commits}
        {...(state.startPoint ? { startPoint: state.startPoint } : {})}
        blockers={state.blockers}
        advancedOpen={state.advancedOpen ?? false}
      />
    ) : merge ? (
      <BranchStatus
        ahead={12}
        behind={5}
        bothSides={3}
        integration={INTEGRATION}
        commits={COMMITS}
        merging
      />
    ) : undefined;
  // Behind keeps everything in Branch status; any other state is the update's own section.
  const operation =
    state.kind === 'behind' ? undefined : (
      <BranchUpdateCard state={state} integration={INTEGRATION} flat />
    );

  return (
    <div className="grid gap-4 px-4 py-6 sm:px-8">
      <Typography as="h1" variant="title-lg" className="font-semibold text-content-primary">
        {t('specification.repositoryHeading')}
      </Typography>
      <RepositoryView
        showHeading={false}
        repoContext={repo}
        onGoToChanges={() => undefined}
        {...(status ? { branchStatus: status } : {})}
        {...(operation ? { operation } : {})}
        {...(workingTree ? { workingTree } : {})}
      />
      {scenario === 'stop-and-abort' ? <StopAndAbortDialog /> : null}
      {scenario === 'preview' || scenario === 'updating' ? (
        <BranchUpdatePreviewDialog
          integration={INTEGRATION}
          branch={BRANCH}
          consequences={PREVIEW}
          pending={scenario === 'updating'}
        />
      ) : null}
      {scenario === 'preview-warnings' ? (
        <BranchUpdatePreviewDialog
          integration={INTEGRATION}
          branch={BRANCH}
          consequences={{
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
          }}
        />
      ) : null}
      {scenario === 'start-point' ||
      scenario === 'start-point-partial' ||
      scenario === 'start-point-confirmed' ? (
        <StartPointDialog
          integration={INTEGRATION}
          branch={BRANCH}
          commit="a1b2c3d"
          startedFrom="feature/nevo-2-ask-agent"
          bothSides={{ normal: 553, startPoint: 4 }}
          consented={scenario === 'start-point-confirmed'}
          detailsOpen={scenario === 'start-point-partial'}
          files={scenario === 'start-point-partial' ? PARTIAL : SKIPPED}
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
  readonly locale?: 'en' | 'pl';
}) {
  return (
    <StoryLocalization locale={locale}>
      <Screen scenario={scenario} />
    </StoryLocalization>
  );
}
