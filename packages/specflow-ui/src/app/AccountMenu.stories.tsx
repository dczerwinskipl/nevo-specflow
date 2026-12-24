import type { Meta, StoryObj } from '@storybook/react-vite';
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
