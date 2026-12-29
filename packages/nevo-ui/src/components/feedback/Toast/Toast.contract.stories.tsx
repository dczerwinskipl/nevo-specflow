import type { Meta, StoryObj } from '@storybook/react-vite';
import { AppShell } from '../../../app/shell/AppShell';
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

function ContractShell({
  placements,
  withFloatingHeader = false,
}: {
  placements: readonly ToastViewportPlacement[];
  withFloatingHeader?: boolean;
}) {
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
                  { id: 'save', label: 'Save changes', primary: true, onPress: () => undefined },
                ]}
              />
            }
          >
            <div className="flex h-full min-h-0 flex-col justify-between">
              <div className="grid gap-3 p-4">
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
                className="workspace-docked-bar sticky bottom-0 flex h-shell-footer shrink-0 items-center justify-end gap-2 border-t border-divider px-4"
                data-testid="contract-bottom-bar"
              >
                <Button size="sm" variant="primary">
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

export const DesktopPlacementsClearShellControls: Story = {
  render: () => <ContractShell placements={allPlacements} />,
  play: async ({ canvas }) => {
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
        const viewport = toast.parentElement!;
        const vRect = viewport.getBoundingClientRect();
        assert(
          rect.left < 100,
          `${placement} toast should align to start edge (left=${rect.left}, right=${rect.right}, vRect.left=${vRect.left}, innerWidth=${window.innerWidth}).`,
        );
      } else if (placement.endsWith('-end')) {
        assert(
          rect.right > 1180,
          `${placement} toast should align to end edge (left=${rect.left}, right=${rect.right}).`,
        );
      } else {
        const center = rect.left + rect.width / 2;
        assert(Math.abs(center - 640) < 4, `${placement} toast should be centered (${center}).`);
      }
    }
  },
};

export const Mobile320ClearsFloatingNavAndBottomBar: Story = {
  render: () => <ContractShell placements={['top-center', 'bottom-end']} withFloatingHeader />,
  play: async ({ canvas }) => {
    const { page } = await import('vitest/browser');
    await page.viewport(320, 640);
    await waitFor(() => window.innerWidth === 320, 'Viewport must reach 320 px.');
    await canvas.findAllByRole('button', { name: 'Dismiss notification' });

    await waitFor(
      () => document.querySelector('.mobile-workspace-scroll') !== null,
      'Missing mobile scroll viewport.',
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

    const confirmButton = canvas.getByRole('button', { name: 'Confirm' });
    const confirmRect = confirmButton.getBoundingClientRect();

    const topToast = document.querySelector<HTMLElement>('[data-toast-placement="top-center"]');
    const bottomToast = document.querySelector<HTMLElement>('[data-toast-placement="bottom-end"]');
    assert(topToast !== null && bottomToast !== null, 'Missing mobile toasts.');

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
