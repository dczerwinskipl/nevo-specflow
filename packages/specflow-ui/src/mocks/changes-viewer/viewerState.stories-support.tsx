/*
 * PRESENTATION MOCK ONLY (#418): the viewer's state that outlives its screens (selection, toggles,
 * filter, loaded large files per tab; Unified/Split, tree hidden and Wrap lines per device), the
 * fake source with controllable loading, and the mock's copy helper.
 */
import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import { getI18n, useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { TooltipProvider } from '@nevo/ui';
import {
  commitFixture,
  largeLockfilePatch,
  STATE_FILES,
  type CommitFixture,
} from './fixtures.stories-support';

/* ------------------------------------------------------------------------------------------------
 * Copy: the contract's tables, English and Polish (mock strings stay out of the i18n catalogue).
 * ---------------------------------------------------------------------------------------------- */

export function useCopy() {
  const { i18n } = useTranslation();
  const pl = (i18n.resolvedLanguage ?? i18n.language) === 'pl';

  return (en: string, polish: string) => (pl ? polish : en);
}

/** For definitions that need a string outside React (a screen title, a tab label). */
export function copyNow(en: string, polish: string): string {
  const i18n = getI18n();

  return (i18n?.resolvedLanguage ?? i18n?.language) === 'pl' ? polish : en;
}

/* ------------------------------------------------------------------------------------------------
 * State that outlives the screens.
 * ---------------------------------------------------------------------------------------------- */

export interface TabState {
  readonly selected?: string;
  /** Folder paths open; undefined: the default (all open up to 50 files, else the selected path). */
  readonly expanded?: ReadonlySet<string>;
  readonly recordsExpanded?: ReadonlySet<string>;
  readonly recordsOpen?: boolean;
  readonly filter: string;
  /** Large files the user loaded (Load diff), for as long as the tab lives. */
  readonly loaded: ReadonlySet<string>;
  /** The row to focus when the tree screen mounts again (Back from the file screen). */
  readonly returnFocus?: string;
  /** The viewer already took the widest Secondary since it opened (O2). */
  readonly widened?: boolean;
}

export interface Prefs {
  readonly split: boolean;
  readonly treeHidden: boolean;
  readonly wrap: boolean;
}

export interface ViewerSeed {
  readonly prefs?: Partial<Prefs>;
  readonly tabs?: Readonly<Record<string, Partial<TabState>>>;
}

export class ViewerStore {
  private version = 0;
  private readonly listeners = new Set<() => void>();
  private readonly tabs = new Map<string, TabState>();
  prefs: Prefs;
  /**
   * Replaces the open file screen with another file. The open file screen registers it: the
   * workspace's detail header row renders outside the stack screen, where no navigation exists.
   */
  stepFile: ((path: string) => void) | undefined;
  /** Viewer screens shown: the Full Task workspace splits dynamically while there is one. */
  viewersShown = 0;

  constructor(seed: ViewerSeed = {}) {
    this.prefs = { split: false, treeHidden: false, wrap: false, ...seed.prefs };
    for (const [sha, tab] of Object.entries(seed.tabs ?? {})) {
      this.tabs.set(sha, { filter: '', loaded: new Set(), ...tab });
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  getVersion = () => this.version;

  tab(sha: string): TabState {
    return this.tabs.get(sha) ?? { filter: '', loaded: new Set() };
  }

  updateTab(sha: string, change: (tab: TabState) => TabState) {
    this.tabs.set(sha, change(this.tab(sha)));
    this.emit();
  }

  updatePrefs(change: (prefs: Prefs) => Prefs) {
    this.prefs = change(this.prefs);
    this.emit();
  }

  /** A viewer screen is shown until the returned call; the last one gone closes the viewer. */
  showViewer(): () => void {
    this.viewersShown += 1;
    this.emit();

    return () => {
      this.viewersShown -= 1;
      this.emit();
      // A screen replacing another (tree ⇄ file) mounts right after: only a viewer that stays
      // gone was closed, and opens wide again next time.
      setTimeout(() => {
        if (this.viewersShown === 0) {
          for (const [sha, tab] of this.tabs) {
            this.tabs.set(sha, { ...tab, widened: false });
          }
        }
      }, 0);
    };
  }

  private emit() {
    this.version += 1;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

const StoreContext = createContext<ViewerStore | null>(null);

/* ------------------------------------------------------------------------------------------------
 * The fake source (contract §11): manifest per sha, one patch per file, controllable timing.
 * ---------------------------------------------------------------------------------------------- */

export interface MockSourceOptions {
  /** How long a read takes, in ms. */
  readonly delayMs?: number;
  /** The manifest never answers (its skeleton stays). */
  readonly holdManifest?: boolean;
  /** No file diff answers (its skeleton stays). */
  readonly holdFiles?: boolean;
}

interface SourceContextValue extends MockSourceOptions {
  /** Reads per path, so the error file fails its first read only (Retry then loads). */
  readonly attempts: Map<string, number>;
}

const SourceContext = createContext<SourceContextValue>({ attempts: new Map() });

export class MockReadError extends Error {
  constructor(readonly code: 'not-found' | 'unavailable' | 'denied' | 'file') {
    super(code);
  }
}

const never = () => new Promise<never>(() => undefined);
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function MockChangesProvider({
  seed,
  source,
  children,
}: {
  readonly seed?: ViewerSeed;
  readonly source?: MockSourceOptions;
  readonly children: ReactNode;
}) {
  const [store] = useState(() => new ViewerStore(seed));
  const [attempts] = useState(() => new Map<string, number>());

  return (
    <StoreContext.Provider value={store}>
      <SourceContext.Provider value={{ ...source, attempts }}>
        {/* The application's root provides it; the story hosts render without the app root. */}
        <TooltipProvider>{children}</TooltipProvider>
      </SourceContext.Provider>
    </StoreContext.Provider>
  );
}

/** The store, re-rendering the caller on every change. */
export function useViewerStore(): ViewerStore {
  const store = useContext(StoreContext);
  if (!store) {
    throw new Error('The Changes viewer mock needs MockChangesProvider.');
  }

  useSyncExternalStore(store.subscribe, store.getVersion);

  return store;
}

export function useManifest(sha: string) {
  const source = useContext(SourceContext);

  return useQuery<CommitFixture, MockReadError>({
    queryKey: ['changes-viewer-mock', 'manifest', sha, source.holdManifest === true],
    queryFn: async () => {
      if (source.holdManifest) {
        return never();
      }

      await delay(source.delayMs ?? 250);
      const commit = commitFixture(sha);
      if (!commit || commit.unreadable === 'not-found') {
        throw new MockReadError('not-found');
      }

      if (commit.unreadable) {
        throw new MockReadError(commit.unreadable);
      }

      return commit;
    },
    staleTime: Infinity,
    retry: false,
  });
}

/** The patch of one file; `enabled: false` for files that show a line instead (binary, …). */
export function usePatch(commit: CommitFixture, path: string, enabled: boolean) {
  const source = useContext(SourceContext);

  return useQuery<string, MockReadError>({
    queryKey: ['changes-viewer-mock', 'patch', commit.sha, path, source.holdFiles === true],
    queryFn: async () => {
      if (source.holdFiles) {
        return never();
      }

      await delay(source.delayMs ?? 250);
      const reads = (source.attempts.get(path) ?? 0) + 1;
      source.attempts.set(path, reads);
      if (path === STATE_FILES.error && reads === 1) {
        throw new MockReadError('file');
      }

      if (path === STATE_FILES.large) {
        return largeLockfilePatch();
      }

      return commit.patches[path] ?? '';
    },
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

/* ------------------------------------------------------------------------------------------------
 * Autopilot: lets a story start at a later step (an entry already pressed, a file already open),
 * so every captured state is reachable directly; everything stays interactive by hand.
 * ---------------------------------------------------------------------------------------------- */

export interface Autopilot {
  /** Press this entry's "View changes" (or Context's Changes row) once it is shown. */
  readonly open?: 'session-conversation' | 'history' | 'now' | 'context';
  /** Then open this file (selected, or pushed as the file screen in one column). */
  readonly file?: string;
}

let plan: Autopilot = {};

export function setAutopilot(next: Autopilot) {
  plan = next;
}

/** The planned step, once: `expected` given, only when the plan names exactly that. */
export function takeAutopilot<K extends keyof Autopilot>(
  key: K,
  expected?: Autopilot[K],
): Autopilot[K] | undefined {
  const value = plan[key];
  if (value === undefined || (expected !== undefined && value !== expected)) {
    return undefined;
  }

  plan = { ...plan, [key]: undefined };

  return value;
}
