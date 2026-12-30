import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';
import { RoutedApplication } from '../SpecFlowShell.stories';
import { settleViewport } from '../../test-support/viewportSettle.stories-support';

const routerHolder: {
  current: {
    navigate: (opts: { to: '/settings' }) => Promise<void>;
    history: { back: () => void };
  } | null;
} = { current: null };

const meta = {
  title: 'SpecFlow/Navigation/ScrollRestoration',
  component: RoutedApplication,
  parameters: { layout: 'fullscreen' },
  tags: ['play-fn', '!autodocs'],
} satisfies Meta<typeof RoutedApplication>;

export default meta;
type Story = StoryObj<typeof meta>;

function findScroller(root: HTMLElement, id: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-scroll-restoration-id="${id}"]`);
}

function makeScrollable(scroller: HTMLElement, minHeight = 1600): void {
  if (scroller.scrollHeight >= minHeight) {
    return;
  }

  const host = scroller.firstElementChild ?? scroller;
  if (!host.querySelector('[data-scroll-test-spacer]')) {
    const spacer = document.createElement('div');
    spacer.setAttribute('data-scroll-test-spacer', 'true');
    spacer.style.height = `${minHeight}px`;
    host.appendChild(spacer);
  }
}

/**
 * The Overview once nothing moves its lines any more: everything is read, and the panes have followed
 * the width of the story. They do that a few frames after the window, and a line that wraps anew
 * above the reader moves the scroll position with it.
 */
async function settledOverview(root: HTMLElement): Promise<HTMLElement> {
  return waitFor(async () => {
    const scroller = findScroller(root, 'specification-overview');
    await expect(scroller).not.toBeNull();
    await expect(scroller!.querySelector('[aria-busy="true"]')).toBeNull();

    const workspace = scroller!.closest('[data-layout]')!;
    const panes = [...workspace.children].reduce(
      (width, pane) => width + pane.getBoundingClientRect().width,
      0,
    );
    await expect(panes).toBeCloseTo(workspace.getBoundingClientRect().width, 0);

    return scroller!;
  });
}

async function exerciseTasksAndTaskScroll(
  canvasElement: HTMLElement,
  viewport: { width: number; height: number },
) {
  await settleViewport(viewport.width, viewport.height);

  const tasksScroller = await waitFor(async () => {
    const el = findScroller(canvasElement, 'specification-tasks');
    await expect(el).not.toBeNull();

    return el!;
  });

  makeScrollable(tasksScroller, 1800);
  tasksScroller.scrollTop = 320;
  tasksScroller.dispatchEvent(new Event('scroll', { bubbles: false }));
  tasksScroller.dispatchEvent(new Event('wheel', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 150));

  const taskLinks = await waitFor(async () => {
    const links = canvasElement.querySelectorAll<HTMLAnchorElement>('a[href*="/tasks/"]');
    await expect(links.length).toBeGreaterThan(0);

    return links;
  });
  taskLinks[0]!.click();

  const taskScroller = await waitFor(async () => {
    const el = findScroller(canvasElement, 'specification-task');
    await expect(el).not.toBeNull();

    return el!;
  });
  await expect(taskScroller.scrollTop).toBe(0);

  // Scroll Task, navigate to Settings, then return via router history back: Task position restores.
  makeScrollable(taskScroller, 1600);
  taskScroller.scrollTop = 210;
  taskScroller.dispatchEvent(new Event('scroll', { bubbles: false }));
  taskScroller.dispatchEvent(new Event('wheel', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 150));
  const savedTaskScroll = taskScroller.scrollTop;
  await expect(savedTaskScroll).toBeGreaterThan(0);

  await expect(routerHolder.current).not.toBeNull();
  await routerHolder.current!.navigate({ to: '/settings' });
  await waitFor(async () => {
    await expect(findScroller(canvasElement, 'specification-task')).toBeNull();
  });

  routerHolder.current!.history.back();

  const restoredTask = await waitFor(async () => {
    const el = findScroller(canvasElement, 'specification-task');
    await expect(el).not.toBeNull();

    return el!;
  });
  makeScrollable(restoredTask, 1600);
  await waitFor(async () => {
    await expect(restoredTask.scrollTop).toBe(savedTaskScroll);
  });

  // Return to Tasks list via the Task page's own Back / Breadcrumb link (calls onBack -> history.back()).
  const backToTasks = await waitFor(async () => {
    const candidate = Array.from(canvasElement.querySelectorAll<HTMLElement>('a, button')).find(
      (el) => {
        if (el.closest('aside')) {
          return false;
        }

        const label = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`;

        return /\btasks\b/i.test(label) && !el.getAttribute('href')?.includes('/tasks/');
      },
    );
    await expect(candidate).toBeDefined();

    return candidate!;
  });
  backToTasks.click();

  const restoredTasks = await waitFor(async () => {
    const el = findScroller(canvasElement, 'specification-tasks');
    await expect(el).not.toBeNull();

    return el!;
  });
  makeScrollable(restoredTasks, 1800);
  await waitFor(async () => {
    await expect(restoredTasks.scrollTop).toBe(320);
  });

  // User interaction stops ResizeObserver re-apply on subsequent growth.
  restoredTasks.dispatchEvent(new Event('wheel', { bubbles: true }));
  restoredTasks.scrollTop = 45;
  const host = restoredTasks.firstElementChild ?? restoredTasks;
  const extra = document.createElement('div');
  extra.style.height = '400px';
  host.appendChild(extra);
  await new Promise((resolve) => setTimeout(resolve, 80));
  await expect(restoredTasks.scrollTop).toBe(45);
}

export const DesktopTasksListAndTaskRestoreOnBack: Story = {
  args: {
    path: '/specs/api-integration/tasks?collection=current',
    integrationDto: true,
    onRouterReady: (router) => {
      routerHolder.current = router;
    },
  },
  play: async ({ canvasElement }) => {
    await exerciseTasksAndTaskScroll(canvasElement, { width: 1280, height: 800 });
  },
};

export const MobileTasksListAndTaskRestoreOnBack: Story = {
  args: {
    path: '/specs/api-integration/tasks?collection=current',
    integrationDto: true,
    onRouterReady: (router) => {
      routerHolder.current = router;
    },
  },
  play: async ({ canvasElement }) => {
    await exerciseTasksAndTaskScroll(canvasElement, { width: 390, height: 844 });
  },
};

export const OverviewRestoreAndSpecSwitch: Story = {
  args: {
    path: '/specs/admission?collection=current',
    onRouterReady: (router) => {
      routerHolder.current = router;
    },
  },
  play: async ({ canvasElement }) => {
    await settleViewport(1280, 800);

    const overviewScroller = await settledOverview(canvasElement);
    makeScrollable(overviewScroller, 1800);
    overviewScroller.scrollTop = 280;
    overviewScroller.dispatchEvent(new Event('scroll', { bubbles: false }));
    overviewScroller.dispatchEvent(new Event('wheel', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 150));

    // Navigate to Tasks list, then return via router history back: Overview scroll restores.
    const tasksNav = canvasElement.querySelector<HTMLAnchorElement>(
      'a[href*="/specs/admission/tasks"]',
    );
    await expect(tasksNav).not.toBeNull();
    tasksNav!.click();

    await waitFor(async () => {
      await expect(findScroller(canvasElement, 'specification-tasks')).not.toBeNull();
    });

    await expect(routerHolder.current).not.toBeNull();
    routerHolder.current!.history.back();

    const restoredOverview = await waitFor(async () => {
      const el = findScroller(canvasElement, 'specification-overview');
      await expect(el).not.toBeNull();

      return el!;
    });
    makeScrollable(restoredOverview, 1800);
    await waitFor(async () => {
      await expect(restoredOverview.scrollTop).toBe(280);
    });

    // Switch to another specification and verify its Overview starts at scrollTop = 0.
    const switcher = await waitFor(async () => {
      const btn = canvasElement.querySelector<HTMLButtonElement>('aside button[aria-expanded]');
      await expect(btn).not.toBeNull();

      return btn!;
    });
    switcher.click();

    const otherSpec = await waitFor(async () => {
      const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
        (el) => !el.getAttribute('aria-selected') || el.getAttribute('aria-selected') === 'false',
      );
      await expect(option).toBeDefined();

      return option!;
    });
    otherSpec.click();

    const switchedOverview = await waitFor(async () => {
      const el = findScroller(canvasElement, 'specification-overview');
      await expect(el).not.toBeNull();

      return el!;
    });
    await waitFor(async () => {
      await expect(switchedOverview.scrollTop).toBe(0);
    });
  },
};
