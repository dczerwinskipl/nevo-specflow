// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { ThemeProvider } from '@nevo/ui';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import {
  createFakeCommitChangesApi,
  fakeChangedFile,
  fakeManifest,
  FAKE_SHA,
} from './api.stories-support';
import { ChangesViewer } from './ChangesViewer';
import { IdentityFacts } from './identity/IdentityFacts';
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

/* The list's viewport watcher: every observed card body is near at once (jsdom has no layout). */
class NearIntersectionObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    queueMicrotask(() =>
      this.callback(
        [{ isIntersecting: true, target } as unknown as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ),
    );
  }
  unobserve() {
    return undefined;
  }
  disconnect() {
    return undefined;
  }
}

/** The viewer's width as its `ResizeObserver` reads it. */
let viewerWidth = 800;
/** Cards laid out below the top, by path (every other box sits at the top). */
let cardTops: Record<string, number> = {};
/** The list is laid out as a browser would: rows below each other, moved by the viewer's scroll. */
let laidOut = false;

/** The top of the list, or of one of its rows, on a page whose viewer is scrolled. */
function laidOutTop(element: HTMLElement): number | undefined {
  const list = element.closest('ul');
  const viewer = element.closest('[data-changes-viewer]');
  if (!laidOut || !list || !viewer || element.closest('li')?.parentElement !== list) {
    return laidOut && element === list && viewer ? -viewer.scrollTop : undefined;
  }

  let top = -viewer.scrollTop;
  for (const row of list.children) {
    if (row.contains(element)) {
      break;
    }

    top += (Number.parseFloat((row as HTMLElement).style.height) || 40) - 1;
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
  opened?: { readonly initialPath: string; readonly openKey?: object },
) {
  const commit = commitFixture(sha);

  return render(
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={createSpecFlowAppServices({ commitChangesApi: api })}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <ThemeProvider defaultPreference="light" storageKey="changes-viewer-test">
            <ChangesViewer
              source={{ kind: 'commit', specId: 'spec-1', sha }}
              identity={
                commit
                  ? identityOf(commit)
                  : { kind: 'attempt', step: 'Implementation', attempt: 2 }
              }
              chrome={chrome}
              initialPath={opened?.initialPath}
              openKey={opened?.openKey}
            />
          </ThemeProvider>
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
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
    // The spacer of cards still to mount is never reached: the jump alone mounts the record.
    class FarSpacerObserver extends NearIntersectionObserver {
      override observe(target: Element) {
        if (!target.hasAttribute('data-changes-pending')) {
          super.observe(target);
        }
      }
    }
    vi.stubGlobal('IntersectionObserver', FarSpacerObserver);
    const api = createFakeCommitChangesApi({
      commits: { [FAKE_SHA]: fakeManifest([...manyFiles(3), record]) },
    });
    renderViewer(api);
    await waitFor(() => expect(expandedPaths()).toHaveLength(3));
    expect(toggle(record.path)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /files, jump to file/ }));
    const picker = within(await screen.findByRole('dialog'));
    fireEvent.click(picker.getByRole('button', { name: /specification\.yaml/ }));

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

    expect(screen.getByText('Przychodzące zmiany')).toBeTruthy();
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

  it('turns the fixture commits into manifests that add up', () => {
    const commit = commitFixture('37ca67b')!;
    const manifest = manifestOf(commit);
    expect(manifest.totals.files).toBe(5);
    expect(manifest.totals.additions).toBe(14);
    expect(manifest.totals.deletions).toBe(11);
  });
});
