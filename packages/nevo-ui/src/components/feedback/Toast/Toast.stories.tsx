import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { AppShell } from '../../../app/shell/AppShell';
import { AppWorkspace, WorkspaceHeader } from '../../../app/workspace/AppWorkspace';
import { Button } from '../../actions/Button';
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastIcon,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  type ToastViewportPlacement,
} from './Toast';

const meta = {
  title: 'Nevo UI/Feedback/Toast',
  component: Toast,
  tags: ['autodocs'],
} satisfies Meta<typeof Toast>;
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

function ShellToastFrame({
  children,
  showBottomBar = true,
}: {
  children: React.ReactNode;
  showBottomBar?: boolean;
}) {
  return (
    <div
      style={
        {
          '--toast-viewport-offset-top': '4.5rem',
          ...(showBottomBar
            ? { '--toast-viewport-offset-bottom': 'var(--spacing-shell-footer)' }
            : {}),
        } as React.CSSProperties
      }
    >
      <AppShell
        navigation={
          <div className="grid gap-2 p-4 text-body-sm text-content-muted">
            <div className="text-label-md text-content-primary">Workspace</div>
            <div>Overview</div>
            <div>Bookings</div>
            <div>Settings</div>
          </div>
        }
      >
        <AppWorkspace split="primary">
          <AppWorkspace.Primary
            header={
              <WorkspaceHeader
                title="Bookings"
                actions={[
                  { id: 'refresh', label: 'Refresh', onPress: () => undefined },
                  { id: 'save', label: 'Save changes', primary: true, onPress: () => undefined },
                ]}
              />
            }
          >
            <div className="flex h-full min-h-0 flex-col justify-between">
              <div className="grid gap-3 p-4">
                <p className="text-body-sm text-content-muted">
                  Scrollable workspace content. Notifications sit clear of the header, floating
                  navigation, and bottom action bar.
                </p>
                {Array.from({ length: 14 }, (_, index) => (
                  <div
                    key={index}
                    className="rounded-control border border-border-subtle px-3 py-2 text-body-sm text-content-primary"
                  >
                    Reservation #{1040 + index}
                  </div>
                ))}
              </div>
              {showBottomBar ? (
                <div
                  className="workspace-docked-bar fixed inset-x-0 bottom-0 z-30 flex h-shell-footer items-center justify-end gap-2 border-t border-divider px-4 pb-[env(safe-area-inset-bottom)] sm:sticky sm:inset-x-auto"
                  data-testid="bottom-action-bar"
                >
                  <Button size="sm" variant="ghost">
                    Cancel
                  </Button>
                  <Button size="sm" variant="primary">
                    Confirm booking
                  </Button>
                </div>
              ) : null}
            </div>
          </AppWorkspace.Primary>
        </AppWorkspace>
      </AppShell>
      {children}
    </div>
  );
}

export const Default: Story = {
  render: () => (
    <ToastProvider>
      <Toast defaultOpen>
        <ToastTitle>Customer saved</ToastTitle>
        <ToastDescription>The customer record was updated.</ToastDescription>
        <ToastClose />
      </Toast>
      <ToastViewport />
    </ToastProvider>
  ),
};

const messages = [
  'Customer saved',
  'The customer record of Nordwind Logistics was saved and shared',
];

/** Title only, one and more lines, with and without an icon: the close button stays on the centre line. */
export const TitleOnly: Story = {
  render: () => (
    <ToastProvider duration={Infinity}>
      {messages.map((message) => (
        <Toast defaultOpen key={message}>
          <ToastTitle>{message}</ToastTitle>
          <ToastClose />
        </Toast>
      ))}
      {messages.map((message) => (
        <Toast defaultOpen key={message}>
          <ToastIcon name="circle-check" tone="success" />
          <ToastTitle>{message}</ToastTitle>
          <ToastClose />
        </Toast>
      ))}
      <ToastViewport />
    </ToastProvider>
  ),
  play: async ({ canvas }) => {
    const centre = (element: Element) => {
      const { height, top } = element.getBoundingClientRect();

      return top + height / 2;
    };

    await canvas.findAllByRole('button', { name: 'Dismiss notification' });

    for (const toast of document.querySelectorAll('li')) {
      for (const part of toast.children) {
        if (Math.abs(centre(part) - centre(toast)) > 1) {
          throw new Error(`"${toast.textContent}": a part is off the centre line.`);
        }
      }
    }
  },
};

/** All six viewport placements inside AppShell on desktop, clear of header and bottom action bar. */
export const DesktopAllPlacements: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <ShellToastFrame>
      {allPlacements.map((placement) => (
        <ToastProvider duration={Infinity} key={placement}>
          <Toast defaultOpen>
            <ToastIcon name="circle-check" tone="success" />
            <ToastTitle>{placement}</ToastTitle>
            <ToastClose />
          </Toast>
          <ToastViewport label={`Notifications (${placement})`} placement={placement} />
        </ToastProvider>
      ))}
    </ShellToastFrame>
  ),
};

function MobilePlacementShowcase() {
  const [placement, setPlacement] = useState<ToastViewportPlacement>('top-end');

  return (
    <ShellToastFrame>
      <div className="fixed left-1/2 top-1/2 z-20 flex w-[18rem] -translate-x-1/2 -translate-y-1/2 flex-wrap justify-center gap-1 rounded-composite border border-border-default bg-surface-raised p-2">
        {allPlacements.map((candidate) => (
          <Button
            key={candidate}
            size="sm"
            variant={placement === candidate ? 'primary' : 'ghost'}
            onClick={() => setPlacement(candidate)}
          >
            {candidate}
          </Button>
        ))}
      </div>
      <ToastProvider duration={Infinity}>
        <Toast defaultOpen>
          <ToastIcon name="circle-check" tone="success" />
          <ToastTitle>Saved ({placement})</ToastTitle>
          <ToastDescription>
            Notification wraps cleanly on narrow screens and stays clear of shell controls.
          </ToastDescription>
          <ToastClose />
        </Toast>
        <ToastViewport offsetTop="3.5rem" placement={placement} />
      </ToastProvider>
    </ShellToastFrame>
  );
}

/** Interactive placement switcher inside AppShell for mobile viewports. */
export const MobilePlacements: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => <MobilePlacementShowcase />,
};

/** 320 px mobile layout showing top-center and bottom-end without covering header or bottom bar. */
export const Mobile320TopAndBottom: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <ShellToastFrame>
      <ToastProvider duration={Infinity}>
        <Toast defaultOpen>
          <ToastIcon name="circle-check" tone="success" />
          <ToastTitle>
            Reservation #1042 confirmed for Nordwind Logistics conference room
          </ToastTitle>
          <ToastClose />
        </Toast>
        <ToastViewport label="Top notifications" offsetTop="3.5rem" placement="top-center" />
      </ToastProvider>
      <ToastProvider duration={Infinity}>
        <Toast defaultOpen>
          <ToastTitle>Draft saved automatically</ToastTitle>
          <ToastClose />
        </Toast>
        <ToastViewport label="Bottom notifications" placement="bottom-end" />
      </ToastProvider>
    </ShellToastFrame>
  ),
};
