import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, within } from 'storybook/test';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { agentWorkPaths } from './takeOverPaths';
import { TakeOverDialog } from './TakeOverDialog';

const DIR = 'specs/active/single-sign-on';

/** What the agent left, SpecFlow's own records among it (B2): the dialog names only the agent's work. */
const paths = agentWorkPaths(
  {
    documents: [`${DIR}/tasks/t-04/task.md`, `${DIR}/.execution/specification.yaml`],
    mixed: [],
    changes: {
      documents: [`${DIR}/tasks/t-04/task.md`],
      tasks: [],
      files: ['packages/identity/src/return-to-project.ts'],
      state: [`${DIR}/.execution/specification.yaml`, `${DIR}/.execution/tasks/t-04.yaml`],
    },
  },
  ['packages/identity/src/return-to-project.ts', `${DIR}/.execution/tasks/t-04.yaml`],
);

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

/** The agent's files only: never SpecFlow's `.execution/**`. */
export const WithoutSpecFlowRecords: Story = {
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog');
    await expect(
      within(dialog).getByText('packages/identity/src/return-to-project.ts'),
    ).toBeVisible();
    await expect(dialog).not.toHaveTextContent('.execution/');
  },
};
