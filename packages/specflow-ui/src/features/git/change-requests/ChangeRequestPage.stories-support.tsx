import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { SpecificationClosing } from '@nevo/specflow-contracts/specs';
import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider, type RouterHistory } from '@tanstack/react-router';
import { useState } from 'react';
import {
  createSpecItem,
  createSpecsFixture,
} from '../../../../test-support/specs/overview/fixtures';
import { createSpecificationWorkspaceFixture } from '../../../../test-support/specs/workspace/fixtures';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { createAuthStore } from '../../../auth/store';
import type { AppLocale } from '../../../i18n';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import { specificationKeys } from '../../specs/read-model';
import {
  branchUpdateScenarios,
  fakeBranchUpdateApi,
  previewOf,
  type BranchUpdateScenario,
} from '../branch-update/BranchUpdate.stories-support';
import {
  fakeBranchRemoteApi,
  remoteScenarios,
  type RemoteScenario,
} from '../remote/remote.stories-support';
import { isClosingStopped } from '../next-action/closing';
import type { RemoteState } from '../remote/remoteView';
import type { ReadHold } from '../readHold.stories-support';
import {
  changeRequestAnswers,
  type ChangeRequestAnswer,
} from './changeRequestAnswers.stories-support';
import {
  fakeChangeRequestsApi,
  listedChangeRequests,
  type ChangeRequestScenario,
} from './changeRequests.stories-support';

const OPENED = { id: 'nevo-6', key: 'nevo-6', title: 'Calendar and reservations' };

const localSession: AuthSessionResponse = {
  authenticationRequired: false,
  authenticated: false,
  user: { id: 'anna', name: 'Anna Nowak' },
  loginMethods: { password: { enabled: false }, oidc: [] },
};

const CLEAN: CheckoutGitState = {
  git: 'on',
  canCommit: true,
  canViewWorktree: true,
  branch: 'feature/session-refresh',
  revision: 'clean',
  files: [],
  attempts: [],
  waits: {},
};

const dirty = (count: number): CheckoutGitState => ({
  ...CLEAN,
  revision: 'dirty',
  files: [
    'src/booking/SlotPicker.tsx',
    'src/booking/slots.ts',
    'src/booking/reservations/conference-rooms/ConferenceRoomReservationConfirmationDialog.tsx',
    ...Array.from({ length: count }, (_, index) => `src/booking/week/WeekColumn${index + 1}.tsx`),
  ]
    .slice(0, count)
    .map((path) => ({ path, kind: 'outside', status: 'M' })),
});

const AGENT = { holder: 'agent', waits: { commit: 'agent-working' } } as const;

/** The checkout names the branch a rebase works on; HEAD is on none. */
const REBASING: CheckoutGitState = {
  ...CLEAN,
  branch: 'feature/nevo-3-single-sign-on',
  revision: 'rebasing',
  operation: { kind: 'rebase', startedBy: 'git' },
  waits: {
    runWithAgent: 'git-operation-in-progress',
    commit: 'git-operation-in-progress',
    confirm: 'git-operation-in-progress',
    close: 'git-operation-in-progress',
  },
};
const REBASE_BLOCKS = {
  kind: 'git-operation-in-progress',
  summary: 'Another Git operation is unfinished in this checkout.',
  reason: 'An update cannot start on top of another operation.',
  remedy: 'Finish or abort it with Git, then update.',
} as const;
const withoutBranch = ({ branch: _branch, ...state }: RemoteState): RemoteState => state;

export interface ChangeRequestPageProps {
  readonly page: 'ci' | 'repository' | 'specifications';
  readonly scenario?: ChangeRequestScenario;
  /** The branch against its remote one; `to-push`: commits with code wait for a push. */
  readonly remote?: RemoteScenario;
  /** The branch against `main`. */
  readonly update?: BranchUpdateScenario;
  /** The pull request the address names. */
  readonly number?: number;
  /** What the Runtime answers to creating, marking as ready and merging. */
  readonly answer?: ChangeRequestAnswer;
  /** A rebase of the branch stopped: HEAD is on no branch, and the update waits. */
  readonly rebasing?: boolean;
  /** Files of the checkout no commit has: two, or as many as given. */
  readonly uncommitted?: boolean | number;
  /** An agent works in the checkout. */
  readonly agent?: boolean;
  /** The check whose details the address opens, by `checkKey`. */
  readonly check?: string;
  /** How the Close of the Specification stands; on the list, of one of them. */
  readonly closing?: SpecificationClosing;
  /** Keeps what the page reads after its own operation, to show it before. */
  readonly hold?: ReadHold;
  readonly locale?: AppLocale;
  /** In place of a new one at `page`, for a test that reads where the application went. */
  readonly history?: RouterHistory;
}

/** With every Task done, a merged pull request is this work's own. */
const closing = (id: string, key: string, title: string) =>
  createSpecItem({
    id,
    key,
    title,
    tags: ['Booking'],
    workflow: {
      kind: 'step',
      state: 'ready',
      step: { title: 'Check the result', position: 7, count: 7 },
    },
    classification: { section: 'in-progress' },
    progress: { completed: 6, total: 6 },
  });

const overview = createSpecsFixture();
const LISTED = {
  ...overview,
  items: [
    ...overview.items,
    closing('calendar', 'UI-1240', 'Calendar with a day and a week view'),
    closing('reminders', 'UI-1241', 'Reminders in the time zone of the guest'),
  ],
};

const listedWith = (one: SpecificationClosing) => ({
  ...LISTED,
  items: LISTED.items.map((item) =>
    item.id === 'calendar'
      ? {
          ...item,
          closing: one,
          classification: {
            section: isClosingStopped(one, Date.now())
              ? ('requires-attention' as const)
              : ('in-progress' as const),
          },
        }
      : item,
  ),
});

function createApplication({
  page,
  scenario,
  remote = 'in-sync',
  update = 'up-to-date',
  number,
  answer,
  uncommitted = false,
  agent = false,
  check,
  rebasing = false,
  closing: closingNow,
  hold,
  history,
}: ChangeRequestPageProps) {
  const queryClient = createSpecFlowQueryClient();
  queryClient.setQueryDefaults(specificationKeys.all, { staleTime: Infinity });
  // The listed ones too: the list leads to their pages.
  for (const { id, key, title } of [OPENED, ...LISTED.items]) {
    // As the project Runtime answers: a checkout, and no repository projection.
    const { repoContext: _none, ...workspace } = createSpecificationWorkspaceFixture('working', id);
    queryClient.setQueryData(specificationKeys.detail(id), {
      ...workspace,
      key,
      title,
      checkout: { kind: 'linked' },
      hasCheckout: true,
      ...(closingNow && id === OPENED.id ? { closing: closingNow } : {}),
    });
  }

  const over = <T extends object>(of: Parameters<ReadHold['over']>[0], api: T): T =>
    hold?.over(of, api) ?? api;
  const services = createSpecFlowAppServices({
    authStore: createAuthStore(
      {
        getSession: () => Promise.resolve(localSession),
        loginWithPassword: () => Promise.reject(new Error('No sign-in in this story')),
        startOidc: () => Promise.reject(new Error('No sign-in in this story')),
        logout: () => Promise.reject(new Error('No sign-out in this story')),
      },
      localSession,
    ),
    runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
    specsOverviewApi: {
      getOverview: () => Promise.resolve(closingNow ? listedWith(closingNow) : LISTED),
    },
    // An operation reads the Specification again too; here it stays as it is above.
    specificationApi: { getSpecificationWorkspace: () => new Promise(() => undefined) },
    workspaceApi: { list: () => Promise.resolve({ projectFolderId: 'project', workspaces: [] }) },
    checkoutGitApi: over('checkout', {
      state: () =>
        Promise.resolve({
          ...(rebasing
            ? REBASING
            : uncommitted
              ? dirty(uncommitted === true ? 2 : uncommitted)
              : CLEAN),
          ...(agent ? AGENT : {}),
        }),
      commit: () => Promise.reject(new Error('Nothing to commit in this story')),
    }),
    branchUpdateApi: over(
      'branch',
      fakeBranchUpdateApi(
        rebasing
          ? {
              kind: 'preview',
              preview: previewOf({ branch: undefined, blockers: [REBASE_BLOCKS] }),
              canUpdate: true,
              canCompare: true,
            }
          : branchUpdateScenarios[update](),
        { merges: true },
      ),
    ),
    branchRemoteApi: over(
      'remote',
      fakeBranchRemoteApi(
        rebasing ? withoutBranch(remoteScenarios[remote]()) : remoteScenarios[remote](),
      ),
    ),
    changeRequestsApi: over(
      'pulls',
      fakeChangeRequestsApi(
        scenario,
        listedChangeRequests({
          admission: 'failed',
          security: 'draft',
          review: 'running',
          packaging: 'passed',
          providers: 'no-result',
          calendar: 'merged',
          reminders: 'other-base',
        }),
        answer && changeRequestAnswers[answer],
      ),
    ),
  });
  const search = new URLSearchParams({
    ...(number === undefined ? {} : { number: String(number) }),
    ...(check === undefined ? {} : { check }),
  }).toString();
  const address =
    page === 'specifications' ? '/' : `/specs/${OPENED.id}/${page}${search && `?${search}`}`;

  return {
    queryClient,
    router: createSpecFlowRouter(
      history ?? createMemoryHistory({ initialEntries: [address] }),
      services,
    ),
  };
}

/** The application at a page that shows pull requests, with the host's answers in place of the Runtime's. */
export function ChangeRequestPage(props: ChangeRequestPageProps) {
  const [{ queryClient, router }] = useState(() => createApplication(props));

  return (
    <QueryClientProvider client={queryClient}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>
        <StoryLocalization locale={props.locale ?? 'en'}>
          <RouterProvider router={router} />
        </StoryLocalization>
      </UiModulesProvider>
    </QueryClientProvider>
  );
}
