import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';
import { RoutedApplication } from '../SpecFlowShell.stories';
import { settleViewport } from '../../test-support/viewportSettle.stories-support';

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
  await new Promise((resolve) => setTimeout(resolve, 60));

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
  },
  play: async ({ canvasElement }) => {
    await exerciseTasksAndTaskScroll(canvasElement, { width: 1280, height: 800 });
  },
};

export const MobileTasksListAndTaskRestoreOnBack: Story = {
  args: {
    path: '/specs/api-integration/tasks?collection=current',
    integrationDto: true,
  },
  play: async ({ canvasElement }) => {
    await exerciseTasksAndTaskScroll(canvasElement, { width: 390, height: 844 });
  },
};
