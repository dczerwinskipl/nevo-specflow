import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { TakeOverDialog } from './TakeOverDialog';

const DIR = 'specs/active/single-sign-on';

/**
 * The attempt's work as the checkout's Git state names it (`attempts[].paths`): the Engine leaves
 * SpecFlow's own records (`.execution/**`) out, so the dialog names only the agent's work.
 */
const paths = [`${DIR}/tasks/t-04/task.md`, 'packages/identity/src/return-to-project.ts'];

function Fixture({ onConfirm }: { readonly onConfirm: () => void }) {
  return (
    <StoryLocalization locale="en">
      <TakeOverDialog
        open
        onOpenChange={() => undefined}
        stepTitle="Implementation"
        nextAttempt={2}
        paths={paths}
        session={<a href="#session">Implementation · attempt 1</a>}
        sessionNamed
        sessionGone={false}
        pending={false}
        error={null}
        onConfirm={onConfirm}
      />
    </StoryLocalization>
  );
}

const meta = {
  title: 'SpecFlow/Workflow/Take over',
  component: Fixture,
  args: { onConfirm: fn() },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Fixture>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The agent's files only, with their count: never SpecFlow's `.execution/**`. */
export const WithoutSpecFlowRecords: Story = {
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog');
    await expect(within(dialog).getByText('The agent’s work stays: 2 files')).toBeVisible();
    // The files are listed on request.
    await userEvent.click(within(dialog).getByRole('button', { name: 'View 2 files' }));
    await waitFor(() =>
      expect(within(dialog).getByText('packages/identity/src/return-to-project.ts')).toBeVisible(),
    );
    await expect(dialog).not.toHaveTextContent('.execution/');
  },
};
