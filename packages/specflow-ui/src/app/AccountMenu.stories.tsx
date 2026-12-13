import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type { AuthSessionResponse } from '@nevo/specflow-contracts/authentication';
import { LocalizationProvider } from '../i18n';
import { AccountMenu } from './AccountMenu';

function accountSession(name: string): AuthSessionResponse {
  return {
    authenticationRequired: true,
    authenticated: true,
    authenticatedWith: { kind: 'password' },
    user: { id: 'demo', name },
    loginMethods: { password: { enabled: true }, oidc: [] },
  };
}

const meta = {
  title: 'SpecFlow/Components/AccountMenu',
  component: AccountMenu,
  args: { session: accountSession('Alexandra Engineering'), onSignOut: () => undefined },
  decorators: [
    (Story) => (
      <LocalizationProvider>
        <div className="w-60 p-4">
          <Story />
        </div>
      </LocalizationProvider>
    ),
  ],
} satisfies Meta<typeof AccountMenu>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const HeaderSpacing: Story = {
  tags: ['contract'],
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button'));
    const menu = await within(document.body).findByRole('menu');
    const name = within(menu).getByText(args.session.user!.name);
    const label = name.parentElement!;
    const separator = label.nextElementSibling!;
    await waitFor(async () => {
      await expect(
        name.getBoundingClientRect().top -
          menu.getBoundingClientRect().top -
          parseFloat(getComputedStyle(menu).borderTopWidth),
      ).toBeCloseTo(8, 0);
      await expect(
        parseFloat(getComputedStyle(label).paddingBottom) +
          parseFloat(getComputedStyle(separator).marginTop),
      ).toBe(8);
    });
    await userEvent.keyboard('{Escape}');
  },
};
