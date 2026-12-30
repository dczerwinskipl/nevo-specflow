import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { AppShell } from '../../../app/shell/AppShell';
import { StandaloneShell } from '../../../app/shell/StandaloneShell';
import { AppWorkspace, WorkspaceHeader } from '../../../app/workspace/AppWorkspace';
import { Button } from '../../actions/Button';
import {
  Toast,
  ToastClose,
  ToastIcon,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  type ToastViewportPlacement,
} from './Toast';

const meta = {
  title: 'Nevo UI/Feedback/Toast/Contracts',
  component: ToastViewport,
  tags: ['contract', '!autodocs'],
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ToastViewport>;

export default meta;
type Story = StoryObj<typeof meta>;

const allPlacements: readonly ToastViewportPlacement[] = [
  'top-start',
  'top-center',
  'top-end',
  'bottom-start',
  'bottom-center',
  'bottom-end',
];

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function waitFor(predicate: () => boolean, message: string, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  throw new Error(message);
}

function ContractShell({
  placements,
  withFloatingHeader = false,
}: {
  placements: readonly ToastViewportPlacement[];
  withFloatingHeader?: boolean;
}) {
  const [headerClicks, setHeaderClicks] = useState(0);
  const [bottomClicks, setBottomClicks] = useState(0);

  return (
    <div
      style={
        {
          '--toast-viewport-offset-top': withFloatingHeader ? '3.5rem' : '4.5rem',
          '--toast-viewport-offset-bottom': 'var(--spacing-shell-footer)',
        } as React.CSSProperties
      }
    >
      <AppShell navigation={<div className="p-4 text-body-sm">Navigation</div>}>
        <AppWorkspace split="primary">
          <AppWorkspace.Primary
            header={
              <WorkspaceHeader
                title="Bookings"
                actions={[
                  {
                    id: 'save',
                    label: 'Save changes',
                    primary: true,
                    onPress: () => setHeaderClicks((count) => count + 1),
                  },
                ]}
              />
            }
          >
            <div className="flex h-full min-h-0 flex-col justify-between">
              <div className="grid gap-3 p-4">
                <div className="flex gap-3 text-body-sm" data-testid="click-counters">
                  <span data-testid="header-clicks">{headerClicks}</span>
                  <span data-testid="bottom-clicks">{bottomClicks}</span>
                </div>
                {Array.from({ length: withFloatingHeader ? 32 : 8 }, (_, index) => (
                  <div
                    key={index}
                    className="rounded-control border border-border-subtle px-3 py-2 text-body-sm"
                  >
                    Row {index + 1}
                  </div>
                ))}
              </div>
              <div
                className="workspace-docked-bar fixed inset-x-0 bottom-0 z-30 flex h-shell-footer shrink-0 items-center justify-end gap-2 border-t border-divider px-4 sm:sticky sm:inset-x-auto"
                data-testid="contract-bottom-bar"
              >
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => setBottomClicks((count) => count + 1)}
                >
                  Confirm
                </Button>
              </div>
            </div>
          </AppWorkspace.Primary>
        </AppWorkspace>
      </AppShell>
      {placements.map((placement) => (
        <ToastProvider duration={Infinity} key={placement}>
          <Toast defaultOpen data-toast-placement={placement}>
            <ToastIcon name="circle-check" tone="success" />
            <ToastTitle>
              Notification for {placement} with a long enough message to wrap cleanly
            </ToastTitle>
            <ToastClose />
          </Toast>
          <ToastViewport label={`Notifications (${placement})`} placement={placement} />
        </ToastProvider>
      ))}
    </div>
  );
}

/** ToastViewport inside AppShell with no manual --toast-viewport-offset-top override. */
function InheritedAppShellContract({
  withFloatingHeader = false,
}: {
  withFloatingHeader?: boolean;
}) {
  const [headerClicks, setHeaderClicks] = useState(0);
  const [bottomClicks, setBottomClicks] = useState(0);

  return (
    <AppShell
      navigation={<div className="p-4 text-body-sm">Navigation</div>}
      style={
        { '--toast-viewport-offset-bottom': 'var(--spacing-shell-footer)' } as React.CSSProperties
      }
    >
      <AppWorkspace split="primary">
        <AppWorkspace.Primary
          header={
            <WorkspaceHeader
              title="Bookings"
              actions={[
                {
                  id: 'save',
                  label: 'Save changes',
                  primary: true,
                  onPress: () => setHeaderClicks((count) => count + 1),
                },
              ]}
            />
          }
        >
          <div className="flex h-full min-h-0 flex-col justify-between">
            <div className="grid gap-3 p-4">
              <div className="flex gap-3 text-body-sm">
                <span data-testid="inherited-header-clicks">{headerClicks}</span>
                <span data-testid="inherited-bottom-clicks">{bottomClicks}</span>
              </div>
              {Array.from({ length: withFloatingHeader ? 32 : 8 }, (_, index) => (
                <div
                  key={index}
                  className="rounded-control border border-border-subtle px-3 py-2 text-body-sm"
                >
                  Row {index + 1}
                </div>
              ))}
            </div>
            <div
              className="workspace-docked-bar fixed inset-x-0 bottom-0 z-30 flex h-shell-footer shrink-0 items-center justify-end gap-2 border-t border-divider px-4 sm:sticky sm:inset-x-auto"
              data-testid="inherited-bottom-bar"
            >
              <Button
                size="sm"
                variant="primary"
                onClick={() => setBottomClicks((count) => count + 1)}
              >
                Confirm
              </Button>
            </div>
          </div>
        </AppWorkspace.Primary>
      </AppWorkspace>
      <ToastProvider duration={Infinity}>
        <Toast defaultOpen data-toast-placement="top-center">
          <ToastIcon name="circle-check" tone="success" />
          <ToastTitle>Inherited AppShell top offset notification</ToastTitle>
          <ToastClose />
        </Toast>
        <ToastViewport label="Top notifications" placement="top-center" />
      </ToastProvider>
      <ToastProvider duration={Infinity}>
        <Toast defaultOpen data-toast-placement="bottom-end">
          <ToastTitle>Inherited bottom offset notification</ToastTitle>
          <ToastClose />
        </Toast>
        <ToastViewport label="Bottom notifications" placement="bottom-end" />
      </ToastProvider>
    </AppShell>
  );
}

/** ToastViewport inside StandaloneShell with mobileHeader and no manual offsetTop. */
function InheritedStandaloneShellContract() {
  const [headerClicks, setHeaderClicks] = useState(0);

  return (
    <StandaloneShell
      mobileHeader={
        <div className="flex w-full items-center justify-between">
          <span className="text-label-md">Sign in</span>
          <Button size="sm" variant="primary" onClick={() => setHeaderClicks((count) => count + 1)}>
            Help
          </Button>
        </div>
      }
    >
      <div className="grid gap-3">
        <span data-testid="standalone-header-clicks">{headerClicks}</span>
        <p className="text-body-sm text-content-muted">Standalone shell body</p>
      </div>
      <ToastProvider duration={Infinity}>
        <Toast defaultOpen data-toast-placement="standalone-top">
          <ToastIcon name="circle-check" tone="success" />
          <ToastTitle>Inherited StandaloneShell top offset notification</ToastTitle>
          <ToastClose />
        </Toast>
        <ToastViewport label="Standalone notifications" placement="top-center" />
      </ToastProvider>
    </StandaloneShell>
  );
}

export const DesktopPlacementsClearShellControls: Story = {
  render: () => <ContractShell placements={allPlacements} />,
  play: async ({ canvas, userEvent }) => {
    const { page } = await import('vitest/browser');
    await page.viewport(1280, 800);
    await waitFor(() => window.innerWidth === 1280, 'Viewport must reach 1280 px.');
    await canvas.findAllByRole('button', { name: 'Dismiss notification' });

    const saveButton = canvas.getByRole('button', { name: 'Save changes' });
    const confirmButton = canvas.getByRole('button', { name: 'Confirm' });
    const saveRect = saveButton.getBoundingClientRect();
    const confirmRect = confirmButton.getBoundingClientRect();

    for (const placement of allPlacements) {
      const toast = document.querySelector<HTMLElement>(`[data-toast-placement="${placement}"]`);
      assert(toast !== null, `Missing toast for ${placement}.`);
      const rect = toast.getBoundingClientRect();

      if (placement.startsWith('top-')) {
        assert(
          rect.top >= saveRect.bottom - 0.5,
          `${placement} toast (${rect.top}) overlaps header Save button (${saveRect.bottom}).`,
        );
      } else {
        assert(
          rect.bottom <= confirmRect.top + 0.5,
          `${placement} toast (${rect.bottom}) overlaps bottom Confirm button (${confirmRect.top}).`,
        );
      }

      if (placement.endsWith('-start')) {
        assert(rect.left < 100, `${placement} toast should align to start edge.`);
      } else if (placement.endsWith('-end')) {
        assert(rect.right > 1180, `${placement} toast should align to end edge.`);
      } else {
        const center = rect.left + rect.width / 2;
        assert(Math.abs(center - 640) < 4, `${placement} toast should be centered (${center}).`);
      }
    }

    await userEvent.click(saveButton);
    await userEvent.click(confirmButton);
    assert(
      canvas.getByTestId('header-clicks').textContent === '1',
      'Header button must remain clickable while top toasts are open.',
    );
    assert(
      canvas.getByTestId('bottom-clicks').textContent === '1',
      'Bottom action button must remain clickable while bottom toasts are open.',
    );
  },
};

export const Mobile320AppShellInheritanceAndClickability: Story = {
  render: () => <InheritedAppShellContract withFloatingHeader />,
  play: async ({ canvas, userEvent }) => {
    const { page } = await import('vitest/browser');
    await page.viewport(320, 640);
    await waitFor(() => window.innerWidth === 320, 'Viewport must reach 320 px.');
    await canvas.findAllByRole('button', { name: 'Dismiss notification' });

    await waitFor(
      () => document.querySelector('.mobile-workspace-scroll') !== null,
      'Missing mobile scroll viewport.',
    );

    const topToast = document.querySelector<HTMLElement>('[data-toast-placement="top-center"]');
    const bottomToast = document.querySelector<HTMLElement>('[data-toast-placement="bottom-end"]');
    assert(topToast !== null && bottomToast !== null, 'Missing mobile toasts.');

    const topViewport = topToast.parentElement!;
    assert(
      getComputedStyle(topViewport).getPropertyValue('--toast-viewport-offset-top').trim() ===
        '3.5rem',
      'ToastViewport must inherit --toast-viewport-offset-top from AppShell.',
    );

    const saveButton = canvas.getByRole('button', { name: 'Save changes' });
    const confirmButton = canvas.getByRole('button', { name: 'Confirm' });
    await userEvent.click(saveButton);
    await userEvent.click(confirmButton);
    assert(
      canvas.getByTestId('inherited-header-clicks').textContent === '1',
      'Mobile header button must be clickable while top toast is open.',
    );
    assert(
      canvas.getByTestId('inherited-bottom-clicks').textContent === '1',
      'Mobile bottom Confirm button must be clickable while bottom toast is open.',
    );

    const scrollViewport = document.querySelector<HTMLElement>('.mobile-workspace-scroll');
    assert(scrollViewport !== null, 'Missing mobile scroll viewport.');
    scrollViewport.scrollTop = 240;
    scrollViewport.dispatchEvent(new Event('scroll', { bubbles: true }));

    await waitFor(
      () => document.querySelector('[data-header-covered="true"]') !== null,
      'Floating navigation should appear after scrolling.',
    );

    const floatingNav = document.querySelector<HTMLElement>('.mobile-floating-navigation');
    assert(floatingNav !== null, 'Missing floating navigation.');
    const floatingNavRect = floatingNav.getBoundingClientRect();
    const confirmRect = confirmButton.getBoundingClientRect();
    const topRect = topToast.getBoundingClientRect();
    const bottomRect = bottomToast.getBoundingClientRect();

    assert(
      topRect.top >= floatingNavRect.bottom - 0.5,
      `top-center toast (${topRect.top}) overlaps floating navigation (${floatingNavRect.bottom}).`,
    );
    assert(
      bottomRect.bottom <= confirmRect.top + 0.5,
      `bottom-end toast (${bottomRect.bottom}) overlaps bottom Confirm button (${confirmRect.top}).`,
    );

    // Clicking the floating navigation menu button while the top toast is open must open the navigation drawer.
    const floatingNavButton = floatingNav.querySelector<HTMLButtonElement>('button');
    assert(floatingNavButton !== null, 'Missing button inside mobile floating navigation.');
    await userEvent.click(floatingNavButton);
    await waitFor(
      () => document.querySelector('[role="dialog"]') !== null,
      'Floating navigation button must remain clickable and open the navigation drawer.',
    );

    for (const [label, rect] of [
      ['top-center', topRect],
      ['bottom-end', bottomRect],
    ] as const) {
      assert(
        rect.left >= 0 && rect.right <= 320.5,
        `${label} toast (${rect.left}..${rect.right}) overflows 320 px width.`,
      );
    }

    assert(
      document.documentElement.scrollWidth <= 320,
      `Page overflows 320 px (${document.documentElement.scrollWidth}).`,
    );
  },
};

export const Mobile320StandaloneShellInheritance: Story = {
  render: () => <InheritedStandaloneShellContract />,
  play: async ({ canvas, userEvent }) => {
    const { page } = await import('vitest/browser');
    await page.viewport(320, 640);
    await waitFor(() => window.innerWidth === 320, 'Viewport must reach 320 px.');
    await canvas.findAllByRole('button', { name: 'Dismiss notification' });

    const toast = document.querySelector<HTMLElement>('[data-toast-placement="standalone-top"]');
    assert(toast !== null, 'Missing standalone toast.');
    const viewport = toast.parentElement!;
    assert(
      getComputedStyle(viewport).getPropertyValue('--toast-viewport-offset-top').trim() ===
        '3.5rem',
      'ToastViewport must inherit --toast-viewport-offset-top from StandaloneShell.',
    );

    const helpButton = canvas.getByRole('button', { name: 'Help' });
    const helpRect = helpButton.getBoundingClientRect();
    const toastRect = toast.getBoundingClientRect();
    assert(
      toastRect.top >= helpRect.bottom - 0.5,
      `Standalone toast (${toastRect.top}) overlaps mobileHeader button (${helpRect.bottom}).`,
    );

    await userEvent.click(helpButton);
    assert(
      canvas.getByTestId('standalone-header-clicks').textContent === '1',
      'StandaloneShell mobileHeader button must be clickable while top toast is open.',
    );
  },
};

export const LegacyClassNameWorkaroundCompatibility: Story = {
  render: () => (
    <ToastProvider duration={Infinity}>
      <Toast defaultOpen data-toast-placement="legacy">
        <ToastTitle>Legacy className workaround</ToastTitle>
        <ToastClose />
      </Toast>
      <ToastViewport className="bottom-auto top-14" />
    </ToastProvider>
  ),
  play: async ({ canvas }) => {
    const { page } = await import('vitest/browser');
    await page.viewport(1280, 800);
    await canvas.findByRole('button', { name: 'Dismiss notification' });

    const toast = document.querySelector<HTMLElement>('[data-toast-placement="legacy"]');
    assert(toast !== null, 'Missing legacy toast.');
    const viewport = toast.parentElement!;
    const cs = getComputedStyle(viewport);
    const rect = viewport.getBoundingClientRect();

    assert(cs.top === '56px', `Expected top-14 (56px), got ${cs.top}.`);
    assert(
      cs.bottom === 'auto' || rect.height < 200,
      `Expected bottom-auto to avoid stretching viewport vertically (bottom=${cs.bottom}, height=${rect.height}).`,
    );
  },
};
