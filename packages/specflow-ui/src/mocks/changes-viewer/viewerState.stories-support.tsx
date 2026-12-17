/*
 * PRESENTATION MOCK ONLY (#418): the viewer's state that outlives its screen (expanded cards,
 * records group, loaded large files and Full width per tab; Split view and Wrap lines per device),
 * the fake source (a manifest per commit and a progressive patch loader, contract §8) and the
 * mock's copy helper.
 */
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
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
 * State that outlives the screen.
 * ---------------------------------------------------------------------------------------------- */

export interface TabState {
  /** Cards the user expanded or collapsed; undefined: the initial expansion of contract §5.3. */
  readonly expanded?: ReadonlySet<string>;
  /** The SpecFlow records group; undefined: closed (open when the commit has only records). */
  readonly recordsOpen?: boolean;
  /** Large files the user loaded (Load diff), for as long as the tab lives. */
  readonly loaded: ReadonlySet<string>;
  /** Full width is pressed (the Primary hidden, contract §4.4). */
  readonly fullWidth?: boolean;
  /** The viewer already took the widest Secondary since it opened (O2). */
  readonly widened?: boolean;
}

export interface Prefs {
  /** Split view, remembered per device; shown only while the viewer is at least 1 100 px. */
  readonly split: boolean;
  /** Wrap lines on wide layouts (default off) and narrow ones (default on), contract §4.3. */
  readonly wrapWide: boolean;
  readonly wrapNarrow: boolean;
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
  /** Viewer screens shown: the Full Task workspace splits dynamically while there is one. */
  viewersShown = 0;

  constructor(seed: ViewerSeed = {}) {
    this.prefs = { split: false, wrapWide: false, wrapNarrow: true, ...seed.prefs };
    for (const [sha, tab] of Object.entries(seed.tabs ?? {})) {
      this.tabs.set(sha, { loaded: new Set(), ...tab });
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  getVersion = () => this.version;

  tab(sha: string): TabState {
    return this.tabs.get(sha) ?? { loaded: new Set() };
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
  showViewer(sha: string): () => void {
    this.viewersShown += 1;
    this.emit();

    return () => {
      this.viewersShown -= 1;
      // Full width belongs to the viewer screen: leaving it restores the split (§4.4), and the
      // viewer opens wide again next time.
      this.tabs.set(sha, { ...this.tab(sha), fullWidth: false, widened: false });
      this.emit();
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

/** The store, re-rendering the caller on every change. */
export function useViewerStore(): ViewerStore {
  const store = useContext(StoreContext);
  if (!store) {
    throw new Error('The Changes viewer mock needs MockChangesProvider.');
  }

  useSyncExternalStore(store.subscribe, store.getVersion);

  return store;
}

/* ------------------------------------------------------------------------------------------------
 * The fake source (contract §8 and §13): the manifest of a commit, then patches in batches.
 * ---------------------------------------------------------------------------------------------- */

export interface MockSourceOptions {
  /** How long a manifest read or a patch batch takes, in ms. */
  readonly delayMs?: number;
  /** The manifest never answers (its skeleton stays). */
  readonly holdManifest?: boolean;
  /** Only explicit requests (expand, Jump to file, Load diff, Retry) answer; the rest wait. */
  readonly holdQueued?: boolean;
}

export class MockReadError extends Error {
  constructor(readonly code: 'not-found' | 'unavailable' | 'denied' | 'file') {
    super(code);
  }
}

const never = () => new Promise<never>(() => undefined);
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

/** 1 an explicit request; 2 an expanded card on screen or one viewport below; 3 the rest. */
export type PatchPriority = 1 | 2 | 3;

export type PatchState =
  | { readonly status: 'waiting' }
  | { readonly status: 'ready'; readonly patch: string }
  | { readonly status: 'failed' };

const BATCH = 15;
const JOIN_MS = 20;

/**
 * The legacy Changes panel's loader with its gaps fixed: wanted paths wait in three priorities,
 * requests within 20 ms join one batch of up to 15 paths, an explicit request goes ahead of queued
 * background batches, and what was read stays cached by sha + path (a commit never changes).
 */
export class PatchLoader {
  private readonly states = new Map<string, PatchState>();
  private readonly wanted = new Map<string, PatchPriority>();
  private readonly listeners = new Set<() => void>();
  private readonly reads = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private busy = false;
  private version = 0;
  /** The batches served, in order (paths and priority): what the Loading story shows. */
  readonly served: { readonly priority: PatchPriority; readonly paths: readonly string[] }[] = [];

  constructor(
    private readonly commit: CommitFixture,
    private readonly options: MockSourceOptions,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  getVersion = () => this.version;

  state(path: string): PatchState {
    return this.states.get(path) ?? { status: 'waiting' };
  }

  /** Wants a path at a priority; a higher priority (lower number) wins, a lower one never demotes. */
  want(path: string, priority: PatchPriority) {
    const current = this.states.get(path);
    if (current?.status === 'ready' || (current?.status === 'failed' && priority !== 1)) {
      return;
    }

    if (current?.status === 'failed') {
      this.states.delete(path);
      this.emit();
    }

    const queued = this.wanted.get(path);
    if (queued === undefined || priority < queued) {
      this.wanted.set(path, priority);
    }

    this.schedule();
  }

  private schedule() {
    if (this.timer !== undefined || this.busy) {
      return;
    }

    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.serve();
    }, JOIN_MS);
  }

  private async serve() {
    const queue = [...this.wanted.entries()].filter(
      ([, priority]) => priority === 1 || !this.options.holdQueued,
    );
    if (queue.length === 0) {
      return;
    }

    const priority = Math.min(...queue.map(([, p]) => p)) as PatchPriority;
    // In list order within the priority: the manifest's order is the list's.
    const order = this.commit.files.map((file) => file.path);
    const paths = queue
      .filter(([, p]) => p === priority)
      .map(([path]) => path)
      .sort((a, b) => order.indexOf(a) - order.indexOf(b))
      .slice(0, BATCH);
    for (const path of paths) {
      this.wanted.delete(path);
    }

    this.busy = true;
    await delay(priority === 1 ? 180 : (this.options.delayMs ?? 450));
    for (const path of paths) {
      const reads = (this.reads.get(path) ?? 0) + 1;
      this.reads.set(path, reads);
      // The error file answers with a server error: retried once by itself, then it fails until
      // the owner's Retry (an explicit request) reads it again.
      if (path === STATE_FILES.error && reads === 1) {
        this.wanted.set(path, priority);
      } else if (path === STATE_FILES.error && reads === 2) {
        this.states.set(path, { status: 'failed' });
      } else {
        this.states.set(path, {
          status: 'ready',
          patch:
            path === STATE_FILES.large ? largeLockfilePatch() : (this.commit.patches[path] ?? ''),
        });
      }
    }

    this.served.push({ priority, paths });
    this.busy = false;
    this.emit();
    this.schedule();
  }

  private emit() {
    this.version += 1;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

interface SourceContextValue extends MockSourceOptions {
  readonly loaders: Map<string, PatchLoader>;
}

const SourceContext = createContext<SourceContextValue>({ loaders: new Map() });

/** The commit's loader (one per commit for the life of the story: the page's cache). */
export function usePatchLoader(commit: CommitFixture | undefined): PatchLoader | null {
  const source = useContext(SourceContext);
  let loader = commit ? source.loaders.get(commit.sha) : undefined;
  if (commit && !loader) {
    loader = new PatchLoader(commit, source);
    source.loaders.set(commit.sha, loader);
  }

  useSyncExternalStore(loader?.subscribe ?? noSubscription, loader?.getVersion ?? noVersion);

  return loader ?? null;
}

const noSubscription = () => () => undefined;
const noVersion = () => 0;

/** One file's patch state, wanted at `priority` while `wanted` (a collapsed card wants nothing). */
export function usePatch(
  loader: PatchLoader,
  path: string,
  wanted: boolean,
  priority: PatchPriority,
): PatchState {
  useEffect(() => {
    if (wanted) {
      loader.want(path, priority);
    }
  }, [loader, path, wanted, priority]);

  return loader.state(path);
}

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
  const [loaders] = useState(() => new Map<string, PatchLoader>());

  return (
    <StoreContext.Provider value={store}>
      <SourceContext.Provider value={{ ...source, loaders }}>
        {/* The application's root provides it; the story hosts render without the app root. */}
        <TooltipProvider>{children}</TooltipProvider>
      </SourceContext.Provider>
    </StoreContext.Provider>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Autopilot: lets a story start at a later step (an entry already pressed, a file already chosen),
 * so every captured state is reachable directly; everything stays interactive by hand.
 * ---------------------------------------------------------------------------------------------- */

export interface Autopilot {
  /** Press this entry's "View changes" (or Context's Changes row) once it is shown. */
  readonly open?: 'session-conversation' | 'history' | 'now' | 'context';
  /** Then choose this file in Jump to file. */
  readonly jump?: string;
  /** Then open Jump to file (and type this search when given). */
  readonly picker?: { readonly search?: string };
  /** Press Full width. */
  readonly fullWidth?: boolean;
  /** Press Collapse all. */
  readonly collapseAll?: boolean;
  /** Scroll the viewer by this many px once the cards are shown. */
  readonly scroll?: number;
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
