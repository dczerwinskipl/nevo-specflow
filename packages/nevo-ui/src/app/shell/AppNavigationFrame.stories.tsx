import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { defaultNevoBrand, NevoBrandLogo } from '../../brand';
import { NavigationList, NavigationRow } from '../../components/navigation';
import { AccountMenu } from '../../components/patterns';
import { AppWorkspaceProvider } from '../workspace/WorkspaceContext';
import { ThemeMenuItems } from '../theme';
import { withSourceTheme } from '../theme/ThemeProvider.storyFixtures';
import { AppNavigationFrame } from './AppNavigationFrame';
import { AppShell } from './AppShell';
import { AppShellWorkspaceFixture } from './AppShell.storyFixtures';

function Links({ count }: { count: number }) {
  const [active, setActive] = useState(0);

  return (
    <NavigationList>
      {Array.from({ length: count }, (_, index) => (
        <NavigationRow
          active={index === active}
          icon="folder"
          key={index}
          label={`Area ${index + 1}`}
          renderLink={(children, className) => (
            <a
              className={className}
              href={`#area-${index + 1}`}
              onClick={(event) => {
                event.preventDefault();
                setActive(index);
              }}
            >
              {children}
            </a>
          )}
          selectionTreatment="surface"
        />
      ))}
    </NavigationList>
  );
}

const meta = {
  title: 'Nevo UI/Layout/AppNavigationFrame',
  component: AppNavigationFrame,
  decorators: [withSourceTheme],
  parameters: { layout: 'fullscreen' },
  args: {
    brand: <NevoBrandLogo brand="nevo" product="cloud" size="md" type="horizontal" />,
    children: <Links count={4} />,
    footer: (
      <AccountMenu userName="Alexandra Engineering" onSignOut={() => undefined}>
        <ThemeMenuItems />
      </AccountMenu>
    ),
    label: 'Product navigation',
  },
  argTypes: {
    brand: { control: false },
    children: { control: false },
    footer: { control: false },
  },
  render: (args) => (
    <AppWorkspaceProvider>
      <AppShell
        brandPrimary={defaultNevoBrand.coreColor}
        navigation={<AppNavigationFrame {...args} />}
      >
        <AppShellWorkspaceFixture />
      </AppShell>
    </AppWorkspaceProvider>
  ),
} satisfies Meta<typeof AppNavigationFrame>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

/** Only the links scroll: the logo and the account stay in view. */
export const LongList: Story = {
  args: { children: <Links count={60} /> },
  tags: ['contract'],
  play: async ({ canvas, canvasElement }) => {
    const navigation = await canvas.findByRole('navigation', { name: 'Product navigation' });
    const brand = canvasElement.querySelector('[data-app-navigation-region="brand"]');
    const footer = canvasElement.querySelector('[data-app-navigation-region="footer"]');
    assert(brand && footer, 'The frame must render its logo and footer.');

    const brandTop = brand.getBoundingClientRect().top;
    canvas.getByRole('link', { name: 'Area 60' }).scrollIntoView({ block: 'end' });

    assert(brand.getBoundingClientRect().top === brandTop, 'The logo must not scroll.');
    assert(
      footer.getBoundingClientRect().bottom <= window.innerHeight + 1,
      'The footer must stay inside the window.',
    );
    assert(
      navigation.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top + 1,
      'The links must end above the footer.',
    );
  },
};
