import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Button, IconButton, Typography } from '../../components';
import { AppShell } from '../shell/AppShell';
import { AppWorkspace } from './AppWorkspace';
import { WorkspaceHeader } from './WorkspaceHeader';
import { defineSecondaryStack } from './SecondaryStack';
import {
  AppWorkspaceProvider,
  useRegisterPinnedSecondaryTab,
  useSecondaryNavigation,
} from './WorkspaceContext';
import { useSecondaryPresentation } from './secondaryPresentation';
import { useWorkspaceLayout } from './useWorkspaceLayout';
import { WORKSPACE_DYNAMIC_PRIMARY_MIN_WIDTH, type AppWorkspaceSplitMode } from './workspaceSizing';

// workspace-dynamic-split.md §4.4: a Secondary screen asks the workspace to open wide
// (`opensWide`) and to hide Primary while a Full width toggle is pressed
// (`useSecondaryPresentation({ primaryHidden })`). The workspace alone decides the widths.

const viewports = {
  w1440: { name: '1440', styles: { width: '1440px', height: '900px' }, type: 'desktop' },
} as const;

function Navigation() {
  return (
    <div className="p-4">
      <Typography className="text-content-muted" variant="label-sm">
        Navigation
      </Typography>
    </div>
  );
}

/** The screen that asks: wide when it opens (definition), Primary hidden while Full width is on. */
function ViewerScreen() {
  const [fullWidth, setFullWidth] = useState(false);
  const { mode } = useWorkspaceLayout();
  useSecondaryPresentation({ primaryHidden: fullWidth });

  return (
    <div className="grid gap-3 p-4" data-viewer-screen="true">
      <div className="flex items-center justify-between gap-2">
        <Typography variant="body-sm">A wide reading surface (for example a diff)</Typography>
        {mode === 'split' ? (
          <IconButton
            aria-label="Full width"
            aria-pressed={fullWidth}
            icon="fullscreen"
            onClick={() => setFullWidth((current) => !current)}
            size="sm"
            title="Full width"
            variant={fullWidth ? 'secondary' : 'ghost'}
          />
        ) : null}
      </div>
    </div>
  );
}

const viewerStack = defineSecondaryStack<
  Record<never, never>,
  null,
  { viewer: Record<never, never> }
>({
  id: 'secondary-presentation-viewer',
  initial: 'viewer',
  useData: () => ({ status: 'ready', data: null }),
  screens: { viewer: { title: 'Viewer', opensWide: true, component: ViewerScreen } },
});

function PresentationFixture({ split }: { split: AppWorkspaceSplitMode }) {
  const navigation = useSecondaryNavigation();
  useRegisterPinnedSecondaryTab({ title: 'Context' });

  return (
    <AppShell data-presentation-shell="true" navigation={<Navigation />}>
      <AppWorkspace fit="available" split={split}>
        <AppWorkspace.Primary header={<WorkspaceHeader title="Conversation" />}>
          <div className="grid gap-2 p-4">
            <Typography variant="body-sm">Primary conversation</Typography>
            <Button onClick={() => void navigation.openTab(viewerStack, {})} size="sm">
              Open viewer
            </Button>
          </div>
        </AppWorkspace.Primary>
        <AppWorkspace.Secondary header={<WorkspaceHeader title="Context" />}>
          <div className="p-4">
            <Typography variant="body-sm">Pinned context content</Typography>
          </div>
        </AppWorkspace.Secondary>
      </AppWorkspace>
    </AppShell>
  );
}

const meta = {
  title: 'Nevo UI/Internal/Workspace/Secondary presentation',
  tags: ['contract', '!autodocs'],
  parameters: { layout: 'fullscreen', viewport: { options: viewports }, a11y: { test: 'off' } },
  globals: { viewport: { value: 'w1440', isRotated: false } },
  args: { split: 'dynamic' as AppWorkspaceSplitMode },
  render: ({ split }) => (
    <AppWorkspaceProvider>
      <PresentationFixture split={split} />
    </AppWorkspaceProvider>
  ),
} satisfies Meta<{ split: AppWorkspaceSplitMode }>;
export default meta;
type Story = StoryObj<typeof meta>;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function waitFor<T>(read: () => T | null | false, message: string): Promise<T> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const result = read();
    if (result) {
      return result;
    }

    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }

  throw new Error(message);
}

function widths(canvasElement: HTMLElement) {
  const layout = canvasElement.querySelector<HTMLElement>('[data-workspace-fit]');
  const primary = canvasElement.querySelector<HTMLElement>('[data-workspace-surface="primary"]');
  const secondary = canvasElement.querySelector<HTMLElement>(
    '[data-workspace-surface="secondary"]',
  );
  assert(layout && primary && secondary, 'The workspace renders both regions.');

  return {
    layout: layout.getBoundingClientRect().width,
    primary: primary.getBoundingClientRect().width,
    secondary: secondary.getBoundingClientRect().width,
    primaryHidden: primary.dataset.workspaceConcealed === 'true',
  };
}

async function settle() {
  for (let frame = 0; frame < 6; frame += 1) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

async function openViewer(
  canvasElement: HTMLElement,
  canvas: { getByRole: (role: string, options: { name: string }) => HTMLElement },
  userEvent: { click: (element: Element) => Promise<void> },
) {
  await userEvent.click(canvas.getByRole('button', { name: 'Open viewer' }));
  await waitFor(
    () => canvasElement.querySelector('[data-viewer-screen="true"]'),
    'The viewer tab should open and become active.',
  );
  // Opening moves focus to the new tab's heading on the next frame.
  await settle();
}

/**
 * Dynamic split: the viewer opens at the widest share (Primary at its minimum), Full width hides
 * Primary (the tab strip stays), pressing it again restores the wide split, and the pinned tab
 * shows the ordinary auto split.
 */
export const DynamicOpensWideAndFullWidthContract: Story = {
  play: async ({ canvasElement, canvas, userEvent }) => {
    await openViewer(canvasElement, canvas, userEvent);
    await waitFor(
      () => Math.abs(widths(canvasElement).primary - WORKSPACE_DYNAMIC_PRIMARY_MIN_WIDTH) <= 1,
      'Opening the viewer leaves Primary at its minimum width.',
    );

    const toggle = canvas.getByRole('button', { name: 'Full width' });
    await userEvent.click(toggle);
    await waitFor(() => widths(canvasElement).primaryHidden, 'Full width hides Primary.');
    await settle();
    const full = widths(canvasElement);
    assert(
      Math.abs(full.secondary - full.layout) <= 2,
      `The Secondary fills the workspace (${full.secondary}px of ${full.layout}px).`,
    );
    assert(canvas.getByRole('tab', { name: 'Context' }), 'The tab strip stays.');
    assert(document.activeElement === toggle, 'Focus stays on the toggle.');

    await userEvent.click(toggle);
    await waitFor(
      () =>
        !widths(canvasElement).primaryHidden &&
        Math.abs(widths(canvasElement).primary - WORKSPACE_DYNAMIC_PRIMARY_MIN_WIDTH) <= 1,
      'Releasing Full width restores the wide split.',
    );

    await userEvent.click(canvas.getByRole('tab', { name: 'Context' }));
    await waitFor(
      () => Math.abs(widths(canvasElement).primary - widths(canvasElement).secondary) <= 2,
      'The pinned tab shows the ordinary auto split (50/50 with two tabs).',
    );
  },
};

/** The Full width state itself, for the visual baseline. */
export const DynamicFullWidthContract: Story = {
  play: async ({ canvasElement, canvas, userEvent }) => {
    await openViewer(canvasElement, canvas, userEvent);
    await userEvent.click(canvas.getByRole('button', { name: 'Full width' }));
    await waitFor(() => widths(canvasElement).primaryHidden, 'Full width hides Primary.');
  },
};

/** Fixed split (the Task page's `primary`): the viewer shows the widest preset while it is shown. */
export const FixedSplitOpensWideContract: Story = {
  args: { split: 'primary' },
  play: async ({ canvasElement, canvas, userEvent }) => {
    const ordinary = widths(canvasElement);
    await openViewer(canvasElement, canvas, userEvent);
    await waitFor(
      () => widths(canvasElement).secondary > widths(canvasElement).primary,
      'The viewer shows the widest fixed preset.',
    );
    const wide = widths(canvasElement);
    assert(
      Math.abs(wide.secondary - ordinary.primary) <= 2,
      `The widest preset mirrors the ordinary one (${wide.secondary}px vs ${ordinary.primary}px).`,
    );

    await userEvent.click(canvas.getByRole('tab', { name: 'Context' }));
    await waitFor(
      () => Math.abs(widths(canvasElement).secondary - ordinary.secondary) <= 1,
      'Leaving the viewer restores the ordinary fixed split.',
    );
  },
};
