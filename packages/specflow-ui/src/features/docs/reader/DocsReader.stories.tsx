import { useMemo } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor, within } from 'storybook/test';
import { createFixtureSpecsOverviewApi } from '../../../../test-support/specs/overview/api';
import { createWorkspaceIntegrationApi } from '../../../../test-support/specs/workspace/api';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { createSpecFlowRouter } from '../../../app/router';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { createAuthStore } from '../../../auth/store';
import type { AppLocale } from '../../../i18n/i18n';
import { StoryLocalization } from '../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../services';
import { settleViewport } from '../../../test-support/viewportSettle.stories-support';
import type { CurrentWorkspaceState } from '../current-workspace/currentWorkspace';
import { currentDocsWorkspace } from '../current-workspace/currentWorkspaceStore';
import type { DocsReaderOpener } from './readerLocation';
import {
  createFixtureDocsApi,
  releaseNewerTree,
  fixtureWorkspaceList,
  type ReaderFixtureScenario,
} from './readerFixtureApi.stories-support';

/*
 * The documentation reader composed through the real application: router, App Shell, navigation,
 * query client and the reader's own ports, served by an in-memory fixture Runtime. Resize the frame
 * (or use the viewport toolbar) for Wide, Compact and Narrow.
 */

interface ReaderStoryArgs {
  /** The address the tab opens. */
  path: string;
  scenario: ReaderFixtureScenario;
  /** Only the project folder is registered (no picker). */
  single?: boolean;
  /** The tab's current workspace before the address is opened (session storage). */
  remembered?: CurrentWorkspaceState;
  /** Entered from a Session's Context (the way back, "this Session's workspace"). */
  fromSession?: boolean;
  /** Workspaces listed as available whose checkout answers `409`. */
  unavailable?: string[];
  /** How the address's history entry was opened (it survives a reload). */
  openedFrom?: DocsReaderOpener;
  /** This document goes away the moment it is read. */
  removeOnRead?: string;
  /** This document's article answers a newer corpus than the first tree (see the fixture). */
  newerArticle?: string;
  /** The interface language (English unless a review needs another). */
  locale?: AppLocale;
}

/** The router of the story on screen, so a play function can step browser history. */
let storyRouter: ReturnType<typeof createSpecFlowRouter> | undefined;
const router = () => {
  if (!storyRouter) {
    throw new Error('No story router');
  }

  return storyRouter;
};

/** The Specification `sso`, bound to the ui-1234 worktree. */
const ssoWorkspace = createWorkspaceIntegrationApi();
const specificationApi = {
  getSpecificationWorkspace: async () => {
    const dto = await ssoWorkspace.getSpecificationWorkspace('api-integration');

    return {
      ...dto,
      workspaceId: 'ws-sso',
      specification: {
        ...dto.specification,
        title: 'Single sign-on with the corporate identity provider',
      },
    };
  },
};

function ReaderScreen({
  path,
  scenario,
  single,
  remembered,
  fromSession,
  unavailable,
  openedFrom,
  removeOnRead,
  newerArticle,
  locale = 'en',
}: ReaderStoryArgs) {
  const setup = useMemo(() => {
    const query = createSpecFlowQueryClient();
    query.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
    const defaults = createSpecFlowAppServices();
    const authStore = createAuthStore(defaults.authApi, {
      authenticationRequired: false,
      authenticated: false,
      user: { id: 'story', name: 'Demo' },
      loginMethods: { password: { enabled: false }, oidc: [] },
    });
    const services = createSpecFlowAppServices({
      authStore,
      specsOverviewApi: createFixtureSpecsOverviewApi(),
      runtimeInfoApi: { getInfo: () => Promise.resolve({ dataMode: 'project' }) },
      workspaceApi: { list: () => Promise.resolve(fixtureWorkspaceList({ single })) },
      specificationApi,
      docsApi: createFixtureDocsApi(scenario, { unavailable, removeOnRead, newerArticle }),
    });
    // The tab's store is per browser tab: each story starts from its own value.
    currentDocsWorkspace.replace(remembered ?? { source: 'project-folder' });
    const history = createMemoryHistory({ initialEntries: [path] });
    if (fromSession) {
      currentDocsWorkspace.enterSession();
      history.replace('/docs', {
        docsReader: {
          source: 'session',
          sessionId: 's-42',
          sessionTitle: 'Fix the login redirect after token refresh',
        },
      });
    }

    if (openedFrom) {
      history.replace(path, { docsReader: { openedFrom } });
    }

    storyRouter = createSpecFlowRouter(history, services);

    return { query, router: storyRouter };
  }, [
    path,
    scenario,
    single,
    remembered,
    fromSession,
    unavailable,
    openedFrom,
    removeOnRead,
    newerArticle,
  ]);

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

const main = '/workspaces/ws-main/docs';
const meta = {
  title: 'SpecFlow/Screens/Documentation reader',
  component: ReaderScreen,
  tags: ['contract'],
  parameters: { layout: 'fullscreen', chromatic: { disableSnapshot: true } },
  args: { path: '/docs', scenario: 'reader' },
  argTypes: { locale: { control: 'inline-radio', options: ['en', 'pl'] } },
} satisfies Meta<typeof ReaderScreen>;
export default meta;
type Story = StoryObj<typeof meta>;

/** First view: the tree and, on split layouts, the documentation's root index. */
export const Default: Story = {
  tags: ['!contract'],
  argTypes: {
    path: {
      control: 'select',
      options: [
        '/docs',
        `${main}/product.specflow.ui.interaction-model`,
        `${main}/architecture.runtime.workspace-registry`,
        '/workspaces/ws-sso/docs/product.specflow.ui.authentication-recovery',
      ],
    },
    scenario: {
      control: 'select',
      options: [
        'reader',
        'no-root-index',
        'loading',
        'not-configured',
        'empty-corpus',
        'skipped-one',
        'skipped-many',
        'forbidden',
        'docs-unavailable',
        'not-served',
        'index-building',
        'endpoint-unreachable',
        'index-unavailable',
        'semantic-disabled',
        'no-word-match',
        'search-slow',
        'search-pending',
        'search-failed',
      ],
    },
  },
};
export const Article: Story = { args: { path: `${main}/product.specflow.ui.interaction-model` } };
/** A Mermaid fence is drawn as a diagram, the same as in the Documents preview. */
export const Diagram: Story = {
  args: { path: `${main}/architecture.readme` },
  play: async () => {
    // The overview and the small sequence: both drawn (Mermaid loads on first use; CI is slower).
    await waitFor(
      () => expect(within(document.body).getAllByRole('img', { name: 'Diagram' })).toHaveLength(2),
      { timeout: 12000 },
    );
  },
};
/** An address with a section opens the article at that section, focus on its heading. */
const sectionLink = `${main}/product.specflow.ui.interaction-model#${encodeURIComponent('ui-interaction-model/back-and-close')}`;
export const SectionDeepLink: Story = {
  args: { path: sectionLink },
};
/**
 * Opening an address with a section (at a settled width) focuses that section's heading; choosing
 * a Contents entry marks it as the current section.
 */
export const SectionDeepLinkFocus: Story = {
  args: { path: main },
  play: async ({ userEvent }) => {
    await settleViewport(1440, 900);
    await screen().findByRole('heading', { level: 1, name: 'Nevo SpecFlow documentation' });
    router().history.push(sectionLink);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Back and Close'));
    await expect(document.activeElement?.tagName).toBe('H2');
    const contents = within(screen().getByRole('complementary', { name: /contents/i }));
    const entry = contents.getByRole('link', { name: 'Responsive shell' });
    await userEvent.click(entry);
    await waitFor(() => expect(entry.getAttribute('aria-current')).toBe('location'));
  },
};
export const LongTitle: Story = {
  args: { path: `${main}/architecture.runtime.workspace-registry` },
};
export const ProposalDocument: Story = {
  args: { path: `${main}/ideas.semantic-docs.surfaces-and-setup` },
};
export const FeatureWorktree: Story = {
  args: { path: '/workspaces/ws-sso/docs/product.specflow.ui.authentication-recovery' },
};
export const SkippedOne: Story = {
  args: { scenario: 'skipped-one', path: main },
  globals: { viewport: { value: 'phone390', isRotated: false } },
  play: async ({ userEvent }) => {
    await settleViewport(390, 844);
    const body = screen();
    const skipped = await body.findByRole('button', { name: /^1 document is skipped/ });
    const panelHeight = () =>
      document.getElementById(skipped.getAttribute('aria-controls') ?? '')?.getBoundingClientRect()
        .height ?? 0;
    await expect(skipped).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(panelHeight()).toBe(0));

    const field = body.getByRole('searchbox', { name: 'Search documentation' });
    await userEvent.type(field, 'back narrow');
    await expect(await body.findByRole('button', { name: /^UI interaction model/ })).toBeVisible();
    await expect(skipped).toHaveAttribute('aria-expanded', 'false');

    skipped.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(panelHeight()).toBeGreaterThan(0));
    await expect(body.getByText(/Frontmatter:.*found "wip"/)).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect(skipped).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(panelHeight()).toBe(0));
  },
};
export const SkippedMany: Story = {
  args: { scenario: 'skipped-many' },
  play: async ({ userEvent }) => {
    await settleViewport(390, 600);
    const field = await screen().findByRole('searchbox', { name: 'Search documentation' });
    const pane = field.closest('[data-tree-pane]')!;
    const viewport = pane.querySelector<HTMLElement>('.scroll-area-viewport')!;
    const disclosure = screen().getByRole('button', { name: /documents are skipped/ });
    await expect(disclosure.closest('.scroll-area-viewport')).toBe(viewport);
    await userEvent.click(disclosure);
    const bar = field.closest('[role="search"]')!;
    await expect(viewport.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      bar.getBoundingClientRect().bottom,
    );
    await expect(viewport.clientHeight).toBeGreaterThan(100);
    await settleViewport();
  },
};
export const IndexBuilding: Story = { args: { scenario: 'index-building' } };
export const NoRootIndex: Story = { args: { scenario: 'no-root-index' } };
export const SingleWorkspace: Story = { args: { single: true } };
export const Loading: Story = {
  args: { scenario: 'loading', path: `${main}/product.specflow.ui.interaction-model` },
};
export const NotConfigured: Story = {
  args: { scenario: 'not-configured', path: '/workspaces/ws-reader/docs' },
  play: async ({ userEvent }) => {
    await settleViewport(390, 844);
    const body = screen();
    await expect(await body.findByText('No project documentation')).toBeVisible();
    await expect(body.getByText(/Nevo documentation metadata/)).toBeVisible();
    const refresh = body.getByRole('button', { name: 'Refresh' });
    await userEvent.click(refresh);
    await expect(await body.findByText('No project documentation')).toBeVisible();
  },
};
export const EmptyCorpus: Story = {
  args: { scenario: 'empty-corpus', path: '/workspaces/ws-reader/docs' },
  play: async () => {
    await settleViewport(1440, 900);
    await screen().findByText('No documents yet');
    await expect(screen().queryByText(/none passed validation/)).toBeNull();
    // Narrow: the same message under the picker.
    await settleViewport(375, 812);
    await screen().findByText('No documents yet');
    await expect(screen().queryByRole('navigation', { name: 'Documents' })).toBeNull();
  },
};
/** Documentation files exist, but every one has errors: a warning and the skipped files. */
export const AllDocumentsSkipped: Story = {
  args: { scenario: 'all-skipped', path: '/workspaces/ws-reader/docs' },
  play: async ({ userEvent }) => {
    await settleViewport(1440, 900);
    const body = screen();
    await body.findByText('Documentation files exist, but none passed validation');
    await expect(body.queryByText('No documents yet')).toBeNull();
    await userEvent.click(body.getByRole('button', { name: /documents are skipped/ }));
    await waitFor(() => expect(body.getAllByText(/^docs\//).length).toBeGreaterThan(1));
    // Narrow: the same warning and files under the picker, not an empty project.
    await settleViewport(375, 812);
    await body.findByText('Documentation files exist, but none passed validation');
    await expect(body.queryByText('No documents yet')).toBeNull();
    await expect(body.getByRole('button', { name: /documents are skipped/ })).toBeTruthy();
  },
};
export const DocsUnavailable: Story = { args: { scenario: 'docs-unavailable' } };
/** Demo data: the reason, and no Try again (asking again cannot change it). */
export const NotServed: Story = {
  args: { scenario: 'not-served' },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement);
    await expect(
      await body.findByText('Project documentation is not available in the demo'),
    ).toBeTruthy();
    await expect(body.queryByRole('button', { name: 'Retry' })).toBeNull();
  },
};
export const Forbidden: Story = { args: { scenario: 'forbidden' } };
export const UnknownDocument: Story = {
  args: { path: `${main}/product.specflow.ui.single-sign-on` },
};
export const SupersededDocument: Story = {
  args: { path: `${main}/product.specflow.ui.navigation-v0` },
};
/** A pick the list allowed, but the checkout cannot be read now: the attention Alert. */
export const PickedWorkspaceUnavailable: Story = {
  args: {
    path: '/workspaces/ws-reader/docs',
    unavailable: ['ws-reader'],
    remembered: { workspaceId: 'ws-reader', source: 'pick' },
  },
};
/** The remembered workspace is registered but unavailable: the project folder, quietly. */
export const RememberedWorkspaceUnavailable: Story = {
  args: { remembered: { workspaceId: 'ws-gone', source: 'remembered' } },
};
/** The remembered workspace is no longer registered. */
export const RememberedWorkspaceRemoved: Story = {
  args: { remembered: { workspaceId: 'ws-removed-long-ago', source: 'remembered' } },
};
/** Entered from a Session's Context: the way back and "this Session's workspace". */
export const SessionEntry: Story = { args: { fromSession: true } };

const screen = () => within(document.body);

/** The scrolling ancestor of an element (the article's own scroll area). */
function scrollerOf(element: HTMLElement): HTMLElement {
  let node = element.parentElement;
  while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) {
    node = node.parentElement;
  }

  if (!node) {
    throw new Error('No scrolling ancestor');
  }

  return node;
}

/** Picking another workspace reloads the tree and keeps the open document's id. */
export const PickerReloadsTree: Story = {
  args: { path: `${main}/product.specflow.ui.authentication-recovery` },
  play: async ({ userEvent }) => {
    await settleViewport(1440, 900);
    const body = screen();
    await body.findByRole('heading', { level: 1, name: 'Authentication recovery' });
    const tree = body.getByRole('navigation', { name: 'Documents' });
    await expect(within(tree).queryByRole('button', { name: /^Single sign-on/ })).toBeNull();
    await userEvent.click(body.getByRole('button', { name: /nevo-specflow/ }));
    await userEvent.click(
      await body.findByRole('option', { name: /ui-1234-single-sign-on-with-the-corporate/ }),
    );
    // The worktree's own tree (it has a Single sign-on document) and its version of the article.
    const reloaded = await body.findByRole('button', { name: /^Single sign-on/ });
    await expect(reloaded.closest('nav')?.getAttribute('aria-label')).toBe('Documents');
    await waitFor(() =>
      expect(body.getByText(/sends the user to the corporate identity provider/)).toBeTruthy(),
    );
  },
};

const interactionModel = `${main}/product.specflow.ui.interaction-model`;
const aiSessionUx = `${main}/product.specflow.ui.ai-session-ux`;
const path = () => router().state.location.pathname;

/** Scrolls the article to a reading position and waits until it is there. */
async function readTo(heading: HTMLElement, top: number) {
  const scroller = scrollerOf(heading);
  scroller.scrollTo({ top });
  await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(top - 100));
}

/** The article is shown again at a remembered reading position (more than `top`). */
async function readingAt(name: string, top: number) {
  const heading = await screen().findByRole('heading', { level: 1, name });
  await waitFor(() => expect(scrollerOf(heading).scrollTop).toBeGreaterThan(top));
}

/**
 * Without the contents column the Contents button sits at the right of the header, just before the
 * `...` menu (as in the Documents preview), and opens the sheet with focus back on it.
 */
export const ContentsBesideActions: Story = {
  args: { path: interactionModel },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ userEvent }) => {
    await settleViewport(375, 812);
    const body = screen();
    const contents = await body.findByRole('button', { name: 'Open contents' });
    const more = body.getByRole('button', { name: 'More actions' });
    const gap = more.getBoundingClientRect().left - contents.getBoundingClientRect().right;
    // The Documents preview's spacing between its Contents button and its header actions.
    await expect(Math.round(gap)).toBe(8);
    await userEvent.click(contents);
    await body.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(contents));
  },
};

/**
 * Narrow: a link changes the address and pushes another article; browser Back and Forward and the
 * header Back follow the history, each article at its reading position, without adding entries.
 */
export const NarrowHopAndBack: Story = {
  args: { path: main },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ userEvent }) => {
    await settleViewport(375, 812);
    const body = screen();
    await userEvent.click(await body.findByRole('button', { name: 'product' }));
    await userEvent.click(await body.findByRole('button', { name: 'specflow' }));
    await userEvent.click(await body.findByRole('button', { name: 'ui' }));
    await userEvent.click(await body.findByRole('button', { name: /UI interaction model/ }));
    await readTo(await body.findByRole('heading', { level: 1, name: 'UI interaction model' }), 400);
    await expect(path()).toBe(interactionModel);
    const entries = router().history.length;
    // The first of the two links (the text's; Related repeats it).
    await userEvent.click(body.getAllByRole('link', { name: 'AI-session UX' })[0]!);
    await body.findByRole('heading', { level: 1, name: 'AI-session UX' });
    await expect(path()).toBe(aiSessionUx);
    await expect(router().history.length).toBe(entries + 1);
    // Browser Back: the previous article at its reading position; Forward: the hop again.
    router().history.back();
    await readingAt('UI interaction model', 300);
    await expect(path()).toBe(interactionModel);
    router().history.forward();
    await body.findByRole('heading', { level: 1, name: 'AI-session UX' });
    await expect(path()).toBe(aiSessionUx);
    // The header Back is the same step back, named for the previous article.
    await userEvent.click(
      await body.findByRole('button', { name: 'Back to UI interaction model' }),
    );
    await readingAt('UI interaction model', 300);
    await expect(path()).toBe(interactionModel);
    await userEvent.click(body.getByRole('button', { name: 'Back to Documentation' }));
    await body.findByRole('navigation', { name: 'Documents' });
    await waitFor(() => expect(path()).toBe(main));
    // Every step moved through the same entries: none was added.
    await expect(router().history.length).toBe(entries + 1);
  },
};

/**
 * A reload of a hop (remounted at its address; the entry still says a link opened it): the
 * address's article alone over the tree, whose Back replaces the address with the tree's; widening
 * shows the same article beside the tree.
 */
export const NarrowReloadAfterHop: Story = {
  args: {
    path: aiSessionUx,
    openedFrom: {
      entry: 'before-reload',
      documentId: 'product.specflow.ui.interaction-model',
      link: true,
    },
  },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ userEvent }) => {
    await settleViewport(375, 812);
    const body = screen();
    await body.findByRole('heading', { level: 1, name: 'AI-session UX' });
    await settleViewport(1440, 900);
    await body.findByRole('heading', { level: 1, name: 'AI-session UX' });
    const tree = body.getByRole('navigation', { name: 'Documents' });
    await expect(
      within(tree)
        .getByRole('button', { name: /AI-session UX/ })
        .getAttribute('aria-current'),
    ).toBe('true');
    await settleViewport(375, 812);
    await userEvent.click(await body.findByRole('button', { name: 'Back to Documentation' }));
    await waitFor(() => expect(path()).toBe(main));
    await expect(router().history.length).toBe(1);
  },
};

/**
 * The corpus changes between the tree and the article (tree A, article B, then tree B): until the
 * tree describes B, neither the article nor the older tree is shown, only loading states.
 */
export const RevisionsReconcile: Story = {
  args: { path: interactionModel, newerArticle: 'product.specflow.ui.interaction-model' },
  play: async () => {
    await settleViewport(1440, 900);
    const body = screen();
    await body.findByRole('status', { name: 'Loading documents' });
    // Held a while: the article of B never renders beside the tree of A.
    await expect(
      waitFor(
        () =>
          expect(
            body.getByRole('heading', { level: 1, name: 'UI interaction model' }),
          ).toBeTruthy(),
        {
          timeout: 400,
        },
      ),
    ).rejects.toThrow();
    await expect(body.queryByRole('navigation', { name: 'Documents' })).toBeNull();
    releaseNewerTree();
    await body.findByRole('heading', { level: 1, name: 'UI interaction model' });
    await body.findByRole('navigation', { name: 'Documents' });
  },
};

/**
 * Narrow: Back and Forward pressed in quick succession land on a consistent stack, and widening
 * and narrowing with an article open keeps showing the address's article.
 */
export const NarrowFastHistoryAndResize: Story = {
  args: { path: main },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ userEvent }) => {
    await settleViewport(375, 812);
    const body = screen();
    await userEvent.click(await body.findByRole('button', { name: 'product' }));
    await userEvent.click(await body.findByRole('button', { name: 'specflow' }));
    await userEvent.click(await body.findByRole('button', { name: 'ui' }));
    await userEvent.click(await body.findByRole('button', { name: /UI interaction model/ }));
    await body.findByRole('heading', { level: 1, name: 'UI interaction model' });
    await userEvent.click(body.getAllByRole('link', { name: 'AI-session UX' })[0]!);
    await body.findByRole('heading', { level: 1, name: 'AI-session UX' });
    const entries = router().history.length;
    for (const step of ['back', 'forward', 'back', 'forward'] as const) {
      router().history[step]();
    }

    await waitFor(() => expect(path()).toBe(aiSessionUx));
    await body.findByRole('heading', { level: 1, name: 'AI-session UX' });
    // Still the hop over the first article: its Back names it and returns to it.
    await userEvent.click(
      await body.findByRole('button', { name: 'Back to UI interaction model' }),
    );
    await body.findByRole('heading', { level: 1, name: 'UI interaction model' });
    await waitFor(() => expect(path()).toBe(interactionModel));
    router().history.back();
    router().history.forward();
    router().history.back();
    await waitFor(() => expect(path()).toBe(main));
    await body.findByRole('navigation', { name: 'Documents' });
    await waitFor(() =>
      expect(body.queryByRole('heading', { level: 1, name: 'UI interaction model' })).toBeNull(),
    );
    await expect(router().history.length).toBe(entries);
    // An article open while the width changes: Wide shows it beside the tree, Narrow stacks it.
    router().history.forward();
    await body.findByRole('heading', { level: 1, name: 'UI interaction model' });
    await settleViewport(1440, 900);
    await body.findByRole('heading', { level: 1, name: 'UI interaction model' });
    await body.findByRole('navigation', { name: 'Documents' });
    await settleViewport(375, 812);
    await body.findByRole('heading', { level: 1, name: 'UI interaction model' });
    await expect(body.getByRole('button', { name: 'Back to Documentation' })).toBeTruthy();
    await expect(path()).toBe(interactionModel);
  },
};

/**
 * The tree is one Tab stop; arrows, Home and End move, Right and Left expand and collapse. Choosing
 * the document already shown (the root index too) adds no history entry.
 */
export const TreeKeyboard: Story = {
  args: { path: main },
  play: async ({ userEvent }) => {
    await settleViewport(1440, 900);
    const body = screen();
    const tree = await body.findByRole('navigation', { name: 'Documents' });
    const current = within(tree).getByRole('button', { name: /Nevo SpecFlow documentation/ });
    await expect(current.getAttribute('aria-current')).toBe('true');
    await expect(current.tabIndex).toBe(0);
    const entries = router().history.length;
    await userEvent.click(current);
    await expect(path()).toBe(main);
    await expect(
      within(tree)
        .getAllByRole('button')
        .filter((row) => row.tabIndex === 0),
    ).toHaveLength(1);
    current.focus();
    await userEvent.keyboard('{Home}');
    const first = within(tree).getByRole('button', { name: 'architecture' });
    await expect(document.activeElement).toBe(first);
    await userEvent.keyboard('{ArrowRight}');
    await expect(first.getAttribute('aria-expanded')).toBe('true');
    await userEvent.keyboard('{ArrowRight}');
    await expect(document.activeElement).not.toBe(first);
    await userEvent.keyboard('{ArrowLeft}');
    await expect(document.activeElement).toBe(first);
    await userEvent.keyboard('{ArrowLeft}');
    await expect(first.getAttribute('aria-expanded')).toBe('false');
    await userEvent.keyboard('{End}');
    await expect(document.activeElement?.textContent).toContain('Słownik pojęć');
    await userEvent.keyboard('{Enter}');
    await body.findByRole('heading', { level: 1, name: 'Słownik pojęć' });
    await expect(router().history.length).toBe(entries + 1);
    await userEvent.keyboard('{Enter}');
    await expect(router().history.length).toBe(entries + 1);
  },
};

/**
 * A stray redirect would pull the user back into the reader within a few frames: waiting for the
 * address to leave `/` must keep failing for a bounded time.
 */
async function staysOnSpecifications() {
  await expect(
    waitFor(() => expect(router().state.location.pathname).not.toBe('/'), { timeout: 500 }),
  ).rejects.toThrow();
}

/** Leaving the reader (navigation, then browser Back) lands where the user went, not back in. */
export const LeaveAndComeBack: Story = {
  args: { path: `${main}/product.specflow.ui.interaction-model` },
  play: async ({ userEvent }) => {
    await settleViewport(1440, 900);
    const body = screen();
    await body.findByRole('heading', { level: 1, name: 'UI interaction model' });
    await userEvent.click(body.getByRole('link', { name: 'Specifications' }));
    await waitFor(() => expect(router().state.location.pathname).toBe('/'));
    await staysOnSpecifications();
    router().history.back();
    await waitFor(() =>
      expect(router().state.location.pathname).toBe(
        `${main}/product.specflow.ui.interaction-model`,
      ),
    );
    await body.findByRole('heading', { level: 1, name: 'UI interaction model' });
    router().history.forward();
    await waitFor(() => expect(router().state.location.pathname).toBe('/'));
    await staysOnSpecifications();
  },
};

/**
 * The search: results once typing pauses (a live status with the count), a result opens its
 * section with focus on the heading, the proposals checkbox keeps focus and its hint opens by
 * keyboard, Escape returns to the tree with the field focused.
 */
export const SearchFlow: Story = {
  args: { path: main },
  play: async ({ userEvent }) => {
    await settleViewport(1440, 900);
    const body = screen();
    const field = await body.findByRole('searchbox', { name: 'Search documentation' });
    await userEvent.type(field, 'back narrow');
    // Shown on the status row and read once by the hidden live region.
    await waitFor(() => expect(body.getAllByText('2 results')).toHaveLength(2));
    await expect(liveSearchStatus().textContent).toBe('2 results');
    await userEvent.click(body.getByRole('button', { name: /^UI interaction model/ }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Back and Close'));

    await userEvent.clear(field);
    await userEvent.type(field, 'workspace-aware reader');
    const include = await body.findByRole('checkbox', { name: /^Include proposals \(\d+\)$/ });
    await waitFor(() => expect(body.getAllByText('No matching documents')).toHaveLength(2));
    await expect(include.getAttribute('aria-checked')).toBe('false');
    include.focus();
    await userEvent.keyboard(' ');
    await waitFor(() => expect(include.getAttribute('aria-checked')).toBe('true'));
    await expect(document.activeElement).toBe(include);
    await waitFor(() =>
      expect(body.getByRole('checkbox', { name: /^Include proposals \(\d+\)$/ })).toBe(include),
    );
    await expect(document.activeElement).toBe(include);

    // The hint says what a proposal is, by keyboard; Escape returns to its button.
    await userEvent.tab();
    const hint = body.getByRole('button', { name: 'What are proposals?' });
    await expect(document.activeElement).toBe(hint);
    await userEvent.keyboard('{Enter}');
    await body.findByText(/^Proposals are ideas and plans/);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(hint));
    await body.findByRole('button', { name: /^Semantic docs search — human reader/ });

    field.focus();
    await userEvent.keyboard('{Escape}');
    await expect((field as HTMLInputElement).value).toBe('');
    await expect(document.activeElement).toBe(field);
    const tree = body.getByRole('navigation', { name: 'Documents' });
    await expect(
      within(tree)
        .getByRole('button', { name: /UI interaction model/ })
        .getAttribute('aria-current'),
    ).toBe('true');
  },
};

/**
 * The search is in the address (`?q=&proposals=1`): typing and the checkbox replace the entry,
 * opening a result is a push that carries the search on, and Back returns the list, the filter and
 * the pane's scroll. The `/docs` redirect and a workspace pick keep it. Narrow, where the tree pane
 * is the screen the article is pushed over.
 */
export const SearchInAddress: Story = {
  args: { path: '/docs?q=search' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ userEvent }) => {
    // Short, so the results scroll in the pane.
    await settleViewport(375, 600);
    const body = screen();
    // The redirect to the current workspace's address keeps the search.
    await waitFor(() => expect(path()).toBe(main));
    await expect(router().state.location.search).toEqual({ q: 'search' });
    const entries = router().history.length;
    const field = await body.findByRole('searchbox', { name: 'Search documentation' });
    await expect((field as HTMLInputElement).value).toBe('search');
    await waitFor(() => expect(liveSearchStatus().textContent).toMatch(/^\d+ results$/));
    await userEvent.click(body.getByRole('checkbox', { name: /^Include proposals \(\d+\)$/ }));
    await waitFor(() =>
      expect(router().state.location.search).toEqual({ q: 'search', proposals: 1 }),
    );
    await expect(router().history.length).toBe(entries);

    const pane = field
      .closest('[data-tree-pane]')!
      .querySelector<HTMLElement>('.scroll-area-viewport')!;
    await waitFor(() => expect(pane.scrollHeight).toBeGreaterThan(pane.clientHeight + 120));
    pane.scrollTop = 120;
    const results = body.getByRole('region', { name: 'Search results' });
    const result = within(results).getAllByRole('button')[2]!;
    await userEvent.click(result);
    await body.findByRole('heading', { level: 1 });
    await expect(router().history.length).toBe(entries + 1);
    await expect(router().state.location.search).toEqual({ q: 'search', proposals: 1 });

    await userEvent.click(body.getByRole('button', { name: 'Back to Documentation' }));
    const back = await body.findByRole('searchbox', { name: 'Search documentation' });
    await expect((back as HTMLInputElement).value).toBe('search');
    await expect(
      body.getByRole('checkbox', { name: /^Include proposals/ }).getAttribute('aria-checked'),
    ).toBe('true');
    await waitFor(() =>
      expect(
        back.closest('[data-tree-pane]')!.querySelector<HTMLElement>('.scroll-area-viewport')!
          .scrollTop,
      ).toBe(120),
    );
    await expect(router().history.length).toBe(entries + 1);

    // Picking another workspace keeps the search and runs it there.
    const trigger = body
      .getAllByRole('button', { name: /nevo-specflow/ })
      .find((button) => button.hasAttribute('aria-haspopup'))!;
    await userEvent.click(trigger);
    await userEvent.click(
      await body.findByRole('option', { name: /ui-1234-single-sign-on-with-the-corporate/ }),
    );
    await waitFor(() => expect(path()).toBe('/workspaces/ws-sso/docs'));
    await expect(router().state.location.search).toEqual({ q: 'search', proposals: 1 });
    const picked = await body.findByRole('searchbox', { name: 'Search documentation' });
    await expect((picked as HTMLInputElement).value).toBe('search');
  },
};

/** The search's hidden live region (one per tree pane). */
const liveSearchStatus = () => {
  const region = document.querySelector<HTMLElement>('[data-search-status]');
  if (!region) {
    throw new Error('No search status');
  }

  return region;
};

/** Types `query` into the reader's search field and waits until `settled` holds. */
async function searchFor(
  userEvent: { type: (element: Element, text: string) => Promise<void> },
  query: string,
  settled: () => void | Promise<void>,
) {
  const field = await screen().findByRole('searchbox', { name: 'Search documentation' });
  await userEvent.type(field, query);
  await waitFor(settled, { timeout: 4000 });
}

/**
 * The search's result rows and status row, one state per story (open them at Narrow and Wide):
 * the title with the Proposal badge, at most `parent › leaf`, the excerpt with its marks, the
 * count, the reason lines and the empty states.
 */
export const SearchResults: Story = {
  play: async ({ userEvent }) => {
    await searchFor(userEvent, 'session', () =>
      expect(liveSearchStatus().textContent).toMatch(/^\d+ results$/),
    );
    await expect(document.querySelector('[aria-label="Search results"] mark')).toBeTruthy();
  },
};

/** Proposals included: the Proposal badge beside their titles. */
export const SearchWithProposals: Story = {
  play: async ({ userEvent }) => {
    await searchFor(userEvent, 'search', () =>
      expect(liveSearchStatus().textContent).toMatch(/^\d+ results$/),
    );
    await userEvent.click(screen().getByRole('checkbox', { name: /^Include proposals \(\d+\)$/ }));
    await waitFor(() => expect(screen().getAllByText('Proposal').length).toBeGreaterThan(0));
  },
};

/** Word matches only while the index is being built (the existing line). */
export const SearchIndexBuilding: Story = {
  args: { scenario: 'index-building' },
  play: async ({ userEvent }) =>
    searchFor(userEvent, 'session', () =>
      expect(liveSearchStatus().textContent).toMatch(/being built \(62%\)\.$/),
    ),
};

/** Word matches only: search by meaning cannot be reached. */
export const SearchEndpointUnreachable: Story = {
  args: { scenario: 'endpoint-unreachable' },
  play: async ({ userEvent }) =>
    searchFor(userEvent, 'session', () =>
      expect(liveSearchStatus().textContent).toMatch(
        /results\. Word matches only: search by meaning is unavailable\.$/,
      ),
    ),
};

/** Word matches only: the search index cannot be read. */
export const SearchIndexUnavailable: Story = {
  args: { scenario: 'index-unavailable' },
  play: async ({ userEvent }) =>
    searchFor(userEvent, 'session', () =>
      expect(liveSearchStatus().textContent).toMatch(
        /results\. Word matches only: the search index is unavailable\.$/,
      ),
    ),
};

/** Word matches only by configuration: no line. */
export const SearchSemanticDisabled: Story = {
  args: { scenario: 'semantic-disabled' },
  play: async ({ userEvent }) =>
    searchFor(userEvent, 'session', () =>
      expect(liveSearchStatus().textContent).toMatch(/^\d+ results$/),
    ),
};

/** No result matched a query word: the results come from search by meaning. */
export const SearchNoWordMatch: Story = {
  args: { scenario: 'no-word-match' },
  play: async ({ userEvent }) =>
    searchFor(userEvent, 'session', () =>
      expect(liveSearchStatus().textContent).toMatch(
        /results\. No word matches\. Below are results of search by meaning\.$/,
      ),
    ),
};

/** Nothing matches: the empty state without an icon, and no checkbox. */
export const SearchNoMatches: Story = {
  play: async ({ userEvent }) => {
    await searchFor(userEvent, 'zzzqqq', () =>
      expect(liveSearchStatus().textContent).toBe('No matching documents'),
    );
    await expect(screen().queryByRole('checkbox')).toBeNull();
  },
};

/** A transparent fixed search stays above one scrolling results viewport, without covering rows. */
export const SearchFieldDocksWhileScrolled: Story = {
  play: async ({ userEvent }) => {
    await settleViewport(390, 600);
    await searchFor(userEvent, 'session', () =>
      expect(liveSearchStatus().textContent).toMatch(/^\d+ results$/),
    );
    for (const width of [320, 390, 900, 1440]) {
      await settleViewport(width, 600);
      const bar = screen().getByRole('search');
      const pane = bar.closest('[data-tree-pane]')!;
      const scroller = pane.querySelector<HTMLElement>('.scroll-area-viewport')!;
      await expect(bar.closest('.scroll-area-viewport')).toBeNull();
      await expect(pane.querySelectorAll('.scroll-area-viewport')).toHaveLength(1);
      const style = getComputedStyle(bar);
      await expect(style.backgroundImage).toBe('none');
      await expect(style.backgroundColor).toBe('rgba(0, 0, 0, 0)');
      await expect([
        style.paddingTop,
        style.paddingRight,
        style.paddingBottom,
        style.paddingLeft,
      ]).toEqual(['12px', '12px', '12px', '12px']);
      await expect(style.borderBottomWidth).toBe('0px');
      await expect(style.boxShadow).toBe('none');
      const top = bar.getBoundingClientRect().top - pane.getBoundingClientRect().top;
      scroller.scrollTop = scroller.scrollHeight;
      await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0));
      await expect(bar.getBoundingClientRect().top - pane.getBoundingClientRect().top).toBe(top);
      await expect(scroller.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        bar.getBoundingClientRect().bottom,
      );
      await waitFor(() =>
        expect(scroller.closest('.scroll-area')!.getAttribute('data-edge-top')).toBe('true'),
      );
      const scroll = scroller.scrollTop;
      screen().getByRole('searchbox', { name: 'Search documentation' }).focus();
      await expect(scroller.scrollTop).toBe(scroll);
      scroller.scrollTop = 0;
    }

    await settleViewport();
  },
};

/** Only proposals match: the checkbox stays on the status row, at its start. */
export const SearchOnlyProposals: Story = {
  play: async ({ userEvent }) =>
    searchFor(userEvent, 'workspace-aware reader', () =>
      expect(screen().getByRole('checkbox', { name: /^Include proposals \(\d+\)$/ })).toBeTruthy(),
    ),
};

/**
 * A changed query whose answer is slow: after 400 ms the count leaves and the earlier rows dim;
 * after 2 s one line says search by meaning is being prepared, and the live region says it once.
 */
export const SearchSlowAnswer: Story = {
  args: { scenario: 'search-slow' },
  play: async ({ userEvent }) => {
    await searchFor(userEvent, 'search', () =>
      expect(liveSearchStatus().textContent).toMatch(/^\d+ results$/),
    );
    await searchFor(userEvent, ' quality', () =>
      expect(liveSearchStatus().textContent).toBe('Preparing search by meaning…'),
    );
    const rows = document.querySelector('[aria-label="Search results"]');
    await expect(rows?.hasAttribute('inert')).toBe(true);
    await expect(screen().queryByText(/^\d+ results$/)).toBeNull();
  },
};

/** A first search whose answer is slow: the skeleton, then the line after 2 s. */
export const SearchSlowFirstAnswer: Story = {
  args: { scenario: 'search-pending' },
  play: async ({ userEvent }) =>
    searchFor(userEvent, 'search', () =>
      expect(liveSearchStatus().textContent).toBe('Preparing search by meaning…'),
    ),
};

/** The search fails: the existing message with Retry. */
export const SearchFailed: Story = {
  args: { scenario: 'search-failed' },
  play: async ({ userEvent }) => {
    await searchFor(userEvent, 'search', () =>
      expect(liveSearchStatus().textContent).toBe('Search is unavailable right now.'),
    );
    await expect(screen().getByRole('button', { name: 'Retry' })).toBeTruthy();
  },
};

/** Picking a workspace without the open document: the note, the root index, the plain address. */
export const PickToMissingDocument: Story = {
  args: { path: '/workspaces/ws-sso/docs/product.specflow.ui.single-sign-on' },
  play: async ({ userEvent }) => {
    await settleViewport(1440, 900);
    const body = screen();
    await body.findByRole('heading', { level: 1, name: 'Single sign-on' });
    await userEvent.click(body.getByRole('button', { name: /Workspace ui-1234/ }));
    await userEvent.click(await body.findByRole('option', { name: /^nevo-specflow/ }));
    await body.findByText('Single sign-on is not in nevo-specflow.');
    await body.findByRole('heading', { level: 1, name: 'Nevo SpecFlow documentation' });
    await waitFor(() => expect(router().state.location.pathname).toBe(main));
  },
};

/** A document gone in the next corpus: the one neutral message (as for an unknown address). */
export const DocumentRemovedWhileReading: Story = {
  args: {
    path: `${main}/ideas.semantic-docs.search-quality`,
    removeOnRead: 'ideas.semantic-docs.search-quality',
  },
  play: async () => {
    await settleViewport(1440, 900);
    await screen().findByText('This document is no longer available in this workspace');
  },
};

/** The Specification's compact Documentation row (after its work), on the Overview. */
export const SpecificationEntry: Story = {
  args: { path: '/specs/sso' },
  // The Overview's section headings (h3 under the page h1) are a known open item, not this story's.
  parameters: { a11y: { config: { rules: [{ id: 'heading-order', enabled: false }] } } },
};

/**
 * Below the Wide layout the navigation is a closed Drawer: entering the Specification still makes
 * its workspace the tab's current one, and its Documentation row opens that workspace.
 */
export const SpecificationEntryNarrow: Story = {
  args: { path: '/specs/sso' },
  // The Overview's section headings (h3 under the page h1) are a known open item, not this story's.
  parameters: { a11y: { config: { rules: [{ id: 'heading-order', enabled: false }] } } },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ userEvent }) => {
    await settleViewport(375, 812);
    const body = screen();
    const row = await body.findByRole('button', { name: /Documentation/ });
    await waitFor(() =>
      expect(currentDocsWorkspace.get()).toEqual({
        workspaceId: 'ws-sso',
        source: 'specification',
      }),
    );
    await userEvent.click(row);
    await waitFor(() => expect(router().state.location.pathname).toBe('/workspaces/ws-sso/docs'));
    await body.findByText(/^ui-1234-single-sign-on/);
  },
};
