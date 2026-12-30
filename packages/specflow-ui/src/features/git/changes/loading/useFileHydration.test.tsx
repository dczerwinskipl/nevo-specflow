// @vitest-environment jsdom
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { Fragment, StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CommitChangedFile,
  CommitChanges,
  CommitFilePatch,
  CommitPatches,
} from '@nevo/specflow-contracts/documents';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowAppServices } from '../../../../services';
import type { CommitChangesApi } from '../api';
import { fakeChangedFile, fakeManifest, FAKE_SHA } from '../api.stories-support';
import { useFileHydration, useFilePatch, type FileHydration } from './useFileHydration';

/*
 * The IntersectionObservers the test drives (the renderer window's enter and leave observers):
 * `bringNear(path)` tells the list a card came near, `sendFar(path)` that it went past the leave
 * margin.
 */
let observers: { callback: IntersectionObserverCallback; observed: Set<Element> }[] = [];

class TestIntersectionObserver {
  private readonly own: { callback: IntersectionObserverCallback; observed: Set<Element> };
  constructor(callback: IntersectionObserverCallback) {
    this.own = { callback, observed: new Set() };
    observers.push(this.own);
  }
  observe(element: Element) {
    this.own.observed.add(element);
  }
  unobserve(element: Element) {
    this.own.observed.delete(element);
  }
  disconnect() {
    this.own.observed.clear();
  }
}

function notify(path: string, isIntersecting: boolean) {
  const target = document.querySelector(`[data-path="${path}"]`)!;
  act(() => {
    for (const observer of observers.filter((candidate) => candidate.observed.has(target))) {
      observer.callback(
        [{ isIntersecting, target } as unknown as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      );
    }
  });
}

const bringNear = (path: string) => notify(path, true);
const sendFar = (path: string) => notify(path, false);

/* The Runtime held: every patches request waits until the test answers it. */
interface HeldCall {
  readonly paths: readonly string[];
  readonly full: boolean;
  readonly signal: AbortSignal | undefined;
  answer(state?: (path: string) => CommitFilePatch): void;
}

function heldApi(manifest: CommitChanges) {
  const calls: HeldCall[] = [];
  const api: CommitChangesApi = {
    manifest: () => Promise.resolve(manifest),
    rangeManifest: () => Promise.reject(new Error('not a range')),
    worktreeManifest: () => Promise.reject(new Error('not the worktree')),
    worktreePatches: () => Promise.reject(new Error('not the worktree')),
    conflictPatches: () => Promise.reject(new Error('not a conflict')),
    rangePatches: () => Promise.reject(new Error('not a range')),
    patches: (_specId, sha, request, signal) =>
      new Promise<CommitPatches>((resolve) => {
        calls.push({
          paths: request.files.map((file) => file.path),
          full: request.full === true,
          signal,
          answer: (state = (path) => ({ path, state: 'patch', patch: '', bytes: 0 })) =>
            resolve({ sha, files: request.files.map((file) => state(file.path)) }),
        });
      }),
  };

  return { api, calls };
}

let hydration: FileHydration | undefined;

function Card({ file, loaded }: { readonly file: CommitChangedFile; readonly loaded: boolean }) {
  const { ref, query, near } = useFilePatch(hydration!, file, loaded);

  return (
    <div
      ref={ref}
      data-path={file.path}
      data-testid={file.path}
      data-status={query.status}
      data-near={String(near)}
    />
  );
}

function List(props: {
  readonly sha?: string;
  readonly manifest: CommitChanges;
  readonly files: readonly CommitChangedFile[];
  readonly expanded: ReadonlySet<string>;
  readonly loaded?: ReadonlySet<string>;
}) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const loaded = props.loaded ?? none;
  hydration = useFileHydration({
    source: { kind: 'commit', specId: 'spec-1', sha: props.sha ?? FAKE_SHA },
    manifest: props.manifest,
    files: props.files,
    expanded: props.expanded,
    loaded,
    root,
  });

  return (
    <div ref={setRoot}>
      {props.files
        .filter((file) => props.expanded.has(file.path))
        .map((file) => (
          <Card key={file.path} file={file} loaded={loaded.has(file.path)} />
        ))}
    </div>
  );
}

const none: ReadonlySet<string> = new Set();

function renderList(
  api: CommitChangesApi,
  props: Parameters<typeof List>[0],
  Mode: typeof StrictMode | typeof Fragment = Fragment,
) {
  const services = createSpecFlowAppServices({ commitChangesApi: api });
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  const wrap = (next: Parameters<typeof List>[0] | null) => (
    <Mode>
      <QueryClientProvider client={client}>
        <TestServicesRouterContext services={services}>
          {next ? <List {...next} /> : null}
        </TestServicesRouterContext>
      </QueryClientProvider>
    </Mode>
  );
  const view = render(wrap(props));

  return {
    client,
    rerender: (next: Parameters<typeof List>[0] | null) => view.rerender(wrap(next)),
  };
}

const pathsOf = (files: readonly CommitChangedFile[]) => files.map((file) => file.path);
/** Longer than the 20 ms batch window, with room for coarse timers (Windows). */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', TestIntersectionObserver);
  // jsdom's document is hidden, where TanStack Query holds retries until the owner comes back.
  focusManager.setFocused(true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  focusManager.setFocused(undefined);
  observers = [];
  hydration = undefined;
});

describe('useFileHydration', () => {
  const files = Array.from({ length: 40 }, (_, index) => fakeChangedFile(`src/f${index}.ts`));
  const manifest = fakeManifest(files);
  const all = new Set(pathsOf(files));

  it('preloads expanded cards in list order, one chunk of 15 at a time, an explicit request first', async () => {
    const { api, calls } = heldApi(manifest);
    renderList(api, { manifest, files, expanded: all });
    await settle();
    expect(calls.map((call) => call.paths)).toEqual([pathsOf(files.slice(0, 15))]);

    act(() => hydration!.request(files[30]!));
    await settle();
    expect(calls.map((call) => call.paths)).toEqual([pathsOf(files.slice(0, 15)), ['src/f30.ts']]);

    act(() => calls[0]!.answer());
    await settle();
    expect(calls[2]?.paths).toEqual(pathsOf(files.slice(15, 30)));

    act(() => calls[2]!.answer());
    await settle();
    // The explicit request is in flight: the background does not read it again.
    expect(calls[3]?.paths).toEqual(pathsOf(files.slice(31, 40)));
  });

  it('reads a card that comes near without waiting for the background, and only once', async () => {
    const { api, calls } = heldApi(manifest);
    renderList(api, { manifest, files, expanded: all });
    await settle();

    bringNear('src/f3.ts');
    bringNear('src/f20.ts');
    await settle();

    // f3 is in the background chunk in flight; f20 is read at once.
    expect(calls.map((call) => call.paths)).toEqual([pathsOf(files.slice(0, 15)), ['src/f20.ts']]);
  });

  it('renders a card again after it went far without reading its patch again', async () => {
    const one = files.slice(0, 1);
    const commit = fakeManifest(one);
    const { api, calls } = heldApi(commit);
    renderList(api, { manifest: commit, files: one, expanded: new Set(pathsOf(one)) });
    const card = () => screen.getByTestId('src/f0.ts');

    bringNear('src/f0.ts');
    await settle();
    act(() => calls[0]!.answer());
    await waitFor(() => expect(card().dataset.status).toBe('success'));

    sendFar('src/f0.ts');
    expect(card().dataset.near).toBe('false');
    bringNear('src/f0.ts');
    expect(card().dataset.near).toBe('true');
    await settle();

    expect(card().dataset.status).toBe('success');
    expect(calls).toHaveLength(1);
  });

  it('never reads a collapsed card, a closed group, a large file before Load diff or a binary file', async () => {
    const shown = [
      fakeChangedFile('src/open.ts'),
      fakeChangedFile('src/collapsed.ts'),
      fakeChangedFile('src/large.lock', { additions: 5000 }),
      fakeChangedFile('assets/logo.png', { binary: true, additions: 0, deletions: 0 }),
    ];
    const record = fakeChangedFile('specs/active/x/specification.yaml', {
      kind: 'specflow-record',
    });
    const commit = fakeManifest([...shown, record]);
    const { api, calls } = heldApi(commit);
    // The records group is closed: its file is not a card of the list.
    renderList(api, {
      manifest: commit,
      files: shown,
      expanded: new Set(['src/open.ts', 'src/large.lock', 'assets/logo.png']),
    });
    await settle();
    for (const path of ['src/open.ts', 'src/large.lock', 'assets/logo.png']) {
      bringNear(path);
    }

    await settle();

    expect(calls.map((call) => call.paths)).toEqual([['src/open.ts']]);
  });

  it('reads a large file alone and in full on Load diff', async () => {
    const large = fakeChangedFile('src/large.lock', { additions: 5000 });
    const commit = fakeManifest([large]);
    const { api, calls } = heldApi(commit);
    renderList(api, { manifest: commit, files: [large], expanded: new Set([large.path]) });

    act(() => hydration!.request(large, true));
    await settle();

    expect(calls.map(({ paths, full }) => ({ paths, full }))).toEqual([
      { paths: ['src/large.lock'], full: true },
    ]);
  });

  it('takes a new set into the running preload without restarting it', async () => {
    const { api, calls } = heldApi(manifest);
    const view = renderList(api, {
      manifest,
      files,
      expanded: new Set(pathsOf(files.slice(0, 20))),
    });
    await settle();
    expect(calls).toHaveLength(1);

    view.rerender({ manifest, files, expanded: all });
    await settle();
    // The chunk in flight goes on; nothing is read again or sooner.
    expect(calls).toHaveLength(1);

    act(() => calls[0]!.answer());
    await settle();
    expect(calls[1]?.paths).toEqual(pathsOf(files.slice(15, 30)));
  });

  it('fails only the unavailable file, retries it once, and its Retry reads it again', async () => {
    const two = files.slice(0, 2);
    const commit = fakeManifest(two);
    const { api, calls } = heldApi(commit);
    renderList(api, { manifest: commit, files: two, expanded: new Set(pathsOf(two)) });
    await settle();
    const unavailable = (path: string): CommitFilePatch =>
      path === 'src/f1.ts'
        ? { path, state: 'unavailable', cause: 'git-timeout' }
        : { path, state: 'patch', patch: '', bytes: 0 };

    act(() => calls[0]!.answer(unavailable));
    // The automatic retry, once.
    await waitFor(() => expect(calls[1]?.paths).toEqual(['src/f1.ts']));
    act(() => calls[1]!.answer(unavailable));
    await waitFor(() => expect(screen.getByTestId('src/f1.ts').dataset.status).toBe('error'));
    expect(screen.getByTestId('src/f0.ts').dataset.status).toBe('success');
    await settle();
    expect(calls).toHaveLength(2);

    act(() => hydration!.request(two[1]!));
    await settle();
    expect(calls[2]?.paths).toEqual(['src/f1.ts']);
    act(() => calls[2]!.answer());
    await waitFor(() => expect(screen.getByTestId('src/f1.ts').dataset.status).toBe('success'));
  });

  it('reads a failed file again only when it is asked for, never because its card is back', async () => {
    const one = files.slice(0, 1);
    const commit = fakeManifest(one);
    const { api, calls } = heldApi(commit);
    const expanded = new Set(pathsOf(one));
    const view = renderList(api, { manifest: commit, files: one, expanded });
    const status = () => screen.getByTestId('src/f0.ts').dataset.status;
    const unavailable = (path: string): CommitFilePatch => ({
      path,
      state: 'unavailable',
      cause: 'git-timeout',
    });
    await settle();
    act(() => calls[0]!.answer(unavailable));
    await waitFor(() => expect(calls).toHaveLength(2));
    act(() => calls[1]!.answer(unavailable));
    await waitFor(() => expect(status()).toBe('error'));

    for (let time = 0; time < 3; time += 1) {
      // The card leaves the window of mounted cards and comes back; the list stays open.
      view.rerender({ manifest: commit, files: one, expanded: none });
      view.rerender({ manifest: commit, files: one, expanded });
      bringNear('src/f0.ts');
      expect(status()).toBe('error');
      await settle();
    }

    expect(calls).toHaveLength(2);
    act(() => hydration!.request(one[0]!));
    await settle();
    expect(calls).toHaveLength(3);
  });

  it('reads the failed files again when the viewer opens again', async () => {
    const one = files.slice(0, 1);
    const commit = fakeManifest(one);
    const { api, calls } = heldApi(commit);
    const props = { manifest: commit, files: one, expanded: new Set(pathsOf(one)) };
    const view = renderList(api, props);
    const unavailable = (path: string): CommitFilePatch => ({
      path,
      state: 'unavailable',
      cause: 'git-timeout',
    });
    await settle();
    act(() => calls[0]!.answer(unavailable));
    await waitFor(() => expect(calls).toHaveLength(2));
    act(() => calls[1]!.answer(unavailable));
    await waitFor(() => expect(screen.getByTestId('src/f0.ts').dataset.status).toBe('error'));

    view.rerender(null);
    view.rerender(props);
    await settle();

    expect(calls).toHaveLength(3);
  });

  it('keeps every patch it read while the list is open, and for 5 minutes after', async () => {
    const { api, calls } = heldApi(manifest);
    const expanded = new Set(pathsOf(files.slice(0, 15)));
    const view = renderList(api, { manifest, files, expanded });
    await settle();
    vi.useFakeTimers();
    try {
      act(() => calls[0]!.answer());
      await act(() => vi.advanceTimersByTimeAsync(0));
      const kept = () => view.client.getQueryCache().findAll({ predicate: (q) => !!q.state.data });
      expect(kept()).toHaveLength(15);

      // None of its cards is mounted any more: they are all outside the window.
      view.rerender({ manifest, files, expanded: none });
      await act(() => vi.advanceTimersByTimeAsync(60 * 60_000));
      expect(kept()).toHaveLength(15);

      view.rerender(null);
      await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
      expect(kept()).toHaveLength(15);
      await act(() => vi.advanceTimersByTimeAsync(2 * 60_000));
      expect(kept()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels the reads on their way when another source takes the place, and leaves no failure', async () => {
    const { api, calls } = heldApi(manifest);
    const view = renderList(api, { manifest, files, expanded: all });
    await settle();
    act(() => hydration!.request(files[30]!, false));
    await settle();
    expect(calls.map((call) => call.signal?.aborted)).toEqual([false, false]);

    view.rerender({ sha: 'c'.repeat(40), manifest, files, expanded: all });
    await settle();

    // The other source reads its own files; the first one's requests are gone.
    expect(calls.map((call) => call.signal?.aborted)).toEqual([true, true, false]);
    const states = view.client
      .getQueryCache()
      .getAll()
      .filter((query) => query.queryKey.includes(FAKE_SHA))
      .map(({ state }) => `${state.status} ${state.fetchStatus}`);
    expect([...new Set(states)]).toEqual(['pending idle']);
  });

  it('cancels the reads when the viewer closes, and reads again when it opens again', async () => {
    const { api, calls } = heldApi(manifest);
    const view = renderList(api, { manifest, files, expanded: all });
    await settle();

    view.rerender(null);
    await settle();
    expect(calls.map((call) => call.signal?.aborted)).toEqual([true]);

    view.rerender({ manifest, files, expanded: all });
    await settle();
    expect(calls[1]?.paths).toEqual(pathsOf(files.slice(0, 15)));
    expect(calls[1]?.signal?.aborted).toBe(false);
  });

  it('keeps the reads of a list whose effects run twice (Strict Mode)', async () => {
    const { api, calls } = heldApi(manifest);
    renderList(api, { manifest, files, expanded: all }, StrictMode);
    await settle();

    expect(calls.map((call) => [call.paths.length, call.signal?.aborted])).toEqual([[15, false]]);
  });
});
