import { useMemo, useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';
import { AppShell, Typography } from '@nevo/ui';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';

import type { SpecFlowRouterContext } from '../../../app/router';
import { SpecFlowShell } from '../../../app/SpecFlowShell';
import { UiPlaygroundScreen } from '../../../app/screens';
import { LoginScreen } from '../../../auth/LoginScreen';
import { createAuthStore } from '../../../auth/store';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import { expectGroupHeaderBand } from '../../../shared/operational-list/groupHeader.stories-support';
import { settleViewport } from '../../../test-support/viewportSettle.stories-support';
import type { AppLocale } from '../../../i18n';
import {
  createLongContentFixture,
  createSpecItem,
  createSpecsFixture,
  createArchiveItem,
  startReviewAttention,
  waitingForTasks,
  workflowFixtures,
} from '../../../../test-support/specs/overview/fixtures';
import type {
  SpecsCollection,
  SpecsOverview as SpecsOverviewData,
  SpecsOverviewState,
  CurrentSpecOverviewItem,
  CurrentSpecsOverview,
  CurrentSpecTarget,
} from './model';
import { SpecsOverview } from './SpecsOverview';
import { message } from '../../../i18n/message';
import { OperationsPanelHost } from '../../../shared/operations';
import type { OperationListItem } from '../../../shared/operations/operationList';
import {
  operationList,
  operationsStub,
  runningItem,
  operationItem,
  stubCreateKind,
} from '../../../../test-support/operations/fixtures';
import { useSpecsOverview } from './data/useSpecsOverview';
import type { SpecsOverviewApi } from './data/api';

import { QueryClientProvider } from '@tanstack/react-query';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { specPrimaryLinkClassName } from './rows/SpecPrimaryLink';

function SourceLifecycleFixture() {
  const queryClient = useMemo(() => createSpecFlowQueryClient(), []);

  return (
    <QueryClientProvider client={queryClient}>
      <SourceLifecycleComponent />
    </QueryClientProvider>
  );
}

function SourceLifecycleComponent() {
  const [collection, setCollection] = useState<SpecsCollection>('current');
  const pending = useRef<
    {
      collection: SpecsCollection;
      resolve: (value: SpecsOverviewData) => void;
      reject: (error: Error) => void;
    }[]
  >([]);
  const source = useMemo<SpecsOverviewApi>(
    () => ({
      getOverview: (scope) =>
        new Promise((resolve, reject) => {
          // Deliberately ignores cancellation: the owner must also guard late responses.
          pending.current.push({ collection: scope, resolve, reject });
        }),
    }),
    [],
  );
  const { state, refresh } = useSpecsOverview(source, collection);
  const settle = (scope: SpecsCollection, failure = false, invalid = false) => {
    const request = pending.current.findLast((item) => item.collection === scope);
    if (!request) {
      throw new Error('Expected a pending collection request.');
    }

    if (failure) {
      request.reject(new Error('Fixture unavailable'));
    } else {
      const projection = createSpecsFixture();
      request.resolve(
        invalid
          ? {
              ...projection,
              items: projection.items.map((item, index) =>
                index === 0 ? { ...item, progress: { completed: 10, total: 9 } } : item,
              ),
            }
          : createSpecsFixture(scope),
      );
    }
  };

  return (
    <StoryLocalization locale="en">
      <div className="h-dvh">
        <AppShell navigation={<Typography className="p-4">Specs</Typography>}>
          <SpecsOverview state={state} onCollectionChange={setCollection} onRefresh={refresh} />
        </AppShell>
      </div>
      <div className="flex gap-4 p-4" aria-label="Source test controls">
        <button type="button" onClick={() => settle('current')}>
          Resolve Current
        </button>
        <button type="button" onClick={() => settle('current', false, true)}>
          Resolve invalid Current
        </button>
        <button type="button" onClick={() => settle('archive')}>
          Resolve Archive
        </button>
        <button type="button" onClick={() => settle('archive', true)}>
          Fail Archive
        </button>
      </div>
    </StoryLocalization>
  );
}

function OverviewFixture({
  state,
  locale = 'en',
  interactive = true,
  operations,
  creationProblem,
}: {
  state: SpecsOverviewState;
  locale?: AppLocale;
  interactive?: boolean;
  operations?: readonly OperationListItem[];
  creationProblem?: 'missing' | 'invalid';
}) {
  const queryClient = useMemo(() => createSpecFlowQueryClient(), []);
  const router = useMemo(() => {
    const signedIn: AuthSessionResponse = {
      authenticationRequired: true,
      authenticated: true,
      user: { id: 'demo', name: 'Demo' },
      authenticatedWith: { kind: 'password' },
      loginMethods: { password: { enabled: true }, oidc: [] },
    };
    const signedOut: AuthSessionResponse = {
      authenticationRequired: true,
      authenticated: false,
      loginMethods: signedIn.loginMethods,
    };
    let session: AuthSessionResponse = signedIn;
    const auth = createAuthStore(
      {
        getSession: () => Promise.resolve(session),
        loginWithPassword: () => {
          session = signedIn;

          return Promise.resolve(session);
        },
        startOidc: () => Promise.reject(new Error('OIDC is not enabled in this fixture.')),
        logout: () => {
          session = signedOut;

          return Promise.resolve();
        },
      },
      session,
    );
    // The shell's navigation asks whether to offer Settings; these stories are of a user without them.
    const services = createSpecFlowAppServices({
      authStore: auth,
      settingsApi: {
        access: () => Promise.resolve({ view: false, manage: false }),
        read: () => Promise.reject(new Error('No Settings in this fixture.')),
        roleInstructions: () => Promise.reject(new Error('No Settings in this fixture.')),
        file: () => Promise.reject(new Error('No Settings in this fixture.')),
      },
    });
    // Router/auth are deterministic story providers; navigation itself is the real product shell.
    const root = createRootRouteWithContext<SpecFlowRouterContext>()({ component: Outlet });
    const overview = createRoute({
      getParentRoute: () => root,
      path: '/',
      component: () => (
        <SpecFlowShell auth={auth}>
          <OverviewFixtureContent
            state={state}
            interactive={interactive}
            operations={operations}
            creationProblem={creationProblem}
          />
        </SpecFlowShell>
      ),
    });
    const login = createRoute({
      getParentRoute: () => root,
      path: '/login',
      component: () => <LoginScreen auth={auth} />,
    });
    const playground = createRoute({
      getParentRoute: () => root,
      path: '/ui-playground',
      component: () => (
        <SpecFlowShell auth={auth}>
          <UiPlaygroundScreen />
        </SpecFlowShell>
      ),
    });

    return createRouter({
      routeTree: root.addChildren([overview, login, playground]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
      context: { auth, services },
    });
  }, [state, interactive, operations, creationProblem]);

  return (
    <QueryClientProvider client={queryClient}>
      <StoryLocalization locale={locale}>
        <RouterProvider router={router} />
      </StoryLocalization>
    </QueryClientProvider>
  );
}

function OverviewFixtureContent({
  state,
  interactive,
  operations,
  creationProblem,
}: {
  state: SpecsOverviewState;
  interactive: boolean;
  operations?: readonly OperationListItem[];
  creationProblem?: 'missing' | 'invalid';
}) {
  const operationsPanel = useMemo(
    () =>
      operations ? (
        <OperationsPanelHost
          api={operationsStub(operationList(operations))}
          listUrl="/api/specs/operations"
          kinds={[stubCreateKind]}
        />
      ) : undefined,
    [operations],
  );
  const [collectionOverride, setCollectionOverride] = useState<SpecsOverviewState>();
  const [target, setTarget] = useState<CurrentSpecTarget>();
  const [refreshes, setRefreshes] = useState(0);
  const [creationRefreshed, setCreationRefreshed] = useState(false);

  return (
    <>
      <SpecsOverview
        state={collectionOverride ?? state}
        creationPrerequisite={
          creationProblem && !creationRefreshed
            ? message(
                creationProblem === 'invalid'
                  ? 'create.prerequisite.invalidArchetypes'
                  : 'create.prerequisite.noArchetypes',
              )
            : undefined
        }
        onRefreshCreation={() => setCreationRefreshed(true)}
        onCreate={creationProblem ? () => undefined : undefined}
        operationsPanel={operationsPanel}
        onCollectionChange={(collection) =>
          setCollectionOverride({
            collection,
            projection: createSpecsFixture(collection),
            loading: false,
            refreshing: false,
            error: false,
          })
        }
        onRefresh={() => setRefreshes((count) => count + 1)}
        onOpenTarget={interactive ? setTarget : undefined}
        specificationHref={interactive ? (id) => `/specs/${id}` : undefined}
        renderSpecificationLink={
          interactive
            ? (specId, children, ariaLabel) => (
                <a
                  href={`/specs/${specId}`}
                  className={specPrimaryLinkClassName}
                  aria-label={ariaLabel}
                  data-focus-ring="delegated"
                  onClick={(event) => {
                    if (
                      event.button !== 0 ||
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey
                    ) {
                      return;
                    }

                    event.preventDefault();
                    setTarget({ kind: 'specification', specId });
                  }}
                >
                  {children}
                </a>
              )
            : undefined
        }
      />
      <output className="sr-only" aria-label="Fixture interaction result">
        {JSON.stringify({ target, refreshes })}
      </output>
    </>
  );
}

/** A list of current Specifications that has answered. */
type CurrentState = SpecsOverviewState & { readonly projection: CurrentSpecsOverview };
const loaded: CurrentState = {
  collection: 'current',
  projection: createSpecsFixture(),
  loading: false,
  refreshing: false,
  error: false,
};
const meta = {
  title: 'SpecFlow/Screens/Specs Overview',
  component: OverviewFixture,
  args: { state: loaded },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof OverviewFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const stateOptions = {
  loaded,
  loading: { collection: 'current', loading: true, refreshing: false, error: false },
  emptyCurrent: { ...loaded, projection: { ...loaded.projection, items: [] } },
  archive: { ...loaded, collection: 'archive', projection: createSpecsFixture('archive') },
  emptyArchive: {
    ...loaded,
    collection: 'archive',
    projection: { ...createSpecsFixture('archive'), items: [] },
  },
  unavailable: { collection: 'current', loading: false, refreshing: false, error: true },
  refreshing: { ...loaded, refreshing: true },
  refreshFailure: { ...loaded, error: true },
} satisfies Record<string, SpecsOverviewState>;

export const Default: Story = {
  argTypes: {
    state: {
      control: 'select',
      options: Object.keys(stateOptions),
      mapping: stateOptions,
    },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    interactive: { control: 'boolean' },
  },
};

/** Missing definitions are a creation prerequisite, not an empty user-input error. */
export const FirstRunWithoutDefinitions: Story = {
  tags: ['contract'],
  args: { state: stateOptions.emptyCurrent, creationProblem: 'missing' },
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByText(/This project has no available specification types/),
    ).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'New specification' })).toBeEnabled();
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh' }));
    await expect(
      canvas.queryByText(/This project has no available specification types/),
    ).toBeNull();
  },
};

export const FirstRunWithInvalidDefinitions: Story = {
  tags: ['contract'],
  args: { state: stateOptions.emptyCurrent, creationProblem: 'invalid' },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/The specification type definitions contain errors/),
    ).toBeVisible();
    await expect(canvas.queryByText(/definitions install/)).toBeNull();
    await expect(canvas.getByRole('button', { name: 'New specification' })).toBeEnabled();
  },
};
const pullRequestContractPlay: NonNullable<Story['play']> = async ({
  canvas,
  canvasElement,
  userEvent,
}) => {
  const pr = canvas.getAllByRole('link', { name: /Open pull request/ })[0]!;
  let activated = 0;
  pr.addEventListener(
    'click',
    (event) => {
      event.preventDefault();
      activated++;
    },
    { once: true },
  );
  if (matchMedia('(pointer:coarse)').matches) {
    // The 44×44 target is the link's hit area (a pseudo-element), not its box: every point 21px
    // from its centre must still hit the PR link and never the stretched Specification link.
    const rect = pr.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const edges = [
      [x - 21, y - 21],
      [x + 21, y - 21],
      [x - 21, y + 21],
      [x + 21, y + 21],
    ] as const;
    for (const [px, py] of edges) {
      const hit = canvasElement.ownerDocument.elementFromPoint(px, py);
      if (hit?.closest('a') !== pr) {
        throw new Error('Near-edge PR target must not activate the stretched Specification link');
      }
    }

    const hit = canvasElement.ownerDocument.elementFromPoint(x + 21, y + 21)!;
    await userEvent.click(hit);
  } else {
    await userEvent.click(pr);
  }

  if (
    activated !== 1 ||
    canvas.getByLabelText('Fixture interaction result').textContent?.includes('"target":')
  ) {
    throw new Error('PR activation must remain independent');
  }
};

export const ArchivePullRequestContract: Story = {
  args: { state: { ...loaded, collection: 'archive', projection: createSpecsFixture('archive') } },
  tags: ['contract', '!autodocs'],
  play: pullRequestContractPlay,
};

export const Current: Story = {
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
};

export const CurrentContract: Story = {
  tags: ['contract', '!autodocs'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    await canvas.findByRole('heading', { name: 'Requires attention' });
    canvas.getByRole('radio', { name: 'Current' });
    canvas.getByRole('radio', { name: 'Archive' });
    if (canvas.getByRole('button', { name: 'Specification actions' }).textContent?.trim()) {
      throw new Error('Header overflow should visibly contain only the ellipsis icon.');
    }

    const headings = [...canvasElement.querySelectorAll('[data-spec-section-header] h2')];
    if (
      headings.map((element) => element.textContent).join('|') !==
      'Requires attention|In progress|Not started|Ended'
    ) {
      throw new Error('Backend group order and frontend translations must be preserved.');
    }

    // Ended, the terminal group, starts collapsed; opened, every Specification appears once.
    await userEvent.click(canvas.getByRole('button', { name: 'Expand Ended section' }));
    if (canvasElement.querySelectorAll('[data-spec-id]').length !== 8) {
      throw new Error('Every Specification appears exactly once.');
    }

    if (canvas.queryByRole('checkbox')) {
      throw new Error('Specs has no bulk-selection capability.');
    }

    if (canvasElement.textContent?.includes('TASK-')) {
      throw new Error('Raw Task IDs must not leak.');
    }

    canvas.getByText('Agent input required');
    // Each row says where its workflow stands, in the Overview's own words.
    await expect(situationOf(canvasElement, 'admission')).toBe(
      'Agent input required | Waiting for Tasks | Step 6 of 7 | Waiting for 4 of 9 tasks',
    );
    await expect(situationOf(canvasElement, 'packaging')).toBe('Waiting for Tasks | Step 6 of 7');
    // Tasks that can start are the row's Task progress, as in the Overview's Now.
    await expect(
      canvasElement.querySelector('[data-spec-id="packaging"] [data-task-progress-side]')
        ?.textContent,
    ).toBe('2 ready');
    await expect(situationOf(canvasElement, 'providers')).toMatch(
      /^Break the solution down \| Step 4 of 7 \| Agent working since /,
    );
    await expect(situationOf(canvasElement, 'localization')).toBe(
      'Not started | 7 steps | First step · Gather requirements',
    );
    await expect(situationOf(canvasElement, 'delivery')).toBe('Work completed');
    if (canvasElement.textContent?.includes('In preparation')) {
      throw new Error('The manifest status is not progress.');
    }

    const titleEdges = [...canvasElement.querySelectorAll('[data-spec-title]')].map(
      (el) => el.getBoundingClientRect().left,
    );
    if (titleEdges.some((left) => Math.abs(left - titleEdges[0]!) > 1)) {
      throw new Error('Specification title axis drift.');
    }

    const headerEdges = [...canvasElement.querySelectorAll('[data-spec-section-header] h2')].map(
      (el) => el.getBoundingClientRect().left,
    );
    if (headerEdges.some((left) => Math.abs(left - headerEdges[0]!) > 1)) {
      throw new Error('Section header axis drift.');
    }

    const progressEdges = [...canvasElement.querySelectorAll('[data-spec-progress]')].map(
      (el) => el.getBoundingClientRect().left,
    );
    if (progressEdges.some((left) => Math.abs(left - progressEdges[0]!) > 1)) {
      throw new Error('Progress scan column drift.');
    }

    const columns = canvasElement.querySelector('[data-spec-columns]');
    if (
      columns?.checkVisibility() &&
      Math.abs(columns.children[2]!.getBoundingClientRect().left - progressEdges[0]!) > 1
    ) {
      throw new Error('Collection headings must align with their scan tracks.');
    }

    const metadata = canvasElement.querySelector<HTMLElement>('[data-spec-metadata]');
    if (!metadata || window.getComputedStyle(metadata).marginTop !== '4px') {
      throw new Error('Identity metadata must stay directly under the title.');
    }

    const destination = canvas.getByRole('link', {
      name: 'Open specification: Deterministic admission and execution boundaries',
    });
    if (destination.getAttribute('href') !== '/specs/admission') {
      throw new Error('Navigation must expose a real href.');
    }

    const row = destination.closest<HTMLElement>('[data-spec-id]');
    if (!row || window.getComputedStyle(row).borderRadius === '0px') {
      throw new Error('Interactive row hover must share rounded focus geometry.');
    }

    if (destination.getAttribute('data-focus-ring') !== 'delegated') {
      throw new Error('Primary navigation must delegate focus to its stretched row surface.');
    }

    await userEvent.hover(row);
    if (window.getComputedStyle(destination).textDecorationLine.includes('underline')) {
      throw new Error('Whole-row hover should not imply that only the title is clickable.');
    }

    await userEvent.unhover(row);
    await userEvent.click(destination);
    if (
      !canvas
        .getByLabelText('Fixture interaction result')
        .textContent?.includes('"specId":"admission"')
    ) {
      throw new Error('Specification navigation must preserve identity.');
    }

    await userEvent.click(
      canvas.getByRole('button', { name: 'Collapse Requires attention section' }),
    );
    if (
      canvas
        .getByRole('button', { name: 'Expand Requires attention section' })
        .getAttribute('aria-expanded') !== 'false'
    ) {
      throw new Error('Normal disclosure should collapse.');
    }

    await userEvent.click(
      canvas.getByRole('button', { name: 'Expand Requires attention section' }),
    );
  },
};

/**
 * In the wide Focused frame (1920 px: the frame is at its 90rem maximum) the list spans the frame but
 * does not spread its columns: every track stops at its maximum (title 32rem, Workflow 22rem, Tasks
 * 18rem), so Workflow starts after the title track plus one column gap and Tasks directly after
 * Workflow. At an ordinary 1280 px the title gives room to the two bars: it is narrower than its
 * maximum while Workflow and Tasks are wider than their minimum. The search field is no wider than
 * the archive's title track.
 */
export const WideFrameKeepsColumnsTogether: Story = {
  tags: ['contract', '!autodocs'],
  play: async ({ canvas, canvasElement, userEvent }) => {
    await canvas.findByRole('heading', { name: 'Requires attention' });
    await settleViewport(1920, 1000);
    try {
      const root = getComputedStyle(document.documentElement);
      const rem = parseFloat(root.fontSize);
      const frame = canvasElement.querySelector<HTMLElement>('main[data-app-shell-region]')!;
      await expect(Math.abs(frame.getBoundingClientRect().width - 90 * rem)).toBeLessThan(1);

      // The list spans the frame's scroller, less the 16 px inset on each side.
      const body = frame.querySelector<HTMLElement>('.scroll-area-viewport')!;
      const list = canvasElement.querySelector<HTMLElement>('[data-spec-layout]')!;
      await expect(list.getBoundingClientRect().width).toBeGreaterThan(
        body.clientWidth - 2 * rem - 1,
      );

      const header = canvasElement.querySelector<HTMLElement>('[data-spec-columns]')!;
      const gap = parseFloat(getComputedStyle(header).columnGap);
      const columnsOf = () => {
        const [title, workflow, tasks] = [...header.children].map((column) =>
          column.getBoundingClientRect(),
        );
        if (!title || !workflow || !tasks) {
          throw new Error('The current list has Specification, Workflow and Tasks columns.');
        }

        return { title, workflow, tasks };
      };

      const wide = columnsOf();
      await expect(wide.workflow.left).toBeLessThanOrEqual(wide.title.left + 32 * rem + gap + 0.5);
      await expect(wide.tasks.left).toBeLessThanOrEqual(wide.workflow.left + 22 * rem + gap + 0.5);

      await settleViewport(1280, 900);
      const ordinary = columnsOf();
      await expect(ordinary.workflow.left - ordinary.title.left - gap).toBeLessThan(32 * rem);
      await expect(ordinary.tasks.left - ordinary.workflow.left - gap).toBeGreaterThan(15 * rem);
      await expect(ordinary.tasks.width).toBeGreaterThan(11 * rem);

      // The archive shows the search field: no wider than the title track.
      await userEvent.click(canvas.getByRole('radio', { name: 'Archive' }));
      const search = await canvas.findByRole('textbox', { name: 'Search specifications' });
      await expect(search.getBoundingClientRect().width).toBeLessThanOrEqual(40 * rem + 0.5);
    } finally {
      await settleViewport();
    }
  },
};

export const AccountNavigation: Story = {
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: /Demo/ }));
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="User menu"]');
    const group = (name: string) => {
      const label = [...(menu?.querySelectorAll('[role="group"]') ?? [])].find(
        (candidate) =>
          document.getElementById(candidate.getAttribute('aria-labelledby') ?? '')?.textContent ===
          name,
      );

      return label?.querySelectorAll('[role="menuitemradio"]').length ?? 0;
    };

    if (!menu || group('Language') !== 2 || group('Theme') !== 3) {
      throw new Error(
        'Overview navigation must expose the real account menu with its language and theme choices.',
      );
    }

    const signOut = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes('Sign out'),
    );
    if (!signOut) {
      throw new Error('Authenticated Overview must expose sign out.');
    }

    await userEvent.click(signOut);
    await canvas.findByRole('heading', { name: 'Welcome back' });
  },
};

export const SpecLevelAttention: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      projection: { ...loaded.projection, items: [createSpecsFixture().items[1]!] },
    },
  },
};
export const WaitingForTasks: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      projection: { ...loaded.projection, items: [createSpecsFixture().items[3]!] },
    },
  },
};
export const AgentWorking: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      projection: { ...loaded.projection, items: [createSpecsFixture().items[4]!] },
    },
  },
};
export const SingleTaskWorking: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      projection: {
        ...loaded.projection,
        items: [
          createSpecItem({
            ...createSpecsFixture().items[4]!,
            currentExecutions: [
              { sessionId: 'single', agentRole: 'Implementer', taskIds: ['TASK-02'] },
            ],
          }),
        ],
      },
    },
  },
};
export const NotStartedAndEnded: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      projection: { ...loaded.projection, items: createSpecsFixture().items.slice(5) },
    },
  },
};

/**
 * One row per place a workflow run can be, each in its section: the row names the current step and
 * who or what it waits for, as the Specification's Overview says it (never the manifest status).
 */
/**
 * A row's workflow, one part per line: a signal that is not the workflow's, the title, the position
 * on the track's label line, the line under the track.
 */
function situationOf(canvasElement: HTMLElement, specId: string): string {
  const row = `[data-spec-id="${specId}"]`;

  return [
    ...canvasElement.querySelectorAll(
      `${row} [data-spec-reason] > span:not([data-step-progress]), ${row} [data-step-progress-title], ${row} [data-step-progress-count], ${row} [data-step-progress-detail]`,
    ),
  ]
    .map((part) => part.textContent)
    .join(' | ');
}

const phase = (
  id: string,
  title: string,
  workflow: CurrentSpecOverviewItem['workflow'],
  section: 'in-progress' | 'not-started' | 'ended',
  progress = { completed: 0, total: 0 },
) =>
  createSpecItem({
    id,
    title,
    key: id.toUpperCase(),
    workflow,
    classification: { section },
    progress,
    signals: [],
    currentExecutions: [],
  });
const workflowPhasesState: CurrentState = {
  ...loaded,
  projection: {
    ...createSpecsFixture(),
    sections: ['requires-attention', 'in-progress', 'not-started', 'ended', 'unknown'],
    items: [
      createSpecItem({
        id: 'stuck',
        key: 'STUCK',
        title: 'Agent workflow entry points and portable skill',
        workflow: waitingForTasks({ readyToStart: 0 }),
        classification: { section: 'requires-attention', count: 2 },
        attention: {
          first: {
            id: 'specification-attention',
            kind: 'specification',
            title: 'Waiting for Tasks',
            reason: 'No open Task can progress without the owner.',
            code: 'tasks-stuck',
            actor: 'owner',
            action: 'review-tasks',
            taskIds: ['api', 'screen'],
          },
        },
        progress: { completed: 0, total: 12 },
      }),
      phase('waiting', 'Payment limits', workflowFixtures.waiting, 'in-progress', {
        completed: 0,
        total: 12,
      }),
      phase(
        'running',
        'Audit trail',
        // Two Tasks started: an agent works on one, the other's attempt was interrupted.
        waitingForTasks({ open: 3, total: 4, readyToStart: 0, inProgress: 2, running: 1 }),
        'in-progress',
        { completed: 1, total: 4 },
      ),
      phase(
        'remaining',
        'Offline mode',
        waitingForTasks({ open: 2, total: 4, readyToStart: 0, inProgress: 0 }),
        'in-progress',
        { completed: 2, total: 4 },
      ),
      phase('agent', 'Provider replay', workflowFixtures.agentWorking, 'in-progress'),
      phase('owner', 'Account preferences', workflowFixtures.ownerWorking, 'in-progress'),
      createSpecItem({
        id: 'confirm',
        key: 'CONFIRM',
        title: 'Export to CSV',
        // The owner confirms the breakdown: the run waits for them to start its review.
        workflow: workflowFixtures.readyForNextStep,
        classification: { section: 'requires-attention', count: 1 },
        attention: startReviewAttention,
        progress: { completed: 0, total: 5 },
      }),
      phase('changes', 'Webhook retries', workflowFixtures.changesRequested, 'in-progress'),
      createSpecItem({
        id: 'unreadable',
        key: 'BROKEN',
        title: 'Search filters',
        workflow: null,
        classification: { section: 'unknown' },
        unreadable: { reason: 'invalid' },
        progress: null,
        signals: null,
      }),
      ...(
        [
          ['worktree-missing', 'Saved filters'],
          ['worktree-mismatch', 'Report export'],
          ['worktree-unreadable', 'Team invitations'],
          ['manifest-missing', 'Price history'],
          ['manifest-invalid', 'Order notes'],
        ] as const
      ).map(([reason, title], index) =>
        createSpecItem({
          id: reason,
          key: `SHOP-${index + 4}`,
          title,
          workflow: null,
          classification: { section: 'unknown' },
          unreadable: { reason },
          progress: null,
          signals: null,
        }),
      ),
      phase('next', 'Usage reports', workflowFixtures.readyForNextStep, 'in-progress'),
      phase('new', 'Single sign-on', workflowFixtures.notStarted, 'not-started'),
      phase('done', 'Release checklist', workflowFixtures.completed, 'ended', {
        completed: 4,
        total: 4,
      }),
      phase('dropped', 'Legacy importer', workflowFixtures.abandoned, 'ended', {
        completed: 1,
        total: 3,
      }),
    ],
  },
};
export const WorkflowPhases: Story = {
  tags: ['contract'],
  args: { state: workflowPhasesState },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await canvas.findByRole('heading', { name: 'In progress' });
    const headings = [...canvasElement.querySelectorAll('[data-spec-section-header] h2')];
    await expect(headings.map((element) => element.textContent).join('|')).toBe(
      'Requires attention|In progress|Not started|Ended|Status unavailable',
    );
    // The shared group header: a filled band with its disclosure, as in the Overview's Tasks.
    await expectGroupHeaderBand(
      canvasElement.querySelector<HTMLElement>('[data-spec-section-header]')!,
    );
    // Ended, the terminal group, starts collapsed; opened, it shows its rows.
    const ended = canvas.getByRole('button', { name: 'Expand Ended section' });
    await expect(ended).toHaveAttribute('aria-expanded', 'false');
    await expect(canvasElement.querySelector('[data-spec-id="done"]')).toBeNull();
    await userEvent.click(ended);
    await canvas.findByRole('button', { name: 'Collapse Ended section' });
    // An abandoned run shows no Task progress; a completed one shows its Tasks done.
    await expect(
      canvasElement.querySelector('[data-spec-id="dropped"] [data-spec-progress]')?.textContent,
    ).toBe('');
    await expect(
      canvasElement.querySelector('[data-spec-id="done"] [data-spec-progress]')?.textContent,
    ).toBe('Tasks: 4 of 4');
    // The waiting step's Tasks that can start stand with its Task progress, not its workflow.
    await expect(
      canvasElement.querySelector('[data-spec-id="waiting"] [data-spec-progress]')?.textContent,
    ).toBe('Tasks: 0 of 125 ready');
    for (const [specId, situation] of [
      ['stuck', 'Resolve 2 blocking tasks | Step 6 of 7 | 1 more item requires attention'],
      ['confirm', 'Start Review the breakdown | Step 5 of 7'],
      ['waiting', 'Waiting for Tasks | Step 6 of 7'],
      ['running', 'Waiting for Tasks | Step 6 of 7 | Waiting for 3 of 4 tasks'],
      ['remaining', 'Waiting for Tasks | Step 6 of 7 | Waiting for 2 of 4 tasks'],
      ['agent', /^Break the solution down \| Step 4 of 7 \| Agent working since /],
      ['owner', /^Design the solution \| Step 3 of 7 \| In progress since .+ · started by /],
      ['changes', 'Break the solution down | Step 4 of 7 | Changes requested'],
      ['next', 'Review the breakdown | Step 5 of 7 | Ready to start'],
      ['new', 'Not started | 7 steps | First step · Gather requirements'],
      ['done', 'Work completed'],
      ['unreadable', 'Could not read this Specification | Its workflow files are not valid.'],
      [
        'worktree-missing',
        'The worktree folder is missing | It was deleted or moved. Restore the same folder; a new worktree does not replace it.',
      ],
      ['worktree-mismatch', /^SpecFlow does not recognize this worktree \| /],
      ['worktree-unreadable', /^The worktree folder cannot be read \| /],
      ['manifest-missing', /^The files of this Specification are missing from its checkout \| /],
      ['manifest-invalid', /^Problem with specification\.yaml \| /],
      ['dropped', /^Abandoned \| \S/],
    ] as const) {
      await (typeof situation === 'string'
        ? expect(situationOf(canvasElement, specId)).toBe(situation)
        : expect(situationOf(canvasElement, specId)).toMatch(situation));
    }
  },
};
/** The same rows on a 375px phone: each row keeps its step and detail lines inside the screen. */
export const WorkflowPhasesMobile: Story = {
  tags: ['contract'],
  args: { state: workflowPhasesState },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvas, canvasElement }) => {
    await settleViewport(375, 812);
    await canvas.findByRole('heading', { name: 'In progress' });
    await expectGroupHeaderBand(
      canvasElement.querySelector<HTMLElement>('[data-spec-section-header]')!,
    );
    for (const detail of canvasElement.querySelectorAll<HTMLElement>(
      '[data-step-progress-title], [data-step-progress-detail]',
    )) {
      await expect(detail.getBoundingClientRect().right).toBeLessThanOrEqual(375);
    }
  },
};
/**
 * A Task's agent proposed to suspend its step with unfinished work, and that waits for the owner
 * (#328 S3a, #378): the row leads with the same Needs you item as a result waiting for confirmation,
 * as the Overview lists it.
 */
const heldSuspensionState: SpecsOverviewState = {
  ...loaded,
  projection: {
    ...createSpecsFixture(),
    sections: ['requires-attention', 'in-progress', 'not-started', 'ended', 'unknown'],
    items: [
      createSpecItem({
        id: 'limits',
        key: 'LIMITS',
        title: 'Payment limits',
        workflow: waitingForTasks({ open: 3, total: 4, readyToStart: 0, inProgress: 1 }),
        classification: { section: 'requires-attention', count: 1 },
        attention: {
          first: {
            id: 'task-attention.api',
            kind: 'task',
            title: 'Limits API',
            targetId: 'api',
            priority: 'normal',
            reason:
              'The agent proposes to suspend Implement with unfinished work and waits for you: confirm it (the work is committed as work in progress and the step is suspended), or reject it with what to do instead.',
            code: 'awaiting-confirmation',
            stepTitle: 'Implement',
            actor: 'owner',
            action: 'confirm-result',
            secondaryAction: 'reject-result',
          },
          taskTitles: { api: 'Limits API' },
        },
        progress: { completed: 1, total: 4 },
      }),
      createSpecItem({
        id: 'confirm',
        key: 'CONFIRM',
        title: 'Export to CSV',
        workflow: workflowFixtures.readyForNextStep,
        classification: { section: 'requires-attention', count: 1 },
        attention: startReviewAttention,
        progress: { completed: 0, total: 5 },
      }),
      phase('agent', 'Provider replay', workflowFixtures.agentWorking, 'in-progress'),
    ],
  },
};
/** A held suspension's row: Needs you with the Task's Confirm, as for a result to confirm. */
export const HeldSuspension: Story = {
  args: { state: heldSuspensionState },
  play: async ({ canvas }) => {
    await canvas.findByRole('heading', { name: 'Requires attention' });
  },
};
/** The same list on a 375px phone. */
export const HeldSuspensionMobile: Story = {
  args: { state: heldSuspensionState },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvas }) => {
    await settleViewport(375, 812);
    await canvas.findByRole('heading', { name: 'Requires attention' });
  },
};
/** In-progress rows of every shape, repeated to the list length under review. */
const densityRows = [
  [
    'Converge demo and project HTTP APIs',
    waitingForTasks({ open: 10, total: 11, readyToStart: 2 }),
    { completed: 1, total: 11 },
  ],
  [
    'Agent workflow entry points and portable skill',
    workflowFixtures.waiting,
    { completed: 0, total: 12 },
  ],
  [
    'Docs search relevance cutoff for vector-only results',
    waitingForTasks({ open: 3, total: 4, readyToStart: 0, inProgress: 2, running: 2 }),
    { completed: 1, total: 4 },
  ],
  ['Provider replay', workflowFixtures.agentWorking, { completed: 0, total: 0 }],
  ['Account preferences', workflowFixtures.ownerWorking, { completed: 0, total: 0 }],
  ['Webhook retries', workflowFixtures.changesRequested, { completed: 0, total: 0 }],
  ['Usage reports', workflowFixtures.readyForNextStep, { completed: 0, total: 0 }],
] as const;
const densityState = (count: number): SpecsOverviewState => ({
  ...workflowPhasesState,
  projection: {
    ...workflowPhasesState.projection,
    items: Array.from({ length: count }, (_, index) => {
      const [title, workflow, progress] = densityRows[index % densityRows.length]!;

      return phase(`nevo-${index + 1}`, title, workflow, 'in-progress', { ...progress });
    }),
  },
});
/**
 * Scan density (owner review 2026-12-01): the list at 3, 10 and 20 Specifications, where the name
 * must stay the first thing read and the two progress bars stay supporting.
 */
export const Density: Story = {
  args: { count: 10 } as never,
  argTypes: {
    count: { control: 'inline-radio', options: [3, 10, 20] },
  } as never,
  render: (args) => {
    const { count, ...rest } = args as typeof args & { count: number };

    return <OverviewFixture {...rest} state={densityState(Number(count) || 10)} />;
  },
};
/**
 * A project Runtime that knows the specifications but not their work status or progress: ONE flat
 * list (name, key facts, when it was updated), no group of "unavailable" and no empty columns.
 * The choice is data-driven: it follows what the Runtime provides, not the runtime mode.
 */
const noStatus = (id: string, title: string, extra: Parameters<typeof createSpecItem>[0] = {}) =>
  createSpecItem({
    id,
    title,
    workflow: null,
    classification: { section: 'unknown' },
    progress: null,
    signals: null,
    currentExecutions: null,
    ...extra,
  });
const flatState: CurrentState = {
  ...loaded,
  projection: {
    ...createSpecsFixture(),
    sections: ['unknown'],
    items: [
      noStatus('a', 'Payment limits', { key: 'PAY-12', updatedAt: '2026-10-20T09:00:00Z' }),
      noStatus('b', 'Audit trail', { tags: ['Runtime'], updatedAt: '2026-10-12T09:00:00Z' }),
      noStatus('c', 'Offline mode', { updatedAt: '2026-09-30T09:00:00Z' }),
    ],
  },
};
export const FlatListWithoutStatus: Story = {
  args: { state: flatState },
  tags: ['contract'],
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole('link', { name: 'Open specification: Payment limits' });
    await expect(canvasElement.querySelector('[data-spec-layout="flat"]')).not.toBeNull();
    await expect(canvas.queryByText('Status unavailable')).toBeNull();
    await expect(canvas.queryByText('Work status not available yet')).toBeNull();
    // Only the columns of what exists: the specification and when it was last updated.
    await expect(canvasElement.querySelector('[data-spec-columns]')).toHaveTextContent(
      'SpecificationUpdated',
    );
    await expect(canvas.queryByRole('button', { name: /Specification actions: / })).toBeNull();
  },
};
/**
 * Exactly what a project Runtime provides today (no key, tags, pull requests, progress or work
 * status): the title and when it was last updated, in the flat list's own columns.
 */
const projectRuntimeState: SpecsOverviewState = {
  ...loaded,
  projection: {
    ...createSpecsFixture(),
    sections: ['requires-attention', 'in-progress', 'not-started', 'ended', 'unknown'],
    items: [
      ['logowanie-sso', 'Logowanie SSO', '2026-10-28T18:54:17Z'],
      ['limity', 'Limity płatności w trybie offline', '2026-10-27T09:12:00Z'],
      [
        'eksport',
        'Eksport raportów miesięcznych do formatu CSV z podziałem na zespoły i projekty',
        '2026-09-30T14:00:00Z',
      ],
    ].map(([id, title, updatedAt]) =>
      noStatus(id!, title!, { key: undefined, tags: [], pullRequests: [], updatedAt }),
    ),
  },
};
export const ProjectRuntimeList: Story = {
  args: { state: projectRuntimeState, locale: 'pl' },
  tags: ['contract'],
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole('link', { name: 'Otwórz specyfikację: Logowanie SSO' });
    await expect(canvasElement.querySelectorAll('[data-spec-updated] time')).toHaveLength(3);
    await expect(canvasElement.querySelector('[data-spec-metadata]')).toBeNull();
  },
};
export const ProjectRuntimeListMobile: Story = {
  tags: ['contract'],
  args: { state: projectRuntimeState, locale: 'pl' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
/** Only progress exists: the flat list keeps one progress column, still no status column. */
export const FlatListWithProgressOnly: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...flatState,
      projection: {
        ...flatState.projection,
        items: flatState.projection.items.map((item, index) => ({
          ...item,
          progress: { completed: index, total: 4 },
        })),
      },
    },
  },
};
export const FlatListMobile: Story = {
  tags: ['contract'],
  args: { state: flatState },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
export const FlatListPolish: Story = {
  tags: ['contract'],
  args: { state: flatState, locale: 'pl' },
};
/**
 * The Runtime could not read any workflow because SpecFlow was busy or recovering from a stop (a
 * held control lock, dogfood 4): the rows keep their place under "Status unavailable", each with
 * the explicit "state unavailable · busy" marker, never a flat list without states.
 */
const busyState: SpecsOverviewState = {
  ...loaded,
  projection: {
    ...createSpecsFixture(),
    sections: ['requires-attention', 'in-progress', 'not-started', 'ended', 'unknown'],
    items: [
      noStatus('nevo-2', 'Converge demo and project HTTP APIs', {
        key: undefined,
        tags: [],
        pullRequests: [],
        unreadable: { reason: 'busy' },
      }),
      noStatus('nevo-1', 'Agent workflow entry points and portable skill', {
        key: undefined,
        tags: [],
        pullRequests: [],
        unreadable: { reason: 'busy' },
      }),
    ],
  },
};
export const WorkflowBusy: Story = {
  tags: ['contract'],
  args: { state: busyState },
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole('heading', { name: 'Status unavailable' });
    await expect(canvasElement.querySelector('[data-spec-layout="grouped"]')).not.toBeNull();
    await expect(canvas.getAllByText('State unavailable · busy')).toHaveLength(2);
  },
};
export const WorkflowBusyMobilePolish: Story = {
  tags: ['contract'],
  args: { state: busyState, locale: 'pl' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvas }) => {
    await expect(await canvas.findAllByText('Stan niedostępny · zajęty')).toHaveLength(2);
  },
};
/** Real status data: grouped by status, with the situation and progress columns. */
export const GroupedByStatus: Story = {
  tags: ['contract'],
  play: async ({ canvas, canvasElement }) => {
    await canvas.findByRole('heading', { name: 'Requires attention' });
    await expect(canvasElement.querySelector('[data-spec-layout="grouped"]')).not.toBeNull();
  },
};
export const Loading: Story = {
  tags: ['contract'],
  args: { state: { collection: 'current', loading: true, refreshing: false, error: false } },
};
export const EmptyCurrent: Story = {
  tags: ['contract'],
  args: { state: { ...loaded, projection: { ...loaded.projection, items: [] } } },
};
export const EmptyArchive: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      collection: 'archive',
      projection: { ...createSpecsFixture('archive'), items: [] },
    },
  },
};
export const Unavailable: Story = {
  tags: ['contract'],
  args: { state: { collection: 'current', loading: false, refreshing: false, error: true } },
};
export const Refreshing: Story = {
  tags: ['contract'],
  args: { state: { ...loaded, refreshing: true } },
};
export const RefreshFailure: Story = {
  tags: ['contract'],
  args: { state: { ...loaded, error: true } },
};
export const Archive: Story = {
  args: { state: { ...loaded, collection: 'archive', projection: createSpecsFixture('archive') } },
  tags: ['visual'],
  parameters: { chromatic: { disableSnapshot: false } },
};

/** Full metadata is the normal Archive visual fixture; incomplete records are tested separately. */
export const ArchiveWithCompleteMetadata: Story = {
  ...Archive,
  // Same render as Archive, which keeps the snapshot; visual stories carry no assertions.
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    // RouterProvider can finish its initial route after Storybook starts play.
    // Check the final DOM instead of failing during asynchronous initialization.
    // Off-screen rows remain in the DOM; scrolling does not affect the count.
    await waitFor(
      () => {
        const rows = [...canvasElement.querySelectorAll<HTMLElement>('[data-spec-id]')];
        if (rows.length !== 18) {
          throw new Error(`Expected all 18 archived specifications; found ${rows.length}.`);
        }

        if (rows.some((row) => !row.getAttribute('data-spec-key'))) {
          throw new Error('Archive fixture must render a stable Specification key on every row.');
        }

        if (rows.some((row) => !row.querySelector('[data-spec-metadata]'))) {
          throw new Error('Archive fixture should cover tags and linked PR metadata.');
        }
      },
      { timeout: 5000 },
    );
  },
};

export const ArchiveMissingOptionalMetadata: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      collection: 'archive',
      projection: {
        ...createSpecsFixture('archive'),
        items: [
          createArchiveItem({
            id: 'legacy-import',
            key: undefined,
            tags: [],
            pullRequests: [],
            title: 'Imported archive without optional identifiers',
          }),
        ],
      },
    },
  },
  play: ({ canvasElement }) => {
    const row = canvasElement.querySelector<HTMLElement>('[data-spec-id="legacy-import"]');
    if (!row || row.getAttribute('data-spec-key') || row.querySelector('[data-spec-metadata]')) {
      throw new Error('Legacy record must not fabricate absent optional metadata.');
    }
  },
};

export const ArchiveContract: Story = {
  args: { state: { ...loaded, collection: 'archive', projection: createSpecsFixture('archive') } },
  tags: ['contract', '!autodocs'],
  play: async ({ canvas, userEvent }) => {
    const search = canvas.getByRole('textbox', { name: 'Search specifications' });
    await userEvent.type(search, 'canonical');
    if (canvas.queryByText('Requires attention')) {
      throw new Error('Archive must remain historical.');
    }

    await userEvent.click(search);
    await userEvent.keyboard('{Control>}a{/Control}');
    await userEvent.type(search, 'does-not-exist');
    canvas.getByText('No matching specifications');
    await userEvent.click(canvas.getByRole('button', { name: 'Clear search' }));
    canvas.getByText('Canonical Session, Turn and Work model');
  },
};

export const CollectionSwitch: Story = {
  tags: ['contract'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Archive' }));
    canvas.getByRole('textbox', { name: 'Search specifications' });
    if (canvas.queryByText('Requires attention')) {
      throw new Error('Current signals cannot leak into Archive.');
    }

    await userEvent.click(canvas.getByRole('radio', { name: 'Current' }));
    canvas.getByText('Requires attention');
    await userEvent.click(canvas.getByRole('button', { name: 'Specification actions' }));
    const refresh = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent === 'Refresh',
    );
    if (!refresh) {
      throw new Error('Refresh should be available in the owning header menu.');
    }

    if (!refresh.querySelector('svg')) {
      throw new Error('Refresh must have its semantic icon.');
    }

    await userEvent.click(refresh);
    if (
      !canvas.getByLabelText('Fixture interaction result').textContent?.includes('"refreshes":1')
    ) {
      throw new Error('Refresh must notify the collection owner.');
    }

    // Every new Session starts from a Specification: the list offers no standalone start.
    await userEvent.click(canvas.getByRole('button', { name: 'Specification actions' }));
    const createSession = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent === 'Create session',
    );
    if (createSession) {
      throw new Error('The Specifications list must not offer a standalone Session start.');
    }

    await userEvent.keyboard('{Escape}');
  },
};
export const LongContent: Story = {
  tags: ['contract'],
  args: { state: { ...loaded, projection: createLongContentFixture() } },
};
/**
 * A Create that is running: the operations panel sits above the list (rendered from API data, no
 * client-side ledger) and its row leads to the progress page.
 */
export const CreatingInProgress: Story = {
  tags: ['contract'],
  args: {
    operations: [runningItem(1, { title: 'Limity płatności', operationId: 'op-1' })],
  },
  play: async ({ canvas }) => {
    const link = await canvas.findByRole('link', { name: /^Limity płatności/ });
    await expect(link).toHaveAttribute('href', '/specs/new/creating/op-1');
    await expect(link).toHaveTextContent('Step 2 of 4');
    await expect(canvas.getByRole('region', { name: 'Background operations' })).toBeVisible();
  },
};

/** The panel at 320 px with a long name and a check-result row: it wraps and nothing scrolls sideways. */
export const CreatingInProgressMobile: Story = {
  tags: ['contract'],
  args: {
    operations: [
      runningItem(2, {
        title:
          'Ograniczenia płatności cyklicznych dla klientów korporacyjnych w kanałach zdalnych oraz integracji z dostawcami',
      }),
      operationItem({ status: 'recovery-required', title: 'Faktury' }),
    ],
  },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvas }) => {
    const links = await canvas.findAllByRole('link', { name: /Background|,/ });
    for (const link of links) {
      await expect(link.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
    }
  },
};
export const Polish: Story = { tags: ['contract'], args: { locale: 'pl' } };
export const ProgressStates: Story = {
  args: {
    state: {
      ...loaded,
      projection: {
        ...createSpecsFixture(),
        items: [0, 1, 9, 10, 17, 18, 19, 20, 100, 10000].map((total, index) =>
          createSpecItem({
            id: `progress-${total}`,
            title: `Aggregate task completion — ${total} tasks`,
            progress: { total, completed: index % 2 ? total : Math.floor(total / 2) },
            classification: {
              section: 'requires-attention',
              ...(index % 3 ? { reason: 'review' as const } : {}),
            },
            currentExecutions: [],
          }),
        ),
      },
    },
  },
  tags: ['contract', '!autodocs'],
  play: ({ canvas, canvasElement }) => {
    canvas.getByText('No tasks yet');
    if (canvasElement.querySelector('[data-spec-id="progress-0"] [role="progressbar"]')) {
      throw new Error('Zero tasks has no determinate bar.');
    }

    const row = canvasElement.querySelector('[data-spec-id="progress-9"]')!;
    const children = row.querySelector('[data-spec-title]')?.parentElement?.parentElement?.children;
    if (
      !children ||
      !children[1]?.hasAttribute('data-spec-summary') ||
      !children[2]?.hasAttribute('data-spec-progress')
    ) {
      throw new Error('Logical mobile order must be identity, workflow, Tasks (as the Now).');
    }

    if (!canvasElement.querySelector('[data-spec-id="progress-1"] [data-spec-summary]')) {
      throw new Error('Completion cannot remove human attention.');
    }
  },
};
export const InvalidArchiveDates: Story = {
  args: {
    state: {
      ...loaded,
      collection: 'archive',
      projection: {
        ...createSpecsFixture('archive'),
        items: [
          createArchiveItem({
            id: 'invalid-completed',
            title: 'Malformed completion date',
            completedAt: 'invalid',
          }),
          createArchiveItem({
            id: 'invalid-archived',
            title: 'Malformed archive date',
            archivedAt: 'invalid',
          }),
        ],
      },
    },
  },
  tags: ['contract', '!autodocs'],
  play: ({ canvas, canvasElement }) => {
    canvas.getAllByText('Date unavailable');
    const row = canvasElement.querySelector('[data-spec-id="invalid-completed"]')!;
    if (!row.textContent?.includes('Closed') || row.querySelector('time')) {
      throw new Error('An invalid date is not replaced with another one.');
    }

    if (
      canvasElement.querySelector('[role="progressbar"]') ||
      canvasElement.querySelector('[data-spec-progress]')
    ) {
      throw new Error('Archive has no operational progress.');
    }
  },
};
export const MetadataOverflow: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      projection: {
        ...createLongContentFixture(),
        items: [
          createSpecItem({
            ...createLongContentFixture().items[0]!,
            tags: [
              'Very long stable product area label with realistic content',
              'Runtime',
              'Provider',
              'Auth',
            ],
          }),
        ],
      },
    },
  },
  play: ({ canvas, canvasElement }) => {
    canvas.getByText('+2');
    if (canvasElement.textContent?.includes('TASK-')) {
      throw new Error('Source-specific Task text must stay out of bounded rows.');
    }
  },
};

export const SearchDisclosure: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      projection: {
        ...createSpecsFixture(),
        items: [
          ...createSpecsFixture().items,
          ...Array.from({ length: 7 }, (_, index) =>
            createSpecItem({ id: `new-${index}`, title: `Planning draft ${index}` }),
          ),
        ],
      },
    },
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', { name: 'Collapse Requires attention section' }),
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Collapse Not started section' }));
    const search = canvas.getByRole('textbox', { name: 'Search specifications' });
    await userEvent.type(search, 'Deterministic');
    const forced = canvas.getByRole('button', {
      name: 'Requires attention section expanded while search is active',
    });
    if (
      forced.getAttribute('aria-expanded') !== 'true' ||
      forced.getAttribute('aria-disabled') !== 'true'
    ) {
      throw new Error('Search must force accessible expanded, disabled disclosure.');
    }

    await userEvent.click(forced);
    forced.focus();
    await userEvent.keyboard('{Enter} ');
    if (
      !canvas
        .getByRole('link', {
          name: 'Open specification: Deterministic admission and execution boundaries',
        })
        .checkVisibility()
    ) {
      throw new Error('Search matches must remain visible.');
    }

    if (canvasElement.querySelectorAll('[data-spec-section-header]').length !== 1) {
      throw new Error('Zero-match sections must be omitted.');
    }

    const section = forced.closest('section')!;
    if (!section.querySelector('[data-spec-section-header]')?.textContent?.includes('1')) {
      throw new Error('Filtered section counts must reflect matches.');
    }

    await userEvent.type(search, 'does-not-exist', {
      initialSelectionStart: 0,
      initialSelectionEnd: 100,
    });
    canvas.getByText('No matching specifications');
    await userEvent.type(search, 'Runtime', { initialSelectionStart: 0, initialSelectionEnd: 100 });
    canvas.getByRole('button', {
      name: 'Requires attention section expanded while search is active',
    });
    await userEvent.clear(search);
    canvas.getByRole('button', { name: 'Expand Requires attention section' });
    canvas.getByRole('button', { name: 'Expand Not started section' });
    canvas.getByRole('button', { name: 'Collapse In progress section' });
    // Ended returns to its default, collapsed, once the search is cleared.
    canvas.getByRole('button', { name: 'Expand Ended section' });
  },
};

export const MissingKey: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      projection: {
        ...createSpecsFixture(),
        items: createSpecsFixture().items.map((item, index) => ({
          ...item,
          key: index === 1 ? undefined : item.key,
        })),
      },
    },
  },
  play: CurrentContract.play,
};

export const ArchiveLifecycle: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      collection: 'archive',
      projection: {
        revision: 'lifecycle-fixture',
        collection: 'archive',
        items: [
          createArchiveItem({
            id: 'completed',
            title: 'Completed specification',
            completedAt: '2026-09-22T14:00:00Z',
            updatedAt: '2099-01-01T00:00:00Z',
          }),
          createArchiveItem({
            id: 'archived',
            title: 'Archived specification',
            archivedAt: '2026-09-25T09:00:00Z',
          }),
          createArchiveItem({
            id: 'both',
            title: 'Completed then archived',
            completedAt: '2026-09-22T14:00:00Z',
            archivedAt: '2026-09-25T09:00:00Z',
          }),
          createArchiveItem({
            id: 'undated',
            title: 'Imported historical specification',
            updatedAt: '2099-01-01T00:00:00Z',
          }),
          createArchiveItem({
            id: 'worktree-mismatch',
            title: 'Archived in a worktree made again',
            archivedAt: '2026-09-20T09:00:00Z',
            unreadable: { reason: 'worktree-mismatch' },
          }),
        ],
      },
    },
  },
  play: ({ canvasElement }) => {
    const rows = canvasElement.querySelectorAll('[data-spec-id]');
    const history = (id: string) =>
      canvasElement.querySelector(`[data-spec-id="${id}"] [data-spec-summary]`);
    if (
      !history('completed')?.textContent?.includes('Sep 22, 2026') ||
      !history('archived')?.textContent?.includes('Sep 25, 2026') ||
      !history('both')?.textContent?.includes('Sep 25, 2026') ||
      !history('both')?.textContent?.includes('Closed') ||
      rows[0]?.getAttribute('data-spec-id') !== 'archived'
    ) {
      throw new Error('Authoritative lifecycle timestamps must drive Archive history.');
    }

    const unread = history('worktree-mismatch')?.textContent;
    if (!unread?.includes('Sep 20, 2026') || !unread.includes('does not recognize')) {
      throw new Error('A checkout that cannot be used keeps the date it was closed.');
    }

    if (rows[4]?.querySelector('time') || !rows[4]?.textContent?.includes('Closed')) {
      throw new Error('Undated Archive membership must not invent completion/date.');
    }

    if (
      canvasElement.textContent?.includes('2099') ||
      canvasElement.querySelector('[data-spec-section-header]')
    ) {
      throw new Error('Archive must not use update timestamps or Current sections.');
    }
  },
};

export const ArchiveLifecycleMobile: Story = {
  ...ArchiveLifecycle,
  tags: ['contract'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};

/** The pull request stands beside the date; without one its place is empty. */
export const ArchivePullRequests: Story = {
  tags: ['contract'],
  args: {
    locale: 'pl',
    state: {
      ...loaded,
      collection: 'archive',
      projection: {
        revision: 'closed-through-a-request',
        collection: 'archive',
        items: [
          createArchiveItem({
            id: 'with',
            key: 'shop-4',
            title: 'Checkout with saved cards',
            tags: [],
            archivedAt: '2026-12-30T09:00:00Z',
            pullRequests: [{ number: 83, url: 'https://example.test/pull/83' }],
          }),
          createArchiveItem({
            id: 'without',
            key: 'shop-3',
            title: 'Order history',
            tags: [],
            archivedAt: undefined,
            pullRequests: undefined,
          }),
          createArchiveItem({
            id: 'unusable',
            key: 'shop-2',
            title: 'Payments by bank transfer',
            tags: [],
            archivedAt: '2026-12-28T09:00:00Z',
            pullRequests: [{ number: 71, url: 'https://example.test/pull/71' }],
            unreadable: { reason: 'worktree-missing' },
          }),
        ],
      },
    },
  },
  play: async ({ canvas }) => {
    await expect(
      (await canvas.findAllByRole('link', { name: /^PR #/ })).map((link) =>
        link.getAttribute('href'),
      ),
    ).toEqual(['https://example.test/pull/83', 'https://example.test/pull/71']);
  },
};
export const ArchivePullRequestsOnPhone: Story = {
  ...ArchivePullRequests,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};

export const Dense: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      projection: {
        ...createSpecsFixture(),
        items: Array.from({ length: 42 }, (_, index) =>
          createSpecItem({
            ...createSpecsFixture().items[index % 8]!,
            id: `dense-${index}`,
            title: `${createSpecsFixture().items[index % 8]!.title} — phase ${index + 1}`,
          }),
        ),
      },
    },
  },
};

export const ConfiguredOrder: Story = {
  tags: ['contract'],
  args: {
    state: {
      ...loaded,
      projection: {
        ...createSpecsFixture(),
        sections: ['not-started', 'in-progress'],
        items: createSpecsFixture().items.filter(
          (item) =>
            item.classification.section === 'not-started' ||
            item.classification.section === 'in-progress',
        ),
      },
    },
  },
  play: ({ canvasElement }) => {
    const sections = [...canvasElement.querySelectorAll('[data-spec-section-header] h2')].map(
      (element) => element.textContent,
    );
    if (sections.join('|') !== 'Not started|In progress') {
      throw new Error('Frontend must render server-supplied section availability and order.');
    }
  },
};
export const ReadOnlyPreview: Story = {
  tags: ['contract'],
  args: { interactive: false },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Specification actions' }));
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    if (!items.some((item) => item.textContent === 'Refresh')) {
      throw new Error('Refresh stays available in a read-only preview.');
    }

    await userEvent.keyboard('{Escape}');
  },
};
export const Mobile: Story = {
  ...LongContent,
  tags: ['visual'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  parameters: { chromatic: { disableSnapshot: false } },
};

export const SourceLifecycle: Story = {
  tags: ['contract'],
  render: () => <SourceLifecycleFixture />,
  play: async ({ canvas, userEvent }) => {
    canvas.getByRole('status', { name: 'Loading specifications' });
    await userEvent.click(canvas.getByRole('radio', { name: 'Archive' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Resolve Current' }));
    if (canvas.queryByText('Requires attention')) {
      throw new Error('A late Current response must not leak into Archive.');
    }

    await userEvent.click(canvas.getByRole('button', { name: 'Resolve Archive' }));
    await canvas.findByText('Canonical Session, Turn and Work model');
    await userEvent.click(canvas.getByRole('button', { name: 'Specification actions' }));
    const refresh = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent === 'Refresh',
    );
    if (!refresh) {
      throw new Error('Missing scoped refresh.');
    }

    await userEvent.click(refresh);
    canvas.getByText('Canonical Session, Turn and Work model');
    await userEvent.click(canvas.getByRole('button', { name: 'Fail Archive' }));
    await canvas.findByRole('alert');
    canvas.getByText('Canonical Session, Turn and Work model');
    await userEvent.click(canvas.getByRole('button', { name: 'Retry' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Resolve Archive' }));
    await canvas.findByText('Canonical Session, Turn and Work model');
    if (canvas.queryByRole('alert')) {
      throw new Error('Successful retry must clear the error.');
    }
  },
};

export const InvalidSourceAggregate: Story = {
  tags: ['integration', '!autodocs'],
  render: () => <SourceLifecycleFixture />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Resolve invalid Current' }));
    await canvas.findByRole('alert');
    if (canvasElement.querySelector('[data-spec-id]')) {
      throw new Error(
        'Invalid producer aggregates must enter source failure, not clamp the facts.',
      );
    }
  },
};
