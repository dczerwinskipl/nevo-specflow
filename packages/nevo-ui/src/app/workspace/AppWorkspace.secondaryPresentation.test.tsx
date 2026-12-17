// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppShell } from '../shell/AppShell';
import { AppWorkspace } from './AppWorkspace';
import { defineSecondaryStack } from './SecondaryStack';
import {
  AppWorkspaceProvider,
  useRegisterPinnedSecondaryTab,
  useSecondaryNavigation,
  useSecondaryStack,
  useWorkspace,
} from './WorkspaceContext';
import { WorkspaceHeader } from './WorkspaceHeader';
import type { AppWorkspaceSplitMode } from './workspaceSizing';
import { useSecondaryPresentation } from './secondaryPresentation';

// A Secondary screen asks the workspace for a presentation (workspace-dynamic-split.md §4.4): it
// opens wide, or hides Primary (Full width). The previous split comes back in every exit path.

let workspaceWidth = 1400;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    width: workspaceWidth,
    height: 600,
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: workspaceWidth,
    bottom: 600,
    toJSON: () => ({}),
  }));
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.scrollTo ??= () => undefined;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  workspaceWidth = 1400;
});

interface Pages {
  viewer: Record<never, never>;
  detail: Record<never, never>;
}

function FullWidthViewer() {
  const [fullWidth, setFullWidth] = useState(false);
  const stack = useSecondaryStack<Pages>();
  useSecondaryPresentation({ primaryHidden: fullWidth });

  return (
    <div>
      <button aria-pressed={fullWidth} onClick={() => setFullWidth(!fullWidth)} type="button">
        Full width
      </button>
      <button onClick={() => void stack.navTo('detail')} type="button">
        Open detail
      </button>
    </div>
  );
}

const viewerStack = defineSecondaryStack<Record<never, never>, null, Pages>({
  id: 'viewer',
  initial: 'viewer',
  useData: () => ({ status: 'ready', data: null }),
  screens: {
    viewer: { title: 'Viewer', opensWide: true, component: FullWidthViewer },
    detail: { title: 'Detail', component: () => <p>Detail content</p> },
  },
});

const plainStack = defineSecondaryStack<
  Record<never, never>,
  null,
  { plain: Record<never, never> }
>({
  id: 'plain',
  initial: 'plain',
  useData: () => ({ status: 'ready', data: null }),
  screens: { plain: { title: 'Plain', component: () => <p>Plain content</p> } },
});

function Host({ split }: { split: AppWorkspaceSplitMode }) {
  const navigation = useSecondaryNavigation();
  const workspace = useWorkspace();
  useRegisterPinnedSecondaryTab({ title: 'Context' });

  return (
    <AppWorkspace fit="available" split={split}>
      <AppWorkspace.Primary header={<WorkspaceHeader title="Primary" />}>
        <button onClick={() => void navigation.openTab(viewerStack, {})} type="button">
          Open viewer
        </button>
        <button onClick={() => void navigation.openTab(plainStack, {})} type="button">
          Open plain
        </button>
        <button onClick={() => void navigation.closeTab('viewer')} type="button">
          Close viewer
        </button>
        <button onClick={() => void workspace.back()} type="button">
          Back
        </button>
      </AppWorkspace.Primary>
      <AppWorkspace.Secondary header={<WorkspaceHeader title="Context" />}>
        <p>Context content</p>
      </AppWorkspace.Secondary>
    </AppWorkspace>
  );
}

function mount(split: AppWorkspaceSplitMode = 'dynamic', scopeKey = 'a') {
  const tree = (key: string) => (
    <AppWorkspaceProvider scopeKey={key}>
      <AppShell navigation={<div>Nav</div>}>
        <Host split={split} />
      </AppShell>
    </AppWorkspaceProvider>
  );
  const result = render(tree(scopeKey));

  return { ...result, changeScope: (key: string) => result.rerender(tree(key)) };
}

async function act0(run: () => void) {
  await act(async () => {
    run();
    await Promise.resolve();
  });
}

const click = (name: string) =>
  act0(() => fireEvent.click(screen.getByRole('button', { name, hidden: true })));
const clickTab = (name: string) => act0(() => fireEvent.click(screen.getByRole('tab', { name })));

const splitter = () => screen.queryByRole('separator', { name: /resize/i });
const ratio = () => Number(splitter()?.getAttribute('aria-valuenow'));
const maxRatio = () => Number(splitter()?.getAttribute('aria-valuemax'));
const primary = () => document.querySelector<HTMLElement>('[data-workspace-surface="primary"]')!;
const secondary = () =>
  document.querySelector<HTMLElement>('[data-workspace-surface="secondary"]')!;
const primaryHidden = () => primary().dataset.workspaceConcealed === 'true';
const px = (element: HTMLElement) => Number.parseFloat(element.style.maxWidth);

describe('a Secondary screen that opens wide', () => {
  it('takes the widest dynamic share while shown, and the auto split returns on a tab switch', async () => {
    mount();
    await click('Open viewer');
    expect(ratio()).toBe(maxRatio());

    await clickTab('Context');
    // Two tabs open, auto mode: the ordinary 50/50, untouched by the wide request.
    expect(ratio()).toBe(50);

    await clickTab('Viewer');
    expect(ratio()).toBe(maxRatio());
  });

  it('restores a manual ratio set before it opened, after the tab closes', async () => {
    mount();
    await click('Open plain');
    await act0(() => fireEvent.keyDown(splitter()!, { key: 'ArrowLeft' }));
    const manual = ratio();

    await click('Open viewer');
    expect(ratio()).toBe(maxRatio());

    await click('Close viewer');
    expect(ratio()).toBe(manual);
  });

  it('lets a splitter adjustment win for that entry, also after switching back to it', async () => {
    mount();
    await click('Open viewer');
    await act0(() => fireEvent.keyDown(splitter()!, { key: 'ArrowRight' }));
    const adjusted = ratio();
    expect(adjusted).toBeLessThan(maxRatio());

    await clickTab('Context');
    await clickTab('Viewer');
    expect(ratio()).toBe(adjusted);
  });

  it('shows the widest fixed preset on a fixed split while shown', async () => {
    mount('primary');
    await click('Open plain');
    const contentWidth = px(primary()) + px(secondary());
    const ordinary = px(secondary());

    await click('Open viewer');
    expect(px(secondary())).toBeCloseTo(contentWidth * 0.75, 0);
    expect(px(secondary())).toBeGreaterThan(ordinary);

    await clickTab('Plain');
    expect(px(secondary())).toBe(ordinary);
  });
});

describe('a Secondary screen that hides Primary (Full width)', () => {
  it('conceals Primary without unmounting it, keeps focus on the toggle, and restores the split', async () => {
    mount();
    await click('Open viewer');
    const before = ratio();
    // Opening moves focus to the new tab's heading on the next frame; let it settle first.
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    const toggle = screen.getByRole('button', { name: 'Full width' });
    toggle.focus();

    await act0(() => fireEvent.click(toggle));
    expect(primaryHidden()).toBe(true);
    expect(primary().getAttribute('aria-hidden')).toBe('true');
    expect(primary().hasAttribute('inert')).toBe(true);
    expect(primary().dataset.workspaceActive).toBe('false');
    expect(screen.getByText('Open plain', { selector: 'button' })).toBeTruthy();
    expect(splitter()).toBeNull();
    expect(screen.getByRole('tab', { name: 'Viewer' })).toBeTruthy();
    expect(document.activeElement).toBe(toggle);

    await act0(() => fireEvent.click(toggle));
    expect(primaryHidden()).toBe(false);
    expect(ratio()).toBe(before);
    expect(document.activeElement).toBe(toggle);
  });

  it.each([
    ['a tab switch', () => clickTab('Context')],
    ['closing the tab', () => click('Close viewer')],
    ['a push onto the stack', () => click('Open detail')],
  ])('ends with %s', async (_exit, leave) => {
    mount();
    await click('Open viewer');
    await click('Full width');
    expect(primaryHidden()).toBe(true);

    await leave();
    expect(primaryHidden()).toBe(false);
    expect(splitter()).not.toBeNull();
  });

  it('ends when Back pops the screen that asked', async () => {
    mount();
    await click('Open viewer');
    await click('Open detail');
    await click('Back');
    await click('Full width');
    expect(primaryHidden()).toBe(true);

    await click('Back');
    expect(primaryHidden()).toBe(false);
  });

  it('ends with a scope change', async () => {
    const { changeScope } = mount();
    await click('Open viewer');
    await click('Full width');
    expect(primaryHidden()).toBe(true);

    await act0(() => changeScope('b'));
    expect(primaryHidden()).toBe(false);
  });

  it('is a no-op on a stacked layout', async () => {
    workspaceWidth = 600;
    mount();
    await click('Open viewer');
    await click('Full width');

    expect(primary().dataset.workspaceConcealed).toBeUndefined();
  });
});
