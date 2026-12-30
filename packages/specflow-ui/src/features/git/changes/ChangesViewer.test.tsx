// @vitest-environment jsdom
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { ThemeProvider } from '@nevo/ui';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { NearIntersectionObserver } from '../../../../test-support/app/NearIntersectionObserver';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import {
  createFakeCommitChangesApi,
  fakeChangedFile,
  fakeManifest,
  fakeRefusal,
  fakeWorktree,
  FAKE_SHA,
} from './api.stories-support';
import { ChangesViewer, type ChangesViewerProps } from './ChangesViewer';
import { IdentityFacts } from './identity/IdentityFacts';
import { ChangesViewerStateProvider } from './state/changesTabState';
import { identityOf, manifestOf, storyCommitChangesApi } from './ChangesViewer.stories-support';
import {
  NOT_FOUND_SHA,
  UNAVAILABLE_SHA,
  DENIED_SHA,
  commitFixture,
} from './fixtures.stories-support';
import type { CommitChangesApi } from './api';
import type { ChangesChrome } from './toolbar/stackedChrome';

/** The page a stacked layout scrolls (`useAppContentScrollOwner`); `null`: the viewer scrolls itself. */
let scrollOwner: { element: HTMLElement; coveredTop: () => number } | null = null;

vi.mock('@nevo/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/ui')>()),
  useAppContentScrollOwner: () => scrollOwner,
}));

/** The viewer's width as its `ResizeObserver` reads it. */
let viewerWidth = 800;
/** Cards laid out below the top, by path (every other box sits at the top). */
let cardTops: Record<string, number> = {};
/** The list is laid out as a browser would: rows below each other, moved by the viewer's scroll. */
let laidOut = false;

/** The top of a group's list, or of one of its rows, on a page whose viewer is scrolled. */
function laidOutTop(element: HTMLElement): number | undefined {
  const list = element.closest('ul');
  const viewer = element.closest('[data-changes-viewer]');
  if (!laidOut || !list || !viewer) {
    return undefined;
  }

  let top = -viewer.scrollTop;
  for (const row of viewer.querySelectorAll<HTMLElement>('ul > li')) {
    if (element === list ? list.contains(row) : row.contains(element)) {
      break;
    }

    top += (Number.parseFloat(row.style.height) || 40) - 1;
  }

  return top;
}

beforeEach(() => {
  stubLayoutApis();
  vi.stubGlobal('IntersectionObserver', NearIntersectionObserver);
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 0));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const width = this.hasAttribute('data-changes-viewer') ? viewerWidth : 0;
    const top = laidOutTop(this) ?? cardTops[this.dataset.changesCard ?? ''] ?? 0;
    // A card is one header high: the list mounts those near its 800 px viewport.
    const height = this.dataset.changesCard === undefined ? 800 : 40;

    return {
      width,
      height,
      top,
      left: 0,
      right: width,
      bottom: top + height,
      x: 0,
      y: 0,
    } as DOMRect;
  });
  // No layout, no hit test: the scroll anchoring finds no anchor.
  document.elementsFromPoint = () => [];
  // jsdom has no canvas: text is measured at 8 px a character.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText: (text: string) => ({ width: text.length * 8 }),
  } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  viewerWidth = 800;
  cardTops = {};
  laidOut = false;
  scrollOwner = null;
});

function renderViewer(
  api: CommitChangesApi,
  sha = FAKE_SHA,
  chrome?: ChangesChrome,
  client = createSpecFlowQueryClient(),
  opened?: {
    readonly initialPath: string;
    readonly openKey?: object;
    readonly keepsFocus?: boolean;
  },
) {
  const commit = commitFixture(sha);

  return render(
    <InApp api={api} client={client}>
      <ChangesViewer
        source={{ kind: 'commit', specId: 'spec-1', sha }}
        identity={
          commit ? identityOf(commit) : { kind: 'attempt', step: 'Implementation', attempt: 2 }
        }
        chrome={chrome}
        initialPath={opened?.initialPath}
        openKey={opened?.openKey}
        keepsFocus={opened?.keepsFocus}
      />
    </InApp>,
  );
}

function InApp({
  api,
  client,
  children,
}: {
  readonly api: CommitChangesApi;
  readonly client: QueryClient;
  readonly children: ReactNode;
}) {
  const [services] = useState(() => createSpecFlowAppServices({ commitChangesApi: api }));
  const [i18n] = useState(() => createSpecFlowI18n('en'));

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={i18n}>
          <ThemeProvider defaultPreference="light" storageKey="changes-viewer-test">
            {children}
          </ThemeProvider>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

/**
 * The viewer of the Repository page; `show` gives the same viewer other props, `showAgain` opens it
 * in another visit, which knows nothing of the first one's state.
 */
function renderShown(api: CommitChangesApi, props: ChangesViewerProps) {
  const client = createSpecFlowQueryClient();
  const tree = (shown: ChangesViewerProps, visit = 1) => (
    <InApp api={api} client={client}>
      <ChangesViewerStateProvider key={visit}>
        <ChangesViewer namedByHost {...shown} />
      </ChangesViewerStateProvider>
    </InApp>
  );
  const view = render(tree(props));

  return {
    show: (shown: ChangesViewerProps) => view.rerender(tree(shown)),
    showAgain: () => view.rerender(tree(props, 2)),
  };
}

const toggle = (path: string) =>
  document.querySelector<HTMLElement>(`[data-changes-file-toggle="${path}"]`);

const expandedPaths = () =>
  [...document.querySelectorAll<HTMLElement>('[data-changes-file-toggle]')]
    .filter((element) => element.getAttribute('aria-expanded') === 'true')
    .map((element) => element.dataset.changesFileToggle);

function manyFiles(count: number): CommitChangedFile[] {
  return Array.from({ length: count }, (_, index) =>
    fakeChangedFile(`src/f${String(index).padStart(2, '0')}.ts`, { additions: 2, deletions: 1 }),
  );
}

describe('the Changes viewer', () => {
  it('expands every card of a small commit and keeps the records group closed and unread', async () => {
    const record = fakeChangedFile('specs/active/x/specification.yaml', {
      kind: 'specflow-record',
    });
    const api = createFakeCommitChangesApi({
      commits: {
        [FAKE_SHA]: fakeManifest([
          fakeChangedFile('src/a.ts'),
          fakeChangedFile('src/b.ts'),
          record,
        ]),
      },
    });
    renderViewer(api);

    await waitFor(() => expect(expandedPaths()).toEqual(['src/a.ts', 'src/b.ts']));
    await waitFor(() => expect(api.calls.length).toBeGreaterThan(0));
    expect(toggle(record.path)).toBeNull();
    expect(api.calls.flatMap((call) => call.paths)).not.toContain(record.path);
    expect(
      screen.getByRole('button', { name: 'SpecFlow records' }).getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('shows a hidden file as one line and never reads its patch', async () => {
    const hidden = fakeChangedFile('src/b.ts', {
      status: 'R',
      previousPath: '.env',
      additions: 0,
      deletions: 0,
      hidden: true,
    });
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest([fakeChangedFile('src/a.ts'), hidden]) },
    });
    renderViewer(api);

    await waitFor(() => expect(api.calls.length).toBeGreaterThan(0));
    const card = document.querySelector<HTMLElement>('[data-changes-card="src/b.ts"]')!;
    expect(within(card).getByText('Hidden file.')).toBeTruthy();
    expect(api.calls.flatMap((call) => call.paths)).toEqual(['src/a.ts']);
  });

  it('expands only the first card above 50 files', async () => {
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest(manyFiles(51)) },
    });
    renderViewer(api);

    await waitFor(() => expect(expandedPaths()).toEqual(['src/f00.ts']));
    // In a pane the file headers stay under the toolbar while their diff scrolls.
    expect(document.querySelector('[data-changes-file-header]')?.className).toContain('sticky');
  });

  it('opens a file chosen in Jump to file and reads it before the queued background', async () => {
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest(manyFiles(51)) },
      delayMs: 30,
    });
    renderViewer(api);
    await waitFor(() => expect(expandedPaths()).toEqual(['src/f00.ts']));

    fireEvent.click(screen.getByRole('button', { name: /files, jump to file/ }));
    const picker = within(await screen.findByRole('dialog'));
    fireEvent.change(picker.getByRole('searchbox'), { target: { value: 'f42' } });
    fireEvent.click(picker.getByRole('button', { name: /f42\.ts/ }));

    await waitFor(() => expect(expandedPaths()).toContain('src/f42.ts'));
    await waitFor(() => expect(api.calls.flatMap((call) => call.paths)).toContain('src/f42.ts'));
    // The chosen file is not left behind the other cards: it is read in its own explicit request.
    const call = api.calls.find((candidate) => candidate.paths.includes('src/f42.ts'));
    expect(call?.paths.length).toBeLessThanOrEqual(2);
  });

  it('opened at a file, expands it, reads it first and focuses its header', async () => {
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest(manyFiles(51)) },
      delayMs: 30,
    });
    renderViewer(api, FAKE_SHA, undefined, undefined, { initialPath: 'src/f42.ts' });

    await waitFor(() => expect(document.activeElement).toBe(toggle('src/f42.ts')));
    expect(expandedPaths()).toEqual(['src/f00.ts', 'src/f42.ts']);
    await waitFor(() => expect(api.calls.flatMap((call) => call.paths)).toContain('src/f42.ts'));
    // Read in its own explicit request, not behind the queued background.
    const call = api.calls.find((candidate) => candidate.paths.includes('src/f42.ts'));
    expect(call?.paths.length).toBeLessThanOrEqual(2);
  });

  it('leaves the focus where a list beside it has it, and still goes to the file', async () => {
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest(manyFiles(51)) },
    });
    renderViewer(api, FAKE_SHA, undefined, undefined, {
      initialPath: 'src/f42.ts',
      keepsFocus: true,
    });

    await waitFor(() =>
      expect(document.querySelector('[data-changes-file-header][data-jumped]')).toBeTruthy(),
    );
    expect(expandedPaths()).toEqual(['src/f00.ts', 'src/f42.ts']);
    expect(document.activeElement).toBe(document.body);
  });

  it('opened at a path the commit does not change, opens at its top', async () => {
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest(manyFiles(51)) },
    });
    renderViewer(api, FAKE_SHA, undefined, undefined, { initialPath: 'src/gone.ts' });

    await waitFor(() => expect(expandedPaths()).toEqual(['src/f00.ts']));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(expandedPaths()).toEqual(['src/f00.ts']);
    expect(document.activeElement?.hasAttribute('data-changes-file-toggle')).toBe(false);
  });

  it('goes to its file once per open: not again when the manifest is read again or the entry mounts again', async () => {
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest(manyFiles(51)) },
    });
    const manifest = vi.spyOn(api, 'manifest');
    const client = createSpecFlowQueryClient();
    const opened = { initialPath: 'src/f42.ts', openKey: {} };
    const first = renderViewer(api, FAKE_SHA, undefined, client, opened);
    await waitFor(() => expect(document.activeElement).toBe(toggle('src/f42.ts')));

    // The owner collapses it and moves on; the manifest is read again.
    fireEvent.click(toggle('src/f42.ts')!);
    toggle('src/f00.ts')!.focus();
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(manifest).toHaveBeenCalledTimes(2));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(toggle('src/f42.ts')?.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle('src/f00.ts'));

    // The same open mounted again (its tab shown again): it stays at its top.
    first.unmount();
    renderViewer(api, FAKE_SHA, undefined, client, opened);
    await waitFor(() => expect(manifest).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(expandedPaths()).toEqual(['src/f00.ts']));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(expandedPaths()).toEqual(['src/f00.ts']);
    expect(document.activeElement?.hasAttribute('data-changes-file-toggle')).toBe(false);
  });

  it('on a phone, opens a file chosen from the files pill below the floating row', async () => {
    // A phone: the pushed screen's page scrolls, the viewer is part of it (no scroll of its own);
    // the header and the floating row beside Back hold the controls.
    const page = document.createElement('div');
    let pageScrollTop = 0;
    Object.defineProperty(page, 'scrollTop', {
      get: () => pageScrollTop,
      set: (value: number) => {
        pageScrollTop = value;
      },
    });
    const header = document.createElement('div');
    const floating = document.createElement('div');
    document.body.append(page, header, floating);
    scrollOwner = { element: page, coveredTop: () => 56 };
    cardTops = { 'src/f42.ts': 900 };
    const chrome: ChangesChrome = {
      header,
      floating,
      setHeader: () => undefined,
      setFloating: () => undefined,
      headerWithoutCommit: false,
      setHeaderWithoutCommit: () => undefined,
    };
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest(manyFiles(51)) },
    });
    renderViewer(api, FAKE_SHA, chrome);
    await waitFor(() => expect(expandedPaths()).toEqual(['src/f00.ts']));
    const viewer = document.querySelector('[data-changes-viewer]');
    expect(viewer?.className).not.toContain('overflow-y-auto');
    // No toolbar in the list and no sticky file headers: the controls live in the chrome.
    expect(viewer?.querySelector('[data-changes-toolbar]')).toBeNull();
    for (const fileHeader of document.querySelectorAll('[data-changes-file-header]')) {
      expect(fileHeader.className).not.toContain('sticky');
    }

    expect(within(floating).getByRole('button', { name: /51 files/ })).toBeTruthy();

    fireEvent.click(within(header).getByRole('button', { name: '51 files, jump to file' }));
    const dialog = await screen.findByRole('dialog', { name: 'Changed files' });
    const drawer = within(dialog);
    // The subtitle is the count and the totals; the title already says the files changed.
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    expect(
      document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toMatch(/^51 files·\+102−51$/);
    fireEvent.change(drawer.getByRole('searchbox'), { target: { value: 'f42' } });
    fireEvent.click(drawer.getByRole('button', { name: /f42\.ts/ }));

    // The header lands below the 56 px the floating row covers (one pixel under its line).
    await waitFor(() => expect(pageScrollTop).toBe(900 - 56 + 1));
    expect(toggle('src/f42.ts')?.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    page.remove();
    header.remove();
    floating.remove();
  });

  it('mounts and focuses a record chosen in Jump to file while the records are closed', async () => {
    const record = fakeChangedFile('specs/active/x/specification.yaml', {
      kind: 'specflow-record',
    });
    // The records are far below the viewport: opening them mounts none, only the jump does.
    laidOut = true;
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest([...manyFiles(200), record]) },
    });
    renderViewer(api);
    await waitFor(() => expect(expandedPaths()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'SpecFlow records' }));
    expect(toggle(record.path)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'SpecFlow records' }));

    fireEvent.click(screen.getByRole('button', { name: /files, jump to file/ }));
    const picker = within(await screen.findByRole('dialog'));
    fireEvent.change(picker.getByRole('searchbox'), { target: { value: 'specification' } });
    fireEvent.click(await picker.findByRole('button', { name: /specification\.yaml/ }));

    await waitFor(() => expect(document.activeElement).toBe(toggle(record.path)));
    expect(toggle(record.path)?.getAttribute('aria-expanded')).toBe('true');
  });

  it('collapses and expands every card', async () => {
    const api = createFakeCommitChangesApi({
      commits: {
        [FAKE_SHA]: fakeManifest([fakeChangedFile('src/a.ts'), fakeChangedFile('src/b.ts')]),
      },
    });
    renderViewer(api);
    await waitFor(() => expect(expandedPaths()).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(expandedPaths()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(expandedPaths()).toHaveLength(2);
  });

  it('heads a pane with one toolbar row: the attempt, the files pill, the counts and the actions', async () => {
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest(manyFiles(6)) },
    });
    renderViewer(api);
    await waitFor(() => expect(expandedPaths()).toHaveLength(6));

    const toolbar = screen.getByRole('toolbar', { name: 'Diff actions' });
    expect(toolbar.dataset.changesActions).toBe('inline');
    // The identity is part of the row: no row of its own above it, no "6 files changed", no sha.
    expect(document.querySelectorAll('[data-changes-identity]')).toHaveLength(1);
    expect(toolbar.querySelector('[data-changes-identity]')).not.toBeNull();
    expect(within(toolbar).queryByText(/files changed/)).toBeNull();
    expect(within(toolbar).queryByText(FAKE_SHA.slice(0, 7))).toBeNull();
    const view = within(toolbar);
    expect(view.getByRole('button', { name: '6 files, jump to file' }).textContent).toBe('6 files');
    expect(view.getByRole('img', { name: /12 lines added, 6 removed/ })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Wrap lines' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Collapse all' })).toBeTruthy();

    // The pill opens Jump to file.
    fireEvent.click(view.getByRole('button', { name: '6 files, jump to file' }));
    expect(
      within(await screen.findByRole('dialog')).getAllByRole('button', { name: /f0\d\.ts/ }),
    ).toHaveLength(6);
  });

  it('moves the diff actions into ⋯ when its own width is too narrow for them', async () => {
    // jsdom lays nothing out: only the 16 px paddings, the gaps and the title's 120 px count.
    viewerWidth = 150;
    const api = createFakeCommitChangesApi({
      commits: {
        [FAKE_SHA]: fakeManifest([fakeChangedFile('src/a.ts'), fakeChangedFile('src/b.ts')]),
      },
    });
    renderViewer(api);
    await waitFor(() => expect(expandedPaths()).toHaveLength(2));

    const toolbar = screen.getByRole('toolbar', { name: 'Diff actions' });
    await waitFor(() => expect(toolbar.dataset.changesActions).toBe('menu'));
    expect(within(toolbar).queryByRole('button', { name: 'Collapse all' })).toBeNull();
    expect(within(toolbar).getByRole('button', { name: '2 files, jump to file' })).toBeTruthy();

    fireEvent.keyDown(within(toolbar).getByRole('button', { name: 'More actions' }), {
      key: 'Enter',
    });
    const menu = within(await screen.findByRole('menu'));
    expect(menu.getByRole('menuitemcheckbox', { name: /Wrap lines/ })).toBeTruthy();
    fireEvent.click(menu.getByRole('menuitem', { name: /Collapse all/ }));
    expect(expandedPaths()).toEqual([]);
  });

  it('copies the commit id from ⋯', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest([fakeChangedFile('src/a.ts')]) },
    });
    renderViewer(api);
    await waitFor(() => expect(expandedPaths()).toHaveLength(1));
    const toolbar = screen.getByRole('toolbar', { name: 'Diff actions' });

    fireEvent.keyDown(within(toolbar).getByRole('button', { name: 'More actions' }), {
      key: 'Enter',
    });
    fireEvent.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Copy commit id' }),
    );

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(FAKE_SHA));
  });

  it('names a range by its direction and copies both of its pinned commits (#428 B4)', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const base = 'b'.repeat(40);
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest([fakeChangedFile('src/a.ts')]) },
    });
    const rangeManifest = vi.spyOn(api, 'rangeManifest');
    render(
      <QueryClientProvider client={createSpecFlowQueryClient()}>
        <TestServicesRouterContext services={createSpecFlowAppServices({ commitChangesApi: api })}>
          <LocalizationProvider instance={createSpecFlowI18n('en')}>
            <ThemeProvider defaultPreference="light" storageKey="changes-viewer-test">
              <ChangesViewer
                source={{ kind: 'range', specId: 'spec-1', base, head: FAKE_SHA }}
                identity={{
                  kind: 'range',
                  direction: 'branch',
                  headRef: 'feat/x',
                  integration: 'main',
                }}
              />
            </ThemeProvider>
          </LocalizationProvider>
        </TestServicesRouterContext>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(expandedPaths()).toHaveLength(1));
    expect(rangeManifest).toHaveBeenCalledWith('spec-1', base, FAKE_SHA, expect.anything());

    const toolbar = screen.getByRole('toolbar', { name: 'Diff actions' });
    expect(within(toolbar).getByText('Branch changes')).toBeTruthy();
    expect(toolbar.querySelector('[data-changes-range="branch"]')?.textContent).toBe(
      `base ${base.slice(0, 7)} → feat/x`,
    );
    for (const [name, sha] of [
      ['Copy base commit id', base],
      ['Copy head commit id', FAKE_SHA],
    ] as const) {
      fireEvent.keyDown(within(toolbar).getByRole('button', { name: 'More actions' }), {
        key: 'Enter',
      });
      fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name }));
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(sha));
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    }
  });

  it('in a row of its own, names a range as base → ref with each commit copyable', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const base = 'b'.repeat(40);
    render(
      <LocalizationProvider instance={createSpecFlowI18n('pl')}>
        <IdentityFacts
          source={{ kind: 'range', specId: 'spec-1', base, head: FAKE_SHA }}
          identity={{ kind: 'range', direction: 'incoming', headRef: 'main', integration: 'main' }}
          totals={{ files: 2, additions: 4, deletions: 1 }}
        />
      </LocalizationProvider>,
    );

    expect(screen.getByText('Nowe zmiany w main')).toBeTruthy();
    expect(document.querySelector('[data-changes-range="incoming"]')?.textContent).toContain(
      `baza${base.slice(0, 7)}→main${FAKE_SHA.slice(0, 7)}`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Kopiuj identyfikator bazy' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(base));
    fireEvent.click(screen.getByRole('button', { name: 'Kopiuj identyfikator końca' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(FAKE_SHA));
  });

  it('opens a file’s ⋯ on its click and on ↓, never on a press that turns into a scroll', async () => {
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest([fakeChangedFile('src/a.ts')]) },
    });
    renderViewer(api);
    await waitFor(() => expect(expandedPaths()).toHaveLength(1));
    const button = screen.getByRole('button', { name: 'File actions' });

    // A touch that starts on ⋯ and scrolls: the browser cancels the pointer, and sends no click.
    fireEvent.pointerDown(button, { button: 0, pointerType: 'touch' });
    fireEvent.pointerCancel(button, { pointerType: 'touch' });
    fireEvent.scroll(document.querySelector('[data-changes-viewer]')!);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');

    // A click is the button's activation: a mouse, a tap, Enter, Space or an assistive technology.
    fireEvent.click(button);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Copy path' })).toBeTruthy();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(button.getAttribute('aria-expanded')).toBe('false');

    // Enter and Space reach it as the native button's click (the Storybook contract presses
    // them in a browser); ↓ opens it as a menu button does.
    fireEvent.keyDown(button, { key: 'Enter' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    expect(await screen.findByRole('menu')).toBeTruthy();
  });

  it('offers Split view only from 1 100 px of its own width', async () => {
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest([fakeChangedFile('src/a.ts')]) },
    });
    renderViewer(api);
    await waitFor(() => expect(expandedPaths()).toHaveLength(1));
    expect(screen.queryByRole('button', { name: 'Split view' })).toBeNull();

    cleanup();
    viewerWidth = 1200;
    renderViewer(api);
    expect(await screen.findByRole('button', { name: 'Split view' })).toBeTruthy();
  });

  it.each([
    [NOT_FOUND_SHA, 'This commit is not in the repository', false],
    [UNAVAILABLE_SHA, 'The repository cannot be read right now', true],
    [DENIED_SHA, 'You cannot view these changes', false],
  ])('shows the commit state of %s', async (sha, title, retry) => {
    renderViewer(storyCommitChangesApi({ delayMs: 0 }), sha);

    expect(await screen.findByText(title, undefined, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(Boolean(screen.queryByRole('button', { name: 'Retry' }))).toBe(retry);
  });

  it('shows an empty commit as its state, the sha alone', async () => {
    const api = createFakeCommitChangesApi({ commits: { [FAKE_SHA]: fakeManifest([]) } });
    renderViewer(api);

    expect(await screen.findByText('No files changed')).toBeTruthy();
    expect(screen.queryByText(/^\d+ files? changed$/)).toBeNull();
  });

  it('opens the records group of a records-only commit with its cards collapsed', async () => {
    const records = ['specs/active/x/specification.yaml', 'specs/active/x/tasks/index.yaml'];
    const api = createFakeCommitChangesApi({
      commits: {
        [FAKE_SHA]: fakeManifest(
          records.map((path) => fakeChangedFile(path, { kind: 'specflow-record' })),
        ),
      },
    });
    renderViewer(api);

    expect(await screen.findByText('Only SpecFlow records changed.')).toBeTruthy();
    expect(toggle(records[0]!)).not.toBeNull();
    expect(expandedPaths()).toEqual([]);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(api.calls).toEqual([]);
  });

  it('reads the manifest again when the viewer opens again, so changed diff settings show', async () => {
    const commits = {
      [FAKE_SHA]: fakeManifest([
        fakeChangedFile('src/a.ts', { binary: true, additions: 0, deletions: 0 }),
      ]),
    };
    const api = createFakeCommitChangesApi({ commits });
    const manifest = vi.spyOn(api, 'manifest');
    const client = createSpecFlowQueryClient();
    const first = renderViewer(api, FAKE_SHA, undefined, client);
    await waitFor(() => expect(toggle('src/a.ts')).not.toBeNull());
    first.unmount();

    // A local attribute no longer calls the file binary: a new read key, nothing asked a patch.
    commits[FAKE_SHA] = fakeManifest([fakeChangedFile('src/a.ts')], 'repo-1', 'b'.repeat(32));
    renderViewer(api, FAKE_SHA, undefined, client);

    await waitFor(() => expect(manifest).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(api.calls.flatMap((call) => call.paths)).toEqual(['src/a.ts']));
  });

  describe('with 1 200 files', () => {
    const files = Array.from({ length: 1200 }, (_, index) =>
      fakeChangedFile(`src/f${String(index).padStart(4, '0')}.ts`),
    );
    const cards = () => document.querySelectorAll('[data-changes-card]').length;
    const viewer = () => document.querySelector<HTMLElement>('[data-changes-viewer]')!;
    const scrollTo = (top: number) => {
      viewer().scrollTop = top;
      fireEvent.scroll(viewer());
    };

    beforeEach(async () => {
      laidOut = true;
      renderViewer(createFakeCommitChangesApi({ commits: { [FAKE_SHA]: fakeManifest(files) } }));
      await waitFor(() => expect(expandedPaths()).toEqual(['src/f0000.ts']));
    });

    it('mounts the cards near the viewport alone, each with its place in the whole list', () => {
      expect(cards()).toBeLessThan(100);

      scrollTo(600 * 39);

      expect(cards()).toBeLessThan(100);
      const card = document.querySelector('[data-changes-card="src/f0600.ts"]');
      expect(card?.getAttribute('aria-posinset')).toBe('601');
      expect(card?.getAttribute('aria-setsize')).toBe('1200');
      expect(toggle('src/f0000.ts')).toBeNull();
    });

    it('keeps the file with the focus while the list scrolls away, and goes on from it', async () => {
      toggle('src/f0003.ts')!.focus();

      scrollTo(600 * 39);

      expect(document.activeElement).toBe(toggle('src/f0003.ts'));
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown', altKey: true });
      await waitFor(() => expect(document.activeElement).toBe(toggle('src/f0004.ts')));
      expect(viewer().scrollTop).toBeLessThan(200);
    });

    it('steps with Alt+↓ to a file that is not mounted yet', async () => {
      scrollTo(600 * 39);
      const last = [...document.querySelectorAll<HTMLElement>('[data-changes-file-toggle]')].at(
        -1,
      )!;
      const next =
        files[files.findIndex((file) => file.path === last.dataset.changesFileToggle) + 1]!;
      expect(toggle(next.path)).toBeNull();
      last.focus();

      fireEvent.keyDown(last, { key: 'ArrowDown', altKey: true });

      await waitFor(() => expect(document.activeElement).toBe(toggle(next.path)));
    });

    it('finds any file in the picker and gives its header the focus once the picker is closed', async () => {
      fireEvent.click(screen.getByRole('button', { name: /files, jump to file/ }));
      const picker = within(await screen.findByRole('dialog'));
      expect(picker.getAllByRole('button').length).toBeLessThan(80);

      fireEvent.change(picker.getByRole('searchbox'), { target: { value: 'f1199' } });
      fireEvent.click(await picker.findByRole('button', { name: /f1199\.ts/ }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(toggle('src/f1199.ts')));
      expect(cards()).toBeLessThan(120);
    });
  });

  it('brings a file near the end up as the list grows, until the whole set is asked for', async () => {
    laidOut = true;
    const observers: { readonly call: () => void; readonly seen: Element[] }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly seen: Element[] = [];
        constructor(callback: (entries: readonly never[]) => void) {
          observers.push({ call: () => callback([]), seen: this.seen });
        }
        observe(element: Element) {
          this.seen.push(element);
        }
        unobserve = vi.fn();
        disconnect = vi.fn();
      },
    );
    let end = 1000;
    const grow = (by: number) => {
      end += by;
      act(() =>
        observers
          .filter(({ seen }) => seen.some((element) => element.matches('[data-changes-card]')))
          .forEach(({ call }) => call()),
      );
    };

    const props = {
      source: { kind: 'worktree', specId: 'spec-1' },
      identity: { kind: 'worktree', view: 'uncommitted' },
      keepsFocus: true,
    } as const;
    const api = createFakeCommitChangesApi({
      commits: {},
      worktree: () => fakeWorktree(manyFiles(48)),
    });
    const { show } = renderShown(api, { ...props, openKey: {} });
    await waitFor(() => expect(expandedPaths()).not.toHaveLength(0));
    const viewer = document.querySelector<HTMLElement>('[data-changes-viewer]')!;
    let scrollTop = 0;
    Object.defineProperty(viewer, 'scrollTop', {
      get: () => scrollTop,
      set: (to: number) => {
        scrollTop = Math.min(to, end);
      },
    });
    viewer.scrollTo = () => {
      scrollTop = 0;
    };

    show({ ...props, openKey: {}, initialPath: 'src/f47.ts' });
    await waitFor(() => expect(scrollTop).toBe(1000));
    grow(100);
    expect(scrollTop).toBe(1100);

    show({ ...props, openKey: {} });
    expect(scrollTop).toBe(0);
    grow(100);
    expect(scrollTop).toBe(0);
  });

  describe('the uncommitted files', () => {
    const NEWER = '2'.repeat(64);
    const uncommitted: ChangesViewerProps = {
      source: { kind: 'worktree', specId: 'spec-1' },
      identity: { kind: 'worktree', view: 'uncommitted' },
    };
    const card = (path: string) =>
      within(document.querySelector<HTMLElement>(`[data-changes-card="${path}"]`)!);
    const CHANGED = 'This file changed after the list was read.';

    it('says a file changed since, and on Refresh reads only that file again', async () => {
      const listed = fakeWorktree([{ path: 'src/a.ts' }, { path: 'src/b.ts' }]);
      const now = fakeWorktree([{ path: 'src/a.ts' }, { path: 'src/b.ts', content: NEWER }]);
      const api = createFakeCommitChangesApi({ commits: {}, worktree: () => now });
      vi.spyOn(api, 'worktreeManifest').mockResolvedValueOnce(listed);
      const patches = vi.spyOn(api, 'worktreePatches');
      renderShown(api, uncommitted);

      await waitFor(() => expect(card('src/b.ts').getByText(CHANGED)).toBeTruthy());
      expect(card('src/a.ts').queryByText(CHANGED)).toBeNull();
      patches.mockClear();

      fireEvent.click(card('src/b.ts').getByRole('button', { name: 'Refresh' }));

      await waitFor(() => expect(card('src/b.ts').queryByText(CHANGED)).toBeNull());
      await waitFor(() =>
        expect(patches.mock.calls.map(([, { files }]) => files)).toEqual([
          [{ path: 'src/b.ts', content: NEWER }],
        ]),
      );
    });

    it.each([
      ['another time', () => new Date().toISOString()],
      ['the same list', () => undefined],
    ])('reads a file again that is back to the content it had (%s)', async (_answer, readAt) => {
      const api = createFakeCommitChangesApi({
        commits: {},
        worktree: () => fakeWorktree([{ path: 'src/a.ts' }], readAt()),
      });
      const patches = vi.spyOn(api, 'worktreePatches');
      patches.mockResolvedValue({ files: [{ path: 'src/a.ts', state: 'stale' }] });
      renderShown(api, uncommitted);
      await waitFor(() => expect(card('src/a.ts').getByText(CHANGED)).toBeTruthy());
      patches.mockRestore();

      fireEvent.click(card('src/a.ts').getByRole('button', { name: 'Refresh' }));

      await waitFor(() => expect(card('src/a.ts').queryByText(CHANGED)).toBeNull());
    });

    it('keeps the list when it could not be read again, and says from when it is', async () => {
      const api = createFakeCommitChangesApi({
        commits: {},
        worktree: () => fakeWorktree([{ path: 'src/a.ts' }]),
      });
      renderShown(api, uncommitted);
      const refresh = await screen.findByRole('button', { name: 'Refresh' });
      const status = () =>
        document.querySelector('[data-changes-freshness] [role="status"]')?.textContent;
      expect(status()).toMatch(/^As of \d+:\d\d [AP]M/);
      await waitFor(() => expect(refresh.hasAttribute('disabled')).toBe(false));

      vi.spyOn(api, 'worktreeManifest').mockRejectedValue(new Error('unreadable'));
      fireEvent.click(refresh);

      await waitFor(() => expect(status()).toMatch(/^As of \d+:\d\d [AP]M.*, not refreshed$/));
      expect(toggle('src/a.ts')).not.toBeNull();
    });

    it('starts a file that is new on Refresh as any other, and keeps the owner’s toggles', async () => {
      const listed = fakeWorktree([{ path: 'src/a.ts' }, { path: 'src/b.ts' }]);
      const now = fakeWorktree([{ path: 'src/a.ts' }, { path: 'src/b.ts' }, { path: 'src/c.ts' }]);
      const api = createFakeCommitChangesApi({ commits: {}, worktree: () => now });
      vi.spyOn(api, 'worktreeManifest').mockResolvedValueOnce(listed);
      renderShown(api, uncommitted);
      await waitFor(() => expect(expandedPaths()).toEqual(['src/a.ts', 'src/b.ts']));
      fireEvent.click(toggle('src/a.ts')!);

      fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }));

      await waitFor(() => expect(toggle('src/c.ts')).not.toBeNull());
      expect(expandedPaths()).toEqual(['src/b.ts', 'src/c.ts']);
    });

    describe('once Refresh takes the list over or under 50 files', () => {
      const FEW = manyFiles(48);
      // Twelve new files, which the list puts before the ones being read.
      const MANY = [
        ...manyFiles(12).map((file) => ({ ...file, path: file.path.replace('src/', 'app/') })),
        ...FEW,
      ];
      const viewer = () => document.querySelector<HTMLElement>('[data-changes-viewer]')!;
      const topOf = (path: string) =>
        document.querySelector(`[data-changes-card="${path}"]`)?.getBoundingClientRect().top;
      const collapsed = () =>
        document.querySelectorAll('[data-changes-file-toggle][aria-expanded="false"]').length;

      /** Shows `first`, then puts the reader and the focus at `path`; `now` is what Refresh reads. */
      async function reading(
        path: string,
        first: readonly CommitChangedFile[],
        now: readonly CommitChangedFile[],
      ) {
        laidOut = true;
        const api = createFakeCommitChangesApi({ commits: {}, worktree: () => fakeWorktree(now) });
        vi.spyOn(api, 'worktreeManifest').mockResolvedValueOnce(fakeWorktree(first));
        const shown = renderShown(api, uncommitted);
        await waitFor(() => expect(expandedPaths()).not.toHaveLength(0));
        const refresh = await screen.findByRole('button', { name: 'Refresh' });
        await waitFor(() => expect(refresh.hasAttribute('disabled')).toBe(false));
        viewer().scrollTop = first.findIndex((file) => file.path === path) * 39;
        fireEvent.scroll(viewer());
        await waitFor(() => expect(topOf(path)).toBeCloseTo(0));
        toggle(path)!.focus();

        return { ...shown, refresh };
      }

      it('keeps every card open, and the reader and the focus where they were', async () => {
        const { refresh } = await reading('src/f40.ts', FEW, MANY);
        const read = toggle('src/f40.ts');

        fireEvent.click(refresh);

        await waitFor(() => expect(screen.getByText('60 files')).toBeTruthy());
        await waitFor(() => expect(topOf('src/f40.ts')).toBeCloseTo(0));
        expect(collapsed()).toBe(0);
        expect(toggle('src/f40.ts')).toBe(read);
        expect(document.activeElement).toBe(read);
      });

      it('keeps the cards closed that were, and the first one open', async () => {
        const { refresh } = await reading('app/f00.ts', MANY, [...MANY.slice(0, 2), ...FEW]);
        expect(expandedPaths()).toEqual(['app/f00.ts']);

        fireEvent.click(refresh);

        await waitFor(() => expect(screen.getByText('50 files')).toBeTruthy());
        expect(expandedPaths()).toEqual(['app/f00.ts']);
        expect(document.activeElement).toBe(toggle('app/f00.ts'));
      });

      it('decides afresh in another visit', async () => {
        const { refresh, showAgain } = await reading('src/f40.ts', FEW, MANY);
        fireEvent.click(refresh);
        await waitFor(() => expect(screen.getByText('60 files')).toBeTruthy());
        expect(collapsed()).toBe(0);

        showAgain();

        await waitFor(() => expect(expandedPaths()).toEqual(['app/f00.ts']));
      });
    });

    describe('opened at a file that the list kept from before does not have', () => {
      const listOf = (count: number) => fakeWorktree(manyFiles(count));
      const jumped = () =>
        document
          .querySelector<HTMLElement>('[data-changes-file-header][data-jumped]')
          ?.closest('[data-changes-card]');

      /** The first visit left a list of 51 files; the second one reads it again and waits for it. */
      async function openedAt(initialPath: string) {
        const api = createFakeCommitChangesApi({ commits: {}, worktree: () => listOf(52) });
        const read = Promise.withResolvers<ReturnType<typeof listOf>>();
        const reads = vi.spyOn(api, 'worktreeManifest');
        reads.mockResolvedValueOnce(listOf(51)).mockReturnValueOnce(read.promise);
        const props = { ...uncommitted, initialPath, openKey: {}, keepsFocus: true };
        const client = createSpecFlowQueryClient();
        const tree = (
          <InApp api={api} client={client}>
            <ChangesViewer namedByHost {...props} />
          </InApp>
        );
        const first = render(
          <InApp api={api} client={client}>
            <ChangesViewer namedByHost {...uncommitted} />
          </InApp>,
        );
        await waitFor(() => expect(screen.getByText('51 files')).toBeTruthy());
        await waitFor(() => expect(client.isFetching()).toBe(0));
        first.unmount();
        render(tree);
        await waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
        expect(screen.getByText('51 files')).toBeTruthy();

        return {
          client,
          answer: async (count: number) => {
            await act(async () => {
              read.resolve(listOf(count));
              await read.promise;
            });
            await waitFor(() => expect(screen.getByText(`${String(count)} files`)).toBeTruthy());
            await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
          },
        };
      }

      it('goes to it once the list has it', async () => {
        const { answer } = await openedAt('src/f51.ts');
        expect(jumped()).toBeUndefined();

        await answer(52);
        expect(jumped()?.getAttribute('data-changes-card')).toBe('src/f51.ts');
      });

      it.each(['wheel', 'touchMove', 'pointerDown', 'keyDown'] as const)(
        'leaves a reader where they are who moved in it meanwhile: %s',
        async (move) => {
          const { answer } = await openedAt('src/f51.ts');
          fireEvent[move](toggle('src/f00.ts')!);

          await answer(52);
          expect(toggle('src/f51.ts')?.getAttribute('aria-expanded')).not.toBe('true');
          expect(jumped()).toBeUndefined();
        },
      );

      it('does not go to it later, when the list was read without it', async () => {
        const { answer, client } = await openedAt('src/f51.ts');
        await answer(50);

        await act(() => client.invalidateQueries());
        await waitFor(() => expect(screen.getByText('52 files')).toBeTruthy());
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        expect(jumped()).toBeUndefined();
      });
    });

    it('keeps the toggles of each Specification apart', async () => {
      const api = createFakeCommitChangesApi({
        commits: {},
        worktree: () => fakeWorktree([{ path: 'src/a.ts' }, { path: 'src/b.ts' }]),
      });
      const of = (specId: string): ChangesViewerProps => ({
        ...uncommitted,
        source: { kind: 'worktree', specId },
      });
      const { show } = renderShown(api, of('spec-1'));
      await waitFor(() => expect(expandedPaths()).toHaveLength(2));
      fireEvent.click(toggle('src/a.ts')!);
      expect(expandedPaths()).toEqual(['src/b.ts']);

      show(of('spec-2'));
      await waitFor(() => expect(expandedPaths()).toEqual(['src/a.ts', 'src/b.ts']));

      show(of('spec-1'));
      await waitFor(() => expect(expandedPaths()).toEqual(['src/b.ts']));
    });

    it('says that a file it cannot read has no diff here, and never that nothing changed', async () => {
      const zero = { additions: 0, deletions: 0 };
      const unread = (path: string, change: object) => {
        const { content: _content, ...file } = fakeWorktree([{ path, ...zero, ...change }])
          .files[0]!;

        return file;
      };

      const answer = {
        ...fakeWorktree([]),
        files: [
          unread('linked/a.ts', {}),
          unread('linked/new.ts', { status: 'A' }),
          unread('linked/link', { object: 'symlink' }),
          unread('src/gone.txt', { status: 'D' }),
          unread('src/secret.ts', { hidden: true }),
          unread('src/sub', { object: 'submodule', submodule: { old: 'a'.repeat(40) } }),
          fakeWorktree([{ path: 'src/empty.ts', ...zero, status: 'A' }]).files[0]!,
        ],
      };
      const api = createFakeCommitChangesApi({ commits: {}, worktree: () => answer });
      renderShown(api, uncommitted);
      await waitFor(() => expect(expandedPaths()).toHaveLength(7));

      const line = (path: string) =>
        document.querySelector(`[data-changes-card="${path}"] [data-changes-file-line]`)
          ?.textContent;
      const unavailable = 'The diff of this file is not available.';
      expect([line('linked/a.ts'), line('linked/new.ts'), line('linked/link')]).toEqual([
        unavailable,
        unavailable,
        unavailable,
      ]);
      expect(line('src/gone.txt')).toBe('Empty file, no content.');
      expect(line('src/secret.ts')).toBe('Hidden file.');
      expect(line('src/sub')).toContain('Submodule commit changed');
      expect(line('src/empty.ts')).toBe('Empty file, no content.');
      expect(api.calls).toEqual([]);
    });

    it('names a repository inside the checkout and says what it is', async () => {
      const { content: _content, ...nested } = fakeWorktree([
        { path: 'vendor/calendar/', status: 'A', object: 'submodule', additions: 0, deletions: 0 },
      ]).files[0]!;
      const api = createFakeCommitChangesApi({
        commits: {},
        worktree: () => ({ ...fakeWorktree([]), files: [nested] }),
      });
      renderShown(api, uncommitted);

      expect(
        await screen.findByText('This is another Git repository. Its files are not listed here.'),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /jump to file/ }));
      const picker = within(await screen.findByRole('dialog'));
      expect(picker.getByRole('button', { name: /calendar$/ })).toBeTruthy();
    });

    it('shows one file of the list, then another without reading the list again', async () => {
      const api = createFakeCommitChangesApi({
        commits: {},
        worktree: () => fakeWorktree([{ path: 'src/a.ts' }, { path: 'src/b.ts' }]),
      });
      const manifest = vi.spyOn(api, 'worktreeManifest');
      const only = (path: string): ChangesViewerProps => ({
        ...uncommitted,
        source: { kind: 'worktree', specId: 'spec-1', paths: [path] },
      });
      const { show } = renderShown(api, only('src/a.ts'));
      await waitFor(() => expect(expandedPaths()).toEqual(['src/a.ts']));
      expect(screen.getByRole('button', { name: /^1 file, jump to file/ })).toBeTruthy();

      show(only('src/b.ts'));
      expect(expandedPaths()).toEqual(['src/b.ts']);

      show(only('src/gone.ts'));
      expect(screen.getByText('This file is no longer on the list')).toBeTruthy();
      expect(manifest).toHaveBeenCalledTimes(1);
      expect(api.calls.flatMap((call) => call.paths)).not.toContain('src/gone.ts');
    });
  });

  describe('a conflict', () => {
    const conflict: ChangesViewerProps = {
      source: {
        kind: 'conflict',
        specId: 'spec-1',
        head: FAKE_SHA,
        tip: 'c'.repeat(40),
        paths: ['src/a.ts'],
      },
      identity: { kind: 'conflict', target: 'main' },
    };

    it('names both versions, without counts, and never beside each other', async () => {
      viewerWidth = 1200;
      const api = createFakeCommitChangesApi({
        commits: {},
        conflictPatch: (path) =>
          [
            `diff --git a/${path} b/${path}`,
            `--- a/${path}`,
            `+++ b/${path}`,
            '@@ -1,1 +1,5 @@',
            '+<<<<<<< HEAD',
            ' const ours = 1;',
            '+=======',
            '+const theirs = 2;',
            '+>>>>>>> origin/main',
            '',
          ].join('\n'),
      });
      renderShown(api, conflict);

      const headings = () =>
        [...document.querySelectorAll('tr[data-conflict="heading"]')].map((row) => row.textContent);
      await waitFor(() =>
        expect(headings()).toEqual([
          expect.stringContaining('Your branch'),
          expect.stringContaining('main'),
        ]),
      );
      expect(document.body.textContent).not.toContain('<<<<<<<');
      expect(document.querySelector('[data-changes-counts]')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Split view' })).toBeNull();
    });

    it('shows an own version of 20 lines whole, with the other one after it', async () => {
      const ours = Array.from({ length: 20 }, (_, line) => `const ours${String(line)} = ${line};`);
      const api = createFakeCommitChangesApi({
        commits: {},
        conflictPatch: (path) =>
          [
            `diff --git a/${path} b/${path}`,
            `--- a/${path}`,
            `+++ b/${path}`,
            '@@ -1,20 +1,24 @@',
            '+<<<<<<< HEAD',
            ...ours.map((line) => ` ${line}`),
            '+=======',
            '+const theirs = 2;',
            '+>>>>>>> origin/main',
            '',
          ].join('\n'),
      });
      renderShown(api, conflict);

      const lines = () =>
        [...document.querySelectorAll('tr[data-conflict]')].map((row) =>
          row.lastElementChild?.textContent?.replace(/^\+/, '').trim(),
        );
      await waitFor(() =>
        expect(lines()).toEqual(['Your branch', ...ours, 'main', 'const theirs = 2;', '']),
      );
    });

    it('asks its host for the comparison again once the branches moved', async () => {
      const api = createFakeCommitChangesApi({ commits: {} });
      vi.spyOn(api, 'conflictPatches').mockRejectedValue(fakeRefusal('BRANCH_UPDATE_STALE'));
      const onMovedBranch = vi.fn();
      renderShown(api, { ...conflict, onMovedBranch });

      expect(
        await screen.findByText('The branch changed after the conflict was checked.'),
      ).toBeTruthy();
      expect(onMovedBranch).toHaveBeenCalledTimes(1);
    });
  });

  it('starts unified on every page, and keeps what was chosen last', async () => {
    viewerWidth = 1200;
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest([fakeChangedFile('src/a.ts')]) },
    });
    const pull: ChangesViewerProps = {
      source: { kind: 'range', specId: 'spec-1', base: 'b'.repeat(40), head: FAKE_SHA },
      identity: { kind: 'pull-request', reference: '#80' },
    };
    const { show } = renderShown(api, pull);
    const pressed = () =>
      screen.getByRole('button', { name: 'Split view' }).getAttribute('aria-pressed');
    await waitFor(() => expect(pressed()).toBe('false'));

    fireEvent.click(screen.getByRole('button', { name: 'Split view' }));
    show(pull);
    expect(pressed()).toBe('true');
  });

  it('turns the fixture commits into manifests that add up', () => {
    const commit = commitFixture('37ca67b')!;
    const manifest = manifestOf(commit);
    expect(manifest.totals.files).toBe(5);
    expect(manifest.totals.additions).toBe(14);
    expect(manifest.totals.deletions).toBe(11);
  });
});
