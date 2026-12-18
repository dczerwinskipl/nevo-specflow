// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useContext, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppShell } from '../shell/AppShell';
import { AppWorkspace } from './AppWorkspace';
import { defineSecondaryStack } from './SecondaryStack';
import {
  scrollMemoryPanelAttributes,
  SecondaryScrollMemoryContext,
  createSecondaryScrollMemory,
  secondaryScrollKey,
  useSecondaryScrollRegistry,
  type SecondaryScrollMemory,
} from './secondaryScrollMemory';
import {
  ScrollMemoryRegistryContext,
  useWorkspaceScrollMemory,
} from '../../components/layout/ScrollArea/scrollMemoryRegistration';
import {
  AppWorkspaceProvider,
  useSecondaryLeaveGuard,
  useSecondaryNavigation,
} from './WorkspaceContext';
import { WorkspaceHeader } from './WorkspaceHeader';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.scrollTo ??= () => undefined;
  window.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('root tabs: leaving the visible tab asks its leave guard', () => {
  interface Params {
    objectId: string;
  }
  interface Pages {
    page: Record<never, never>;
  }

  // One verdict per object, read at the moment the guard runs.
  const verdict: Record<string, boolean> = {};
  const asked: string[] = [];

  function GuardedScreen({ data: objectId }: { data: string }) {
    useSecondaryLeaveGuard(() => {
      asked.push(objectId);

      return verdict[objectId] ?? true;
    });

    return <p>Content {objectId}</p>;
  }

  const objectStack = defineSecondaryStack<Params, string, Pages>({
    id: 'object',
    initial: 'page',
    instanceId: (params) => params.objectId,
    tabLabel: (params) => `Object ${params.objectId}`,
    useData: (params) => ({ status: 'ready', data: params.objectId }),
    screens: { page: { title: 'Object', component: GuardedScreen } },
  });
  const plainStack = defineSecondaryStack<Record<never, never>, string, Pages>({
    id: 'plain',
    initial: 'page',
    useData: () => ({ status: 'ready', data: 'plain' }),
    screens: { page: { title: 'Plain', component: () => <p>Plain content</p> } },
  });

  function Host() {
    const navigation = useSecondaryNavigation();

    return (
      <AppWorkspace split="primary">
        <AppWorkspace.Primary header={<WorkspaceHeader title="Primary" />}>
          <div>
            {['a', 'b'].map((objectId) => (
              <button
                key={objectId}
                type="button"
                onClick={() => void navigation.openTab(objectStack, { objectId })}
              >
                {`tab ${objectId}`}
              </button>
            ))}
            <button type="button" onClick={() => void navigation.open(plainStack, {})}>
              open plain
            </button>
            {navigation.tabs.tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => void navigation.activateTab(tab.id)}
              >
                {`activate ${tab.id}`}
              </button>
            ))}
            <output data-testid="tab-ids">
              {navigation.tabs.tabs.map((tab) => tab.id).join(',')}
            </output>
            <output data-testid="tab-titles">
              {navigation.tabs.tabs.map((tab) => tab.title).join(',')}
            </output>
            <output data-testid="active-tab">{navigation.tabs.activeTabId ?? ''}</output>
          </div>
        </AppWorkspace.Primary>
      </AppWorkspace>
    );
  }

  function mount() {
    Object.keys(verdict).forEach((key) => delete verdict[key]);
    asked.length = 0;

    return render(
      <AppWorkspaceProvider>
        <AppShell navigation={<div>Nav</div>}>
          <Host />
        </AppShell>
      </AppWorkspaceProvider>,
    );
  }

  const click = async (name: string) => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name, hidden: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  const active = () => screen.getByTestId('active-tab').textContent;
  const ids = () => (screen.getByTestId('tab-ids').textContent ?? '').split(',').filter(Boolean);

  it('one tab per object: opening the same object again activates it, another object gets its own, labels differ', async () => {
    mount();
    await click('tab a');
    await click('tab b');
    expect(ids()).toEqual(['object:a', 'object:b']);
    expect(screen.getByTestId('tab-titles').textContent).toBe('Object a,Object b');

    await click('tab a'); // The same object from another entry point: activate, never a second tab.
    expect(ids()).toEqual(['object:a', 'object:b']);
    expect(active()).toBe('object:a');
    expect(screen.getByText('Content a')).toBeTruthy();
  });

  it('activateTab asks the visible tab guard first, and a refusal keeps it shown', async () => {
    mount();
    await click('tab a');
    await click('tab b');
    asked.length = 0;

    verdict.b = false;
    await click('activate object:a');
    expect(asked).toEqual(['b']);
    expect(active()).toBe('object:b');
    expect(screen.getByText('Content b')).toBeTruthy();

    verdict.b = true;
    await click('activate object:a');
    expect(asked).toEqual(['b', 'b']);
    expect(active()).toBe('object:a');
  });

  it('openTab asks the visible tab guard when it switches to an open tab and when it adds a tab', async () => {
    mount();
    await click('tab a');
    asked.length = 0;

    verdict.a = false;
    await click('tab b'); // A new tab leaves A (it unmounts): refused.
    expect(asked).toEqual(['a']);
    expect(ids()).toEqual(['object:a']);
    expect(active()).toBe('object:a');

    verdict.a = true;
    await click('tab b');
    expect(ids()).toEqual(['object:a', 'object:b']);
    expect(active()).toBe('object:b');

    verdict.b = false;
    await click('tab a'); // The switch path of openTab.
    expect(active()).toBe('object:b');
    verdict.b = true;
    await click('tab a');
    expect(active()).toBe('object:a');
  });

  it('opening the already shown tab asks nothing', async () => {
    mount();
    await click('tab a');
    asked.length = 0;

    await click('tab a');
    expect(asked).toEqual([]);
  });

  it('open() leaves another visible tab, so it asks that tab guard as well', async () => {
    mount();
    await click('tab a');
    asked.length = 0;

    verdict.a = false;
    await click('open plain');
    expect(asked).toEqual(['a']);
    expect(screen.queryByText('Plain content')).toBeNull();

    verdict.a = true;
    await click('open plain');
    expect(screen.getByText('Plain content')).toBeTruthy();
  });
});

describe('root tabs: scroll memory', () => {
  // jsdom has no layout: every element reports `contentHeight` of content in a 100px viewport.
  let contentHeight = 1000;
  // A controllable ResizeObserver: `resize()` reports a layout change to every live observer.
  let observers: (() => void)[] = [];
  const resize = () => act(() => observers.forEach((notify) => notify()));
  beforeEach(() => {
    contentHeight = 1000;
    observers = [];
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => contentHeight);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly notify: () => void;
        constructor(callback: () => void) {
          this.notify = () => callback();
          observers.push(this.notify);
        }
        observe() {}
        unobserve() {}
        disconnect() {
          observers = observers.filter((notify) => notify !== this.notify);
        }
      },
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function Panel({ memoryKey, children }: { memoryKey: string; children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    const registry = useSecondaryScrollRegistry(ref, memoryKey);

    return (
      <div ref={ref} {...scrollMemoryPanelAttributes(registry)}>
        <ScrollMemoryRegistryContext.Provider value={registry}>
          {children}
        </ScrollMemoryRegistryContext.Provider>
      </div>
    );
  }

  function Scroller({
    id,
    ready,
    restore,
  }: {
    id: string | undefined;
    ready?: boolean;
    restore?: boolean;
  }) {
    const ref = useRef<HTMLDivElement>(null);
    useWorkspaceScrollMemory(ref, id, { ready, restore });

    return <div ref={ref} data-testid={id ?? 'unregistered'} style={{ overflowY: 'auto' }} />;
  }

  function shown(memory: SecondaryScrollMemory, children: ReactNode, tab = 'tab') {
    return (
      <SecondaryScrollMemoryContext.Provider value={memory}>
        <Panel memoryKey={secondaryScrollKey(tab, 1)}>{children}</Panel>
      </SecondaryScrollMemoryContext.Provider>
    );
  }

  const scrollTo = (testId: string, top: number) => {
    const element = screen.getByTestId(testId);
    element.scrollTop = top;
    fireEvent.scroll(element);
  };

  const top = (testId: string) => screen.getByTestId(testId).scrollTop;
  const recalled = (memory: SecondaryScrollMemory, id: string) =>
    memory.recall(secondaryScrollKey('tab', 1), id);

  it('restores each registered container by its id when the same (tab, entry) is shown again', () => {
    const memory = createSecondaryScrollMemory();
    const both = (
      <>
        <Scroller id="list" />
        <Scroller id="aside" />
      </>
    );
    const first = render(shown(memory, both));
    scrollTo('list', 200);
    scrollTo('aside', 40);
    first.unmount();

    render(shown(memory, both));
    expect(top('list')).toBe(200);
    expect(top('aside')).toBe(40);
  });

  it('a container inserted or removed before another still restores the right one', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(
      shown(
        memory,
        <>
          <Scroller id="filters" />
          <Scroller id="list" />
        </>,
      ),
    );
    scrollTo('list', 300);
    first.unmount();

    // A scroller appears before the list (matching by position restored the list's offset into it).
    const inserted = render(
      shown(
        memory,
        <>
          <Scroller id="banner" />
          <Scroller id="filters" />
          <Scroller id="list" />
        </>,
      ),
    );
    expect(top('banner')).toBe(0);
    expect(top('filters')).toBe(0);
    expect(top('list')).toBe(300);
    inserted.unmount();

    // The ones before it are gone.
    render(shown(memory, <Scroller id="list" />));
    expect(top('list')).toBe(300);
  });

  it('keeps entries and tabs apart, and forgets a popped entry or a closed tab', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(shown(memory, <Scroller id="list" />, 'tab'));
    scrollTo('list', 200);
    first.unmount();

    const other = render(shown(memory, <Scroller id="list" />, 'other'));
    expect(top('list')).toBe(0);
    other.unmount();

    memory.forget('tab', 1);
    render(shown(memory, <Scroller id="list" />, 'tab'));
    expect(top('list')).toBe(0);
  });

  it('forgetting a tab drops every entry of it and nothing of another tab', () => {
    const memory = createSecondaryScrollMemory();
    memory.remember(secondaryScrollKey('one', 1), 'body', 10);
    memory.remember(secondaryScrollKey('one', 2), 'body', 20);
    memory.remember(secondaryScrollKey('other', 1), 'body', 30);

    memory.forgetTab('one');

    expect(memory.recall(secondaryScrollKey('one', 1), 'body')).toBeUndefined();
    expect(memory.recall(secondaryScrollKey('one', 2), 'body')).toBeUndefined();
    expect(memory.recall(secondaryScrollKey('other', 1), 'body')).toBe(30);
  });

  it('scrolling back to the top forgets the offset', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(shown(memory, <Scroller id="list" />));
    scrollTo('list', 200);
    scrollTo('list', 0);
    first.unmount();

    render(shown(memory, <Scroller id="list" />));
    expect(top('list')).toBe(0);
  });

  it('a container registered late is restored when it registers', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(shown(memory, <Scroller id="list" />));
    scrollTo('list', 250);
    first.unmount();

    // The screen shows its loading state first; the list mounts once the data arrives.
    const view = render(shown(memory, null));
    view.rerender(shown(memory, <Scroller id="list" />));
    expect(top('list')).toBe(250);
  });

  it('waits until the content can hold the offset, however long that takes, then restores it', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(shown(memory, <Scroller id="list" />));
    scrollTo('list', 600);
    first.unmount();

    contentHeight = 300; // The first page only: 200px reachable.
    render(shown(memory, <Scroller id="list" />));
    expect(top('list')).toBe(0);
    // A scroll while waiting (a clamp) is not the reader's offset.
    fireEvent.scroll(screen.getByTestId('list'));
    expect(recalled(memory, 'list')).toBe(600);

    contentHeight = 500; // Still short: keeps waiting.
    resize();
    expect(top('list')).toBe(0);

    contentHeight = 1000;
    resize();
    expect(top('list')).toBe(600);
  });

  it('a registration that declares its content not ready waits for it', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(shown(memory, <Scroller id="list" />));
    scrollTo('list', 400);
    first.unmount();

    const view = render(shown(memory, <Scroller id="list" ready={false} />));
    expect(top('list')).toBe(0); // Tall enough already, but not complete.

    view.rerender(shown(memory, <Scroller id="list" ready />));
    expect(top('list')).toBe(400);
  });

  it('a user gesture cancels a waiting restore', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(shown(memory, <Scroller id="list" />));
    scrollTo('list', 600);
    first.unmount();

    contentHeight = 300;
    const view = render(shown(memory, <Scroller id="list" />));
    fireEvent.wheel(screen.getByTestId('list'));

    contentHeight = 1000;
    resize();
    view.rerender(shown(memory, <Scroller id="list" ready={false} />));
    view.rerender(shown(memory, <Scroller id="list" ready />));
    expect(top('list')).toBe(0);
    // The reader's own scroll is recorded again.
    scrollTo('list', 50);
    expect(recalled(memory, 'list')).toBe(50);
  });

  it('never inspects styles on a scroll, of a registered container or any other', () => {
    const memory = createSecondaryScrollMemory();
    render(
      shown(
        memory,
        <>
          <Scroller id={undefined} />
          <Scroller id="list" />
        </>,
      ),
    );
    const computed = vi.spyOn(window, 'getComputedStyle');

    scrollTo('unregistered', 120);
    scrollTo('list', 80);

    expect(computed).not.toHaveBeenCalled();
    expect(recalled(memory, 'list')).toBe(80);
  });

  it('a duplicate id warns and the last registration wins', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const memory = createSecondaryScrollMemory();
    render(
      shown(
        memory,
        <>
          <Scroller id="list" />
          <Scroller id="list" />
        </>,
      ),
    );
    expect(warn).toHaveBeenCalledTimes(1);
    const [first, last] = screen.getAllByTestId('list');
    first!.scrollTop = 100;
    fireEvent.scroll(first!);
    expect(recalled(memory, 'list')).toBeUndefined();
    last!.scrollTop = 70;
    fireEvent.scroll(last!);
    expect(recalled(memory, 'list')).toBe(70);
  });

  it('under StrictMode, a restore waiting for content is applied once the content grows', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(shown(memory, <Scroller id="list" />));
    scrollTo('list', 600);
    first.unmount();

    contentHeight = 300;
    render(<StrictMode>{shown(memory, <Scroller id="list" />)}</StrictMode>);
    expect(top('list')).toBe(0);

    contentHeight = 1000;
    resize();
    expect(top('list')).toBe(600);
  });

  it('a restore waiting for content survives its readiness going back and forth', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(shown(memory, <Scroller id="list" />));
    scrollTo('list', 600);
    first.unmount();

    contentHeight = 300;
    const view = render(shown(memory, <Scroller id="list" />));
    view.rerender(shown(memory, <Scroller id="list" ready={false} />));
    view.rerender(shown(memory, <Scroller id="list" ready />));
    expect(top('list')).toBe(0);

    contentHeight = 1000;
    resize();
    expect(top('list')).toBe(600);
  });

  it('after a restore is applied, another view under the same id only records', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(shown(memory, <Scroller key="source" id="file" />));
    scrollTo('file', 300);
    first.unmount();

    const view = render(shown(memory, <Scroller key="source" id="file" />));
    expect(top('file')).toBe(300);
    view.rerender(shown(memory, <Scroller key="rendered" id="file" />));
    expect(top('file')).toBe(0);
  });

  it('another view under the same id in the same panel mount opens at the top', () => {
    const memory = createSecondaryScrollMemory();
    // A file shown as source, then rendered: two views, one id.
    const view = render(shown(memory, <Scroller key="source" id="file" />));
    scrollTo('file', 300);

    view.rerender(shown(memory, <Scroller key="rendered" id="file" />));
    expect(top('file')).toBe(0);
  });

  it('a registration with restore off records but never restores', () => {
    const memory = createSecondaryScrollMemory();
    const first = render(shown(memory, <Scroller id="list" />));
    scrollTo('list', 300);
    first.unmount();

    // The screen restores this mount itself.
    render(shown(memory, <Scroller id="list" restore={false} />));
    expect(top('list')).toBe(0);
    scrollTo('list', 120);
    expect(recalled(memory, 'list')).toBe(120);
  });

  it('a container outside the panel (a portal) is not registered', () => {
    const memory = createSecondaryScrollMemory();
    render(shown(memory, createPortal(<Scroller id="dialog" />, document.body)));
    scrollTo('dialog', 90);
    expect(screen.getByTestId('dialog').hasAttribute('data-scroll-memory')).toBe(false);
    expect(recalled(memory, 'dialog')).toBeUndefined();
  });

  it("a container in another panel never registers in this panel's registry", () => {
    const memory = createSecondaryScrollMemory();
    const a = secondaryScrollKey('a', 1);
    const b = secondaryScrollKey('b', 1);
    const panels = (portal: ReactNode) => (
      <SecondaryScrollMemoryContext.Provider value={memory}>
        <Panel memoryKey={a}>{portal}</Panel>
        <Panel memoryKey={b}>
          <div data-testid="b-slot" />
        </Panel>
      </SecondaryScrollMemoryContext.Provider>
    );
    const { rerender } = render(panels(null));
    // Rendered from panel A's tree, laid out inside panel B.
    rerender(panels(createPortal(<Scroller id="list" />, screen.getByTestId('b-slot'))));

    scrollTo('list', 70);
    expect(screen.getByTestId('list').hasAttribute('data-scroll-memory')).toBe(false);
    expect(memory.recall(a, 'list')).toBeUndefined();
    expect(memory.recall(b, 'list')).toBeUndefined();
  });

  it('in nested panels a container belongs to the nearest one only', () => {
    const memory = createSecondaryScrollMemory();
    const outer = secondaryScrollKey('outer', 1);
    const inner = secondaryScrollKey('inner', 1);
    // The outer registry handed past the inner panel's provider.
    function OuterRegistryInside({ children }: { children: ReactNode }) {
      const outerRegistry = useContext(ScrollMemoryRegistryContext);

      return (
        <Panel memoryKey={inner}>
          <Scroller id="own" />
          <ScrollMemoryRegistryContext.Provider value={outerRegistry}>
            {children}
          </ScrollMemoryRegistryContext.Provider>
        </Panel>
      );
    }

    render(
      <SecondaryScrollMemoryContext.Provider value={memory}>
        <Panel memoryKey={outer}>
          <OuterRegistryInside>
            <Scroller id="stray" />
          </OuterRegistryInside>
        </Panel>
      </SecondaryScrollMemoryContext.Provider>,
    );

    scrollTo('own', 40);
    scrollTo('stray', 60);
    expect(memory.recall(inner, 'own')).toBe(40);
    expect(screen.getByTestId('stray').hasAttribute('data-scroll-memory')).toBe(false);
    expect(memory.recall(outer, 'stray')).toBeUndefined();
    expect(memory.recall(inner, 'stray')).toBeUndefined();
  });

  it('is inert without a provider', () => {
    render(
      <Panel memoryKey="x">
        <Scroller id="list" />
      </Panel>,
    );
    scrollTo('list', 50);
    expect(top('list')).toBe(50);
    expect(screen.getByTestId('list').hasAttribute('data-scroll-memory')).toBe(false);
  });
});
