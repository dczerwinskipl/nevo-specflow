import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { ThemeMenuItems } from '../../../app/theme';
import { withSourceTheme } from '../../../app/theme/ThemeProvider.storyFixtures';
import { MenuSeparator } from '../../overlays/Menu';
import { LanguageMenuItems } from '../LanguageMenu';
import { AccountMenu } from './AccountMenu';

const languages = [
  { value: 'en', label: 'English' },
  { value: 'pl', label: 'Polski' },
] as const;

function Settings() {
  const [language, setLanguage] = useState<'en' | 'pl'>('en');

  return (
    <>
      <LanguageMenuItems languages={languages} value={language} onValueChange={setLanguage} />
      <MenuSeparator />
      <ThemeMenuItems />
    </>
  );
}

const meta = {
  title: 'Nevo UI/Patterns/AccountMenu',
  component: AccountMenu,
  args: { userName: 'Alexandra Engineering', children: <Settings />, onSignOut: () => undefined },
  argTypes: { children: { control: false } },
  decorators: [
    withSourceTheme,
    (Story) => (
      <div className="flex h-96 w-60 items-end p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AccountMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithoutSignOut: Story = { args: { onSignOut: undefined, userName: 'Local user' } };

export const LongName: Story = {
  args: { userName: 'Maximiliane Featherstonehaugh-Wolfeschlegelstein' },
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function waitFor(check: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (check()) {
      return;
    }

    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }

  throw new Error(message);
}

export const HeaderSpacing: Story = {
  tags: ['contract'],
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
    const menu = document.querySelector<HTMLElement>('[role="menu"]');
    const label = menu?.querySelector('[role="separator"]')?.previousElementSibling;
    const name = label?.firstElementChild;
    const separator = label?.nextElementSibling;
    assert(menu && label && name && separator, 'The menu must open with the name and a separator.');
    assert(name.textContent === args.userName, 'The menu must start with the user name.');

    // The menu scales in, so the distance is right once the animation has ended.
    await waitFor(() => {
      const above =
        name.getBoundingClientRect().top -
        menu.getBoundingClientRect().top -
        parseFloat(getComputedStyle(menu).borderTopWidth);

      return Math.abs(above - 8) < 0.5;
    }, 'The name must sit 8px below the menu edge.');
    assert(
      parseFloat(getComputedStyle(label).paddingBottom) +
        parseFloat(getComputedStyle(separator).marginTop) ===
        8,
      'The separator must sit 8px below the name.',
    );
    await userEvent.keyboard('{Escape}');
  },
};
