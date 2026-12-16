import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import {
  BranchUpdateMockFixture,
  branchUpdateScenarios,
  type BranchUpdateScenario,
} from './BranchUpdateMock.stories-support';

/*
 * TEMPORARY MOCK (#264) for the owner's review: updating a Specification branch from its
 * integration branch, in the Repository screen. Static fixtures only; the implementation replaces
 * these stories. Default switches every state through Controls; one hidden story per state.
 */
const meta = {
  title: 'SpecFlow/Mocks/Branch update',
  component: BranchUpdateMockFixture,
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'behind', locale: 'en' },
  argTypes: {
    scenario: { control: 'select', options: branchUpdateScenarios },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
  },
} satisfies Meta<typeof BranchUpdateMockFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const phone = { viewport: { value: 'mobile1', isRotated: false } };

/** The Repository panel: its sections, the branch update's included. */
async function card(canvasElement: HTMLElement) {
  await within(canvasElement).findByRole('heading', { name: /Branch status|Stan gałęzi/ });

  return within(canvasElement.querySelector<HTMLElement>('[data-repository-panel]')!);
}

const dialog = () => within(document.body).findByRole('alertdialog');

function state(scenario: BranchUpdateScenario, check: Story['play']): Story {
  return { tags: ['contract'], args: { scenario }, play: check };
}

export const Default: Story = {};

export const UpToDate = state('up-to-date', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText('Up to date with main')).toBeVisible();
  await expect(block.queryByRole('button', { name: 'Update branch' })).toBeNull();
});

export const Behind = state('behind', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByRole('button', { name: 'Update branch' })).toBeEnabled();
  await expect(block.getByText('Clean')).toBeVisible();
});

export const BehindAdvanced = state('behind-advanced', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByRole('button', { name: 'Update from start point…' })).toBeVisible();
});

export const BehindPhonePolish: Story = {
  tags: ['contract'],
  args: { scenario: 'behind', locale: 'pl' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await card(canvasElement);
    await expect(block.getByRole('button', { name: 'Aktualizuj gałąź' })).toBeVisible();
  },
};

export const BehindBlocked = state('behind-blocked', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByRole('button', { name: 'Update branch' })).toBeDisabled();
  await expect(block.getByText(/3 uncommitted files/)).toBeVisible();
});

export const BehindBlockedPhone: Story = { ...BehindBlocked, globals: phone };

export const Preview = state('preview', async () => {
  const confirm = within(await dialog());
  await expect(confirm.getByText('Merge main into feature/nevo-3-single-sign-on.')).toBeVisible();
});

export const PreviewWithWarnings = state('preview-warnings', async () => {
  const confirm = await dialog();
  await expect(confirm.querySelector('[data-branch-update-stash-warning]')).not.toBeNull();
  await expect(confirm.querySelector('[data-branch-update-project-home]')).not.toBeNull();
});

export const Updating = state('updating', async () => {
  const confirm = within(await dialog());
  await expect(confirm.getByRole('button', { name: 'Updating…' })).toBeDisabled();
});

export const Conflicts = state('conflicts', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText('6 merge conflicts')).toBeVisible();
  await expect(block.getByRole('button', { name: 'Resolve with agent' })).toBeVisible();
  await expect(block.getByRole('button', { name: 'Abort' })).toBeVisible();
});

export const ConflictsPhonePolish: Story = {
  tags: ['contract'],
  args: { scenario: 'conflicts', locale: 'pl' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await card(canvasElement);
    await expect(block.getByText('6 konfliktów scalania')).toBeVisible();
  },
};

export const ResolvingLocally = state('resolving-locally', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText('Edit the files in your IDE, then Continue.')).toBeVisible();
  await expect(block.getByRole('button', { name: 'Continue' })).toBeDisabled();
});

export const ResolvingWithAgent = state('resolving', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByRole('button', { name: 'Stop agent' })).toBeEnabled();
  await expect(block.getByRole('button', { name: 'Stop agent & abort…' })).toBeEnabled();
  await expect(block.getByText('Merge in progress')).toBeVisible();
});

export const ResolvingWithAgentPhonePolish: Story = {
  tags: ['contract'],
  args: { scenario: 'resolving', locale: 'pl' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await card(canvasElement);
    await expect(block.getByRole('button', { name: 'Zatrzymaj agenta' })).toBeVisible();
  },
};

export const ResolvingWithAgentPhone: Story = { ...ResolvingWithAgent, globals: phone };

export const BehindPhone: Story = { ...state('behind', undefined), globals: phone };

export const StopAndAbort = state('stop-and-abort', async () => {
  const confirm = within(await dialog());
  await expect(
    confirm.getByText('Stops the agent and discards the merge and its edits.'),
  ).toBeVisible();
});

export const ReadyToContinue = state('ready', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText('Review the resolution')).toBeVisible();
  await expect(block.getByRole('button', { name: 'Continue' })).toBeDisabled();
});

export const ReadyToContinuePhone: Story = { ...ReadyToContinue, globals: phone };

export const ReadyConfirmedPhonePolish: Story = {
  tags: ['contract'],
  args: { scenario: 'ready-confirmed', locale: 'pl' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const block = await card(canvasElement);
    await expect(block.getByRole('button', { name: 'Kontynuuj' })).toBeEnabled();
  },
};

export const ContinueBlockedMarkers = state('blocked-markers', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText('1 file still has conflict markers')).toBeVisible();
  await expect(block.getByText('1 file still unresolved')).toBeVisible();
});

export const ContinueBlockedTurn = state('blocked-turn', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByRole('button', { name: 'Stop agent' })).toBeVisible();
});

export const ContinueBlockedIndex = state('blocked-index', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText('Changes outside the conflicts')).toBeVisible();
});

export const AgentCrashed = state('agent-crashed', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText('The agent stopped unexpectedly.')).toBeVisible();
  await expect(block.getByRole('button', { name: 'Resolve locally' })).toBeVisible();
});

export const AgentLimit = state('agent-limit', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText(/usage limit/)).toBeVisible();
});

export const StartPoint = state('start-point', async () => {
  const confirm = within(await dialog());
  await expect(confirm.getByRole('button', { name: 'Update from start point' })).toBeDisabled();
});

export const StartPointPartial = state('start-point-partial', async () => {
  const confirm = within(await dialog());
  await expect(confirm.getByText('Work lost: 3 files')).toBeVisible();
});

export const StartPointPhonePolish: Story = {
  tags: ['contract'],
  args: { scenario: 'start-point-confirmed', locale: 'pl' },
  globals: phone,
  play: async () => {
    const confirm = within(await dialog());
    await expect(
      confirm.getByRole('button', { name: 'Aktualizuj od punktu startu' }),
    ).toBeEnabled();
  },
};

export const RefusedNotConfigured = state('refused-not-configured', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText('No integration branch is set.')).toBeVisible();
});

export const RefusedMissingBranch = state('refused-missing', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText('There is no local branch main.')).toBeVisible();
});

export const RefusedStartPoint = state('refused-start-point', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText(/Update from start point isn’t available/)).toBeVisible();
});

export const Completed = state('completed', async ({ canvasElement }) => {
  const block = await card(canvasElement);
  await expect(block.getByText('Updated with main.')).toBeVisible();
});
