import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import type { BranchUpdateStatusView } from '@nevo/specflow-contracts/specs';
import {
  AppShell,
  AppWorkspaceProvider,
  Typography,
  useSecondaryNavigation,
  useTheme,
  useWorkspaceCapabilities,
} from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { TestServicesRouterContext } from '../../../test-support/app/TestServicesRouterContext';
import { createSpecificationWorkspaceFixture } from '../../../test-support/specs/workspace/fixtures';
import { createSpecFlowQueryClient } from '../../app/queryClient';
import { StoryLocalization } from '../../i18n/StoryLocalization';
import { TextAction } from '../../shared/actions';
import { SpecificationAggregatePage } from '../../features/specs';
import { specificationKeys } from '../../features/specs/read-model';
import type { RepoContext } from '../../features/specs/read-model';
import { BranchUpdatePanel } from '../../features/git/branch-update/BranchUpdatePanel';
import {
  CommitHistoryLinksProvider,
  useCommitHistoryPanel,
} from '../../features/git/branch-update/CommitHistoryPanel';
import {
  useBranchUpdateStatus,
  useMergeWorkingTree,
} from '../../features/git/branch-update/queries';
import {
  BRANCH,
  INTEGRATION,
  branchUpdateScenarios,
  branchUpdateServices,
  fakeBranchUpdateApi,
  previewOf,
} from '../../features/git/branch-update/BranchUpdate.stories-support';
import { storyCommitChangesApi } from '../../features/git/changes/ChangesViewer.stories-support';
import {
  LARGE_SHA,
  PROGRAM_SHA,
  commitFixture,
} from '../../features/git/changes/fixtures.stories-support';
import { ChangesViewerStateProvider } from '../../features/git/changes/state/changesTabState';
import { createSpecFlowAppServices } from '../../services';
import {
  RepositoryViewMock,
  type RepositoryLayout,
} from './RepositoryViewVariants.stories-support';
import {
  rangeChangesMockStack,
  type RangeIdentityMock,
  type RangeKind,
} from './RangeViewerMock.stories-support';

/*
 * PRESENTATION MOCK ONLY (#428 Repository layout, #428b B4 branch comparison). The page frame is
 * the production one (`SpecificationAggregatePage`, the commit history's `useCommitHistoryPanel`
 * Secondary and header control, `BranchUpdatePanel` on the in-memory branch update of #264's
 * stories); only the sections' arrangement (`RepositoryViewMock`) and B4's entry points and range
 * identity are mock code. The app navigation is a stand-in of the same column (AppShell owns its
 * width). No routing: the range viewer opens over the history as a pushed Secondary screen.
 */

const SPEC_ID = 'mock-428-repository';
const LONG_BRANCH =
  'feature/nevo-12-single-sign-on-for-enterprise-tenants-with-saml-scim-provisioning-and-jit-accounts';
const MERGE_BASE = '3c1a2b4e9d8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b';
const SPEC_HEAD = 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1';
const MAIN_HEAD = 'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2';
const START_COMMIT = 'c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3';

export type MockScenario =
  | 'behind'
  | 'up-to-date'
  | 'dirty-blocked'
  | 'conflicts'
  | 'long-names'
  | 'start-point'
  | 'read-only';

export interface RepositoryPageMockArgs {
  readonly layout: RepositoryLayout;
  readonly scenario: MockScenario;
  readonly locale: 'en' | 'pl';
  readonly theme?: 'dark' | 'light';
  /** The commit history's panel as the visit left it. */
  readonly history: 'open' | 'closed';
  /** No pull request linked to the branch. */
  readonly noPullRequest?: boolean;
  /** B4's entry points in Branch status (off: the page as #428 alone). */
  readonly compare?: boolean;
  /** Opens a range viewer once the page is shown (for captures; the actions open it too). */
  readonly openRange?: RangeKind;
}

function statusOf(scenario: MockScenario): BranchUpdateStatusView {
  switch (scenario) {
    case 'up-to-date':
      return branchUpdateScenarios['up-to-date']();
    case 'dirty-blocked':
      return branchUpdateScenarios['behind-blocked']();
    case 'conflicts':
      return branchUpdateScenarios.conflicts();
    case 'start-point':
      return branchUpdateScenarios['behind-advanced']();
    case 'read-only':
      return branchUpdateScenarios['read-only']();
    case 'long-names':
      return {
        kind: 'preview',
        canUpdate: true,
        preview: previewOf({ branch: LONG_BRANCH }),
      };
    default:
      return branchUpdateScenarios.behind();
  }
}

function repoOf(scenario: MockScenario, noPullRequest: boolean, localOnly: string): RepoContext {
  const long = scenario === 'long-names';
  const base: RepoContext = {
    repositoryName: long ? 'nevo-customer-relationship-management-platform-monorepo' : 'nevo-crm',
    branch: long ? LONG_BRANCH : BRANCH,
    baseBranch: INTEGRATION,
    uncommittedCount: scenario === 'dirty-blocked' ? 3 : 0,
    freshness: 'fresh',
    syncStatus: localOnly,
  };

  return noPullRequest
    ? base
    : {
        ...base,
        linkedPr: long
          ? {
              number: 1284,
              title:
                'Single sign-on for enterprise tenants with SAML, SCIM provisioning and just-in-time accounts',
            }
          : { number: 128, title: 'Single sign-on for project members' },
      };
}

function ThemeOverride({ theme }: { readonly theme: 'dark' | 'light' | undefined }) {
  const { setPreference } = useTheme();
  useEffect(() => {
    if (theme) {
      setPreference(theme);
    }
  }, [setPreference, theme]);

  return null;
}

/** Inserts its content after the first child of the element `selector` finds (mock placement). */
function AfterFirstChild({
  root,
  selector,
  children,
}: {
  readonly root: ParentNode | null;
  readonly selector: string;
  readonly children: ReactNode;
}) {
  const [holder, setHolder] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!root) {
      return undefined;
    }

    const element = document.createElement('div');
    element.setAttribute('data-mock-entry-points', '');
    const place = () => {
      const host = root.querySelector<HTMLElement>(selector);
      const first = host?.firstElementChild;
      if (!host || !first) {
        if (element.parentElement) {
          element.remove();
          setHolder(null);
        }

        return;
      }

      if (first.nextSibling !== element) {
        first.after(element);
        setHolder(element);
      }
    };

    place();
    const observer = new MutationObserver(place);
    observer.observe(root, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      element.remove();
    };
  }, [root, selector]);

  return holder ? createPortal(children, holder) : null;
}

/** The fixture commit's totals: the counts the viewer's toolbar shows for the stand-in files. */
function totalsOf(sha: string) {
  const files = commitFixture(sha)?.files ?? [];

  return {
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
  };
}

function rangeOf(kind: RangeKind, branch: string): RangeIdentityMock {
  return { ...rangeBase(kind, branch), ...totalsOf(kind === 'incoming' ? LARGE_SHA : PROGRAM_SHA) };
}

function rangeBase(kind: RangeKind, branch: string): RangeIdentityMock {
  switch (kind) {
    case 'incoming':
      return {
        kind,
        base: MERGE_BASE,
        head: MAIN_HEAD,
        headRef: INTEGRATION,
        integration: INTEGRATION,
        additions: 2140,
        deletions: 388,
      };
    case 'start-point':
      return {
        kind,
        base: START_COMMIT,
        head: MAIN_HEAD,
        headRef: INTEGRATION,
        integration: INTEGRATION,
        additions: 183,
        deletions: 8,
      };
    default:
      return {
        kind,
        base: MERGE_BASE,
        head: SPEC_HEAD,
        headRef: branch,
        integration: INTEGRATION,
        additions: 183,
        deletions: 8,
      };
  }
}

/** B4's two text actions (D5): two separate diffs from the merge base, never mixed (D7). */
function CompareActions({
  ahead,
  behind,
  onOpen,
}: {
  readonly ahead: number;
  readonly behind: number;
  readonly onOpen: (kind: RangeKind) => void;
}) {
  const { i18n } = useTranslation();
  const pl = i18n.language === 'pl';
  if (ahead === 0 && behind === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-body-sm">
      {ahead > 0 ? (
        <TextAction chevron="navigate" onClick={() => onOpen('branch')}>
          {pl ? 'Pokaż zmiany gałęzi' : 'View branch changes'}
        </TextAction>
      ) : null}
      {behind > 0 ? (
        <TextAction chevron="navigate" onClick={() => onOpen('incoming')}>
          {pl ? 'Pokaż przychodzące zmiany' : 'View incoming changes'}
        </TextAction>
      ) : null}
    </div>
  );
}

/** Where the start point's per-file diff would sit: one action under the dialog's file list. */
function StartPointDiffAction({ onOpen }: { readonly onOpen: () => void }) {
  const { i18n } = useTranslation();
  const pl = i18n.language === 'pl';

  return (
    <div className="pt-1">
      <TextAction chevron="navigate" className="text-body-sm" onClick={onOpen}>
        {pl ? 'Pokaż diff tych plików' : 'View the diff of these files'}
      </TextAction>
    </div>
  );
}

function RepositoryScreenMock({ args }: { readonly args: RepositoryPageMockArgs }) {
  const { t } = useTranslation();
  const navigation = useSecondaryNavigation();
  const { measured } = useWorkspaceCapabilities();
  const status = useBranchUpdateStatus(SPEC_ID).data;
  const workingTree = useMergeWorkingTree(SPEC_ID);
  const [page, setPage] = useState<HTMLElement | null>(null);
  const repo = repoOf(args.scenario, args.noPullRequest === true, t('git.panel.localOnly'));
  const branch = repo.branch ?? BRANCH;
  const preview = status?.kind === 'preview' ? status.preview : undefined;
  const ahead = preview?.relation?.ahead ?? 0;
  const behind = preview?.relation?.behind ?? 0;
  const open = (kind: RangeKind) =>
    void navigation.open(rangeChangesMockStack, {
      identity: rangeOf(kind, branch),
      fixtureSha: kind === 'incoming' ? LARGE_SHA : PROGRAM_SHA,
      ...(kind === 'start-point' ? { initialPath: 'src/Identity/RefreshSession.cs' } : {}),
    });
  const opened = useRef(false);
  useEffect(() => {
    if (!measured || !status || opened.current || !args.openRange) {
      return;
    }

    opened.current = true;
    open(args.openRange);
  });

  return (
    <div ref={setPage} className="contents">
      <RepositoryViewMock
        layout={args.layout}
        repoContext={repo}
        checkout={{
          kind: 'linked',
          createdBranch: branch,
          integrationBranch: { branch: INTEGRATION, source: 'configured' },
        }}
        onGoToChanges={() => undefined}
        branchStatus={
          <BranchUpdatePanel
            specId={SPEC_ID}
            sessions={[]}
            onOpenSession={() => undefined}
            onViewChanges={() => undefined}
            onOpenDocuments={() => undefined}
          />
        }
        {...(workingTree ? { workingTree } : {})}
      />
      {args.compare !== false ? (
        <>
          <AfterFirstChild
            root={page}
            selector='[data-branch-status="behind"], [data-branch-status="up-to-date"]'
          >
            <CompareActions ahead={ahead} behind={behind} onOpen={open} />
          </AfterFirstChild>
          <AfterFirstChild
            root={typeof document === 'undefined' ? null : document.body}
            selector="div:has(> [data-branch-update-skipped-files])"
          >
            <StartPointDiffAction onOpen={() => open('start-point')} />
          </AfterFirstChild>
        </>
      ) : null}
    </div>
  );
}

function RepositoryPageFrame({ args }: { readonly args: RepositoryPageMockArgs }) {
  const { t } = useTranslation();
  const history = useCommitHistoryPanel(SPEC_ID);

  return (
    <SpecificationAggregatePage
      specId={SPEC_ID}
      title={t('specification.repositoryHeading')}
      section="repository"
      sectionGate={false}
      loadingShape="summary"
      headerActions={() => [history.action]}
      secondary={history.secondary}
    >
      {() => <RepositoryScreenMock args={args} />}
    </SpecificationAggregatePage>
  );
}

/** A stand-in for the product navigation: the same AppShell column, the same entries. */
function StandInNavigation({ locale }: { readonly locale: 'en' | 'pl' }) {
  const pl = locale === 'pl';
  const items = pl
    ? ['Przegląd', 'Sesje', 'Zadania', 'Dokumenty', 'Notatki', 'Repozytorium']
    : ['Overview', 'Sessions', 'Tasks', 'Documents', 'Notes', 'Repository'];

  return (
    <nav className="grid gap-1 p-4" aria-label="Mock navigation">
      <Typography variant="title-sm" className="px-3 pb-4 font-semibold text-content-primary">
        nevo SpecFlow
      </Typography>
      <Typography variant="body-sm" className="px-3 pb-1 text-content-secondary">
        {pl ? 'Bieżąca specyfikacja' : 'Current specification'}
      </Typography>
      <Typography variant="body-md" className="px-3 pb-3 font-semibold text-content-primary">
        Single sign-on
      </Typography>
      {items.map((item, index) => (
        <span
          key={item}
          className={
            index === items.length - 1
              ? 'rounded-md bg-surface-selected px-3 py-2 font-medium text-content-primary'
              : 'px-3 py-2 text-content-secondary'
          }
        >
          {item}
        </span>
      ))}
    </nav>
  );
}

/** The Repository page of a Specification with the chosen arrangement, history and scenario. */
export function RepositoryPageMock(args: RepositoryPageMockArgs) {
  const [queryClient] = useState(() => {
    const client = createSpecFlowQueryClient();
    client.setQueryDefaults(specificationKeys.all, { staleTime: Infinity });
    client.setQueryData(
      specificationKeys.detail(SPEC_ID),
      createSpecificationWorkspaceFixture('working', SPEC_ID),
    );

    return client;
  });
  const services = useMemo(() => {
    const branchServices = branchUpdateServices(fakeBranchUpdateApi(statusOf(args.scenario)));

    return createSpecFlowAppServices({
      ...branchServices,
      commitChangesApi: storyCommitChangesApi({ delayMs: 60 }),
    });
  }, [args.scenario]);
  const [choice, setChoice] = useState<boolean | undefined>(args.history === 'open');

  return (
    <QueryClientProvider client={queryClient}>
      <TestServicesRouterContext services={services}>
        <StoryLocalization locale={args.locale}>
          <ThemeOverride theme={args.theme} />
          <ChangesViewerStateProvider>
            <div className="h-dvh">
              <AppShell navigation={<StandInNavigation locale={args.locale} />}>
                <AppWorkspaceProvider scopeKey={SPEC_ID}>
                  <CommitHistoryLinksProvider
                    value={{ panelChoice: [choice, setChoice], onOpenTask: () => undefined }}
                  >
                    <RepositoryPageFrame args={args} />
                  </CommitHistoryLinksProvider>
                </AppWorkspaceProvider>
              </AppShell>
            </div>
          </ChangesViewerStateProvider>
        </StoryLocalization>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}
